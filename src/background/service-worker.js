// Pixel Stash service worker.
// Receives capture requests from the popup, keyboard shortcuts and the
// right-click menu (LAB-595), and routes them to the right capture mode:
//   visible  -> LAB-583
//   area     -> LAB-584 (overlay in src/content/area-select.js)
//   fullpage -> LAB-585 (scroll and stitch)
//
// Privacy rule: this file must never call fetch() or open network
// connections. Captures go into the extension's own IndexedDB and are
// opened in the editor tab from there.

import { putCapture, purgeOldCaptures, dataUrlToBlob } from '../shared/capture-store.js';

const CAPTURE_MODES = /** @type {const} */ (['visible', 'area', 'fullpage']);

// Pages Chrome never lets extensions capture or script.
const RESTRICTED_URL =
  /^(chrome|chrome-untrusted|edge|about|devtools|view-source|chrome-extension):|^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/i;

const RESTRICTED_MSG = "Chrome doesn't allow capturing this page.";

// chrome.tabs.captureVisibleTab is limited to 2 calls per second.
const CAPTURE_INTERVAL_MS = 550;
// Chrome's canvas limit is 32,767 px per side; stay just under it.
const MAX_CANVAS_SIDE = 32_000;
const MAX_CANVAS_AREA = 250_000_000;

const handlers = {
  visible: captureVisible,
  area: startAreaSelection,
  fullpage: captureFullPage,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fail(reason) {
  return { ok: false, reason };
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

function friendlyError(err) {
  const msg = String(err?.message || err);
  if (/activeTab|permission|Cannot access|not allowed|cannot be scripted|chrome:\/\//i.test(msg)) {
    return RESTRICTED_MSG;
  }
  if (/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND/i.test(msg)) {
    return 'Too many captures at once. Try again in a second.';
  }
  return msg;
}

/** Common checks; returns the tab or a failure object. */
async function capturableTab() {
  const tab = await getActiveTab();
  if (!tab || tab.windowId === undefined || tab.id === undefined) return fail('No active tab to capture.');
  if (tab.url && RESTRICTED_URL.test(tab.url)) return fail(RESTRICTED_MSG);
  return tab;
}

let lastCaptureAt = 0;
/** captureVisibleTab, spaced out to respect Chrome's rate limit. */
async function grab(windowId) {
  const wait = lastCaptureAt + CAPTURE_INTERVAL_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastCaptureAt = Date.now();
  return chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
}

async function storeAndOpen(tab, blob, mode, extra = {}) {
  const id = crypto.randomUUID();
  await putCapture({
    id,
    blob,
    mode,
    url: tab.url ?? '',
    title: tab.title ?? '',
    createdAt: Date.now(),
    ...extra,
  });
  await chrome.tabs.create({
    url: chrome.runtime.getURL(`src/editor/editor.html?id=${encodeURIComponent(id)}`),
    windowId: tab.windowId,
    index: tab.index + 1,
    openerTabId: tab.id,
  });
  purgeOldCaptures().catch(() => {}); // housekeeping, never blocks a capture
  return { ok: true, id };
}

// ---------------------------------------------------------------------------
// LAB-583: visible part

async function captureVisible() {
  const tab = await capturableTab();
  if (tab.ok === false) return tab;
  let dataUrl;
  try {
    dataUrl = await grab(tab.windowId);
  } catch (err) {
    return fail(friendlyError(err));
  }
  return storeAndOpen(tab, dataUrlToBlob(dataUrl), 'visible', {
    viewportWidth: tab.width, // CSS px; the editor uses it to work out the pixel ratio
  });
}

// ---------------------------------------------------------------------------
// LAB-584: selected area

async function startAreaSelection() {
  const tab = await capturableTab();
  if (tab.ok === false) return tab;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['src/content/area-select.js'],
    });
  } catch (err) {
    return fail(friendlyError(err));
  }
  return { ok: true, pending: true }; // the overlay reports back with 'area-selected'
}

/** Crop a full-viewport screenshot to a CSS-px rect. */
async function cropToRect(dataUrl, rect, viewport) {
  const bmp = await createImageBitmap(dataUrlToBlob(dataUrl));
  const scale = bmp.width / viewport.width; // device px per CSS px (Retina, page zoom)
  const sx = Math.max(0, Math.round(rect.x * scale));
  const sy = Math.max(0, Math.round(rect.y * scale));
  const sw = Math.max(1, Math.min(bmp.width - sx, Math.round(rect.width * scale)));
  const sh = Math.max(1, Math.min(bmp.height - sy, Math.round(rect.height * scale)));
  const canvas = new OffscreenCanvas(sw, sh);
  canvas.getContext('2d').drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
  bmp.close();
  return { blob: await canvas.convertToBlob({ type: 'image/png' }), cssWidth: sw / scale };
}

async function finishAreaSelection(tab, msg) {
  try {
    const dataUrl = await grab(tab.windowId);
    const { blob, cssWidth } = await cropToRect(dataUrl, msg.rect, msg.viewport);
    await storeAndOpen(tab, blob, 'area', { viewportWidth: cssWidth });
  } catch (err) {
    console.warn('Pixel Stash area capture failed:', err);
  }
}

// ---------------------------------------------------------------------------
// LAB-585: full page (scroll and stitch)

// These run inside the page via chrome.scripting.executeScript({ func }).

function pageMeasure() {
  const se = document.scrollingElement || document.documentElement;
  const prev = {
    x: window.scrollX,
    y: window.scrollY,
    behavior: document.documentElement.style.scrollBehavior,
  };
  document.documentElement.style.scrollBehavior = 'auto'; // no smooth scrolling between tiles
  // Hide scrollbars so they don't repeat down the right edge of every tile
  // (macOS overlay scrollbars also flash while scrolling).
  const style = document.createElement('style');
  style.id = 'pixelstash-capture-style';
  style.textContent = 'html{scrollbar-width:none!important}html::-webkit-scrollbar,body::-webkit-scrollbar{display:none!important}';
  document.documentElement.append(style);
  void document.documentElement.offsetWidth; // apply before measuring
  return {
    prev,
    width: window.innerWidth,
    height: window.innerHeight,
    fullHeight: Math.max(se.scrollHeight, document.body?.scrollHeight || 0),
  };
}

function pageScrollTo(y) {
  window.scrollTo(0, y);
  return window.scrollY;
}

/** Hide fixed/sticky elements (headers, chat widgets) so they don't repeat in every tile. */
function pageHideFixed() {
  const hidden = [];
  for (const el of document.querySelectorAll('body *')) {
    const pos = getComputedStyle(el).position;
    if ((pos === 'fixed' || pos === 'sticky') && el.style.visibility !== 'hidden') {
      el.setAttribute('data-pixelstash-hidden', el.style.visibility || '');
      el.style.setProperty('visibility', 'hidden', 'important');
      hidden.push(el);
    }
  }
  return hidden.length;
}

function pageRestore(prev) {
  for (const el of document.querySelectorAll('[data-pixelstash-hidden]')) {
    const v = el.getAttribute('data-pixelstash-hidden');
    el.style.removeProperty('visibility');
    if (v) el.style.visibility = v;
    el.removeAttribute('data-pixelstash-hidden');
  }
  document.getElementById('pixelstash-capture-style')?.remove();
  document.documentElement.style.scrollBehavior = prev.behavior;
  window.scrollTo(prev.x, prev.y);
}

async function runInPage(tabId, func, args = []) {
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return res?.result;
}

async function setBadge(text, color = '#5b46e5') {
  try {
    await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setBadgeText({ text });
  } catch { /* not important */ }
}

let fullPageBusy = false;

async function captureFullPage() {
  if (fullPageBusy) return fail('A full-page capture is already running.');
  const tab = await capturableTab();
  if (tab.ok === false) return tab;

  fullPageBusy = true;
  let page;
  try {
    page = await runInPage(tab.id, pageMeasure);
  } catch (err) {
    fullPageBusy = false;
    return fail(friendlyError(err));
  }

  let truncated = false;
  try {
    const { width: vw, height: vh } = page;
    let fullH = page.fullHeight;

    // Single-screen page (or the page scrolls an inner container): one tile.
    if (fullH <= vh + 1) {
      await runInPage(tab.id, pageRestore, [page.prev]);
      page = null;
      return await captureVisible();
    }

    let canvas = null;
    let ctx2d = null;
    let scale = 1;
    let y = 0;
    let tile = 0;

    while (true) {
      // Stop if the user switched tabs; captureVisibleTab would grab the wrong one.
      const active = await getActiveTab();
      if (active?.id !== tab.id) throw new Error('Capture stopped: the tab was switched.');

      const actualY = await runInPage(tab.id, pageScrollTo, [y]);
      await sleep(tile === 0 ? 120 : 250); // let lazy images and scroll effects settle
      const dataUrl = await grab(tab.windowId);
      const bmp = await createImageBitmap(dataUrlToBlob(dataUrl));

      if (!canvas) {
        scale = bmp.width / vw;
        const maxCssH = Math.floor(Math.min(MAX_CANVAS_SIDE, MAX_CANVAS_AREA / bmp.width) / scale);
        if (fullH > maxCssH) {
          fullH = maxCssH;
          truncated = true;
        }
        canvas = new OffscreenCanvas(bmp.width, Math.round(fullH * scale));
        ctx2d = canvas.getContext('2d');
      }
      ctx2d.drawImage(bmp, 0, Math.round(actualY * scale));
      bmp.close();

      if (tile === 0) {
        // Keep sticky headers in the first tile only.
        await runInPage(tab.id, pageHideFixed);
      }
      tile++;
      setBadge(`${Math.min(99, Math.round(((actualY + vh) / fullH) * 100))}%`);

      if (actualY + vh >= fullH - 1) break;
      const next = actualY + vh;
      if (next <= actualY) break; // page refused to scroll further
      y = next;

      // Pages that grow while scrolling (infinite scroll) are capped to the first measurement.
    }

    const blob = await canvas.convertToBlob({ type: 'image/png' });
    await runInPage(tab.id, pageRestore, [page.prev]).catch(() => {});
    page = null;
    return await storeAndOpen(tab, blob, 'fullpage', { viewportWidth: vw, truncated });
  } catch (err) {
    return fail(friendlyError(err));
  } finally {
    if (page) await runInPage(tab.id, pageRestore, [page.prev]).catch(() => {});
    setBadge('');
    fullPageBusy = false;
  }
}

// ---------------------------------------------------------------------------
// LAB-595: keyboard shortcuts and right-click menu.
// Both grant activeTab for the current tab, same as clicking the toolbar icon,
// so no extra host permissions are needed. Shortcuts are defaults only; users
// can change or clear them at chrome://extensions/shortcuts.

const MENU_ITEMS = [
  { id: 'visible', title: 'Capture visible part' },
  { id: 'area', title: 'Capture selected area' },
  { id: 'fullpage', title: 'Capture full page' },
];

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    // Chrome groups several items under a "Pixel Stash" submenu automatically.
    for (const item of MENU_ITEMS) {
      chrome.contextMenus.create({
        id: item.id,
        title: item.title,
        contexts: ['page', 'frame', 'selection', 'link', 'image', 'video', 'editable'],
      });
    }
  });
});

const DEFAULT_TITLE = 'Pixel Stash';
let errorTimer;

/** No popup is open for shortcuts and menu clicks, so show failures on the toolbar icon. */
async function showIconError(reason) {
  clearTimeout(errorTimer);
  await setBadge('!', '#d93025');
  try { await chrome.action.setTitle({ title: `${DEFAULT_TITLE}: ${reason}` }); } catch { /* ignore */ }
  errorTimer = setTimeout(() => {
    setBadge('');
    chrome.action.setTitle({ title: DEFAULT_TITLE }).catch(() => {});
  }, 5000);
}

async function runCapture(mode) {
  if (!CAPTURE_MODES.includes(mode)) return;
  try {
    const res = await handlers[mode]({ mode });
    if (res?.ok === false) await showIconError(res.reason || 'Capture failed');
  } catch (err) {
    await showIconError(friendlyError(err));
  }
}

const COMMAND_MODES = {
  'capture-visible': 'visible',
  'capture-area': 'area',
  'capture-fullpage': 'fullpage',
};

chrome.commands.onCommand.addListener((command) => {
  const mode = COMMAND_MODES[command];
  if (mode) runCapture(mode);
});

chrome.contextMenus.onClicked.addListener((info) => {
  runCapture(String(info.menuItemId));
});

// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Only accept messages from our own extension pages and our injected overlay.
  if (sender.id !== chrome.runtime.id) return false;

  // From the area-select overlay (content script).
  if (sender.tab && msg?.type === 'area-selected') {
    finishAreaSelection(sender.tab, msg);
    return false;
  }
  if (sender.tab && msg?.type === 'area-cancelled') return false;

  if (msg?.type === 'capture' && CAPTURE_MODES.includes(msg.mode)) {
    handlers[msg.mode](msg)
      .then(sendResponse)
      .catch((err) => sendResponse(fail(String(err?.message || err))));
    return true; // keep the channel open for the async response
  }

  if (msg?.type === 'ping') {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
    return false;
  }

  return false;
});
