// Pixel Stash service worker.
// Receives capture requests from the popup, keyboard shortcuts and the
// right-click menu (LAB-595), and routes them to the right capture mode:
//   visible  -> LAB-583
//   area     -> LAB-584 (overlay in src/content/area-select.js)
//   fullpage -> LAB-585 (scroll and stitch); inner panels like Gmail -> LAB-647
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
// Safety net for full-page loops: never take more tiles than this.
const MAX_TILES = 300;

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
    el.removeAttribute('data-pixelstash-bottom');
  }
  document.getElementById('pixelstash-capture-style')?.remove();
  document.documentElement.style.scrollBehavior = prev.behavior;
  window.scrollTo(prev.x, prev.y);
}

// LAB-647: web apps like Gmail don't scroll the page; they scroll an inner
// panel. These find that panel and scroll it instead of the window.

/**
 * Find the biggest visible element that scrolls vertically, mark it, hide its
 * scrollbar and return its content box (CSS px, viewport coordinates).
 * Returns null when nothing on screen is a worthwhile scroller.
 */
function scrollerFind(pageExtra) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let best = null;
  let bestArea = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (el.scrollHeight <= el.clientHeight + 1 || el.clientHeight < 100) continue;
    const oy = getComputedStyle(el).overflowY;
    if (oy !== 'auto' && oy !== 'scroll' && oy !== 'overlay') continue;
    const r = el.getBoundingClientRect();
    const w = Math.min(r.right, vw) - Math.max(r.left, 0);
    const h = Math.min(r.bottom, vh) - Math.max(r.top, 0);
    if (w <= 0 || h <= 0) continue;
    const area = w * h;
    if (area > bestArea) { best = el; bestArea = area; }
  }
  if (!best) return null;
  const extra = best.scrollHeight - best.clientHeight;
  // Must cover a real share of the screen, and scroll further than the page does.
  if (bestArea < vw * vh * 0.2 || extra <= pageExtra) return null;

  best.setAttribute('data-pixelstash-scroller', '');
  const style = document.createElement('style');
  style.id = 'pixelstash-scroller-style';
  style.textContent =
    '[data-pixelstash-scroller]{scrollbar-width:none!important;scroll-behavior:auto!important}' +
    '[data-pixelstash-scroller]::-webkit-scrollbar{display:none!important}';
  document.documentElement.append(style);
  void best.offsetWidth; // apply before measuring

  const r = best.getBoundingClientRect();
  const x = Math.max(0, r.left + best.clientLeft);
  const y = Math.max(0, r.top + best.clientTop);
  return {
    prevTop: best.scrollTop,
    rect: {
      x,
      y,
      width: Math.min(best.clientWidth, vw - x),
      height: Math.min(best.clientHeight, vh - y),
    },
    fullHeight: best.scrollHeight,
  };
}

function scrollerScrollTo(top) {
  const el = document.querySelector('[data-pixelstash-scroller]');
  if (!el) return null;
  el.scrollTop = top;
  return el.scrollTop;
}

/**
 * Hide sticky/fixed things that sit over the panel so they appear only once.
 *   part 'bottom' (before the first tile): ones in the lower half of the panel,
 *     like Gmail's Reply / Forward bar, which would otherwise cover content in
 *     the middle of the image. Sticky ones come back for the last tile, where
 *     they sit in their natural place at the end.
 *   part 'rest' (after the first tile): everything else, e.g. the subject bar
 *     and toolbar, which stay in the first tile only.
 * Never hides the panel itself or anything that contains it.
 */
function scrollerHideFixed(part) {
  const sc = document.querySelector('[data-pixelstash-scroller]');
  if (!sc) return 0;
  const box = sc.getBoundingClientRect();
  const mid = box.top + box.height / 2;
  let n = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (el === sc || el.contains(sc)) continue;
    const pos = getComputedStyle(el).position;
    if (pos !== 'fixed' && pos !== 'sticky') continue;
    if (el.style.visibility === 'hidden' || el.hasAttribute('data-pixelstash-hidden')) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right <= box.left || r.left >= box.right || r.bottom <= box.top || r.top >= box.bottom) continue;
    const inBottom = (r.top + r.bottom) / 2 > mid;
    if (part === 'bottom' && !inBottom) continue;
    el.setAttribute('data-pixelstash-hidden', el.style.visibility || '');
    if (part === 'bottom') el.setAttribute('data-pixelstash-bottom', pos);
    el.style.setProperty('visibility', 'hidden', 'important');
    n++;
  }
  return n;
}

/** Before the last tile: bring back sticky footers hidden by scrollerHideFixed('bottom'). */
function scrollerShowBottom() {
  for (const el of document.querySelectorAll('[data-pixelstash-bottom="sticky"]')) {
    const v = el.getAttribute('data-pixelstash-hidden');
    el.style.removeProperty('visibility');
    if (v) el.style.visibility = v;
    el.removeAttribute('data-pixelstash-hidden');
    el.removeAttribute('data-pixelstash-bottom');
  }
}

function scrollerRestore(prevTop) {
  const el = document.querySelector('[data-pixelstash-scroller]');
  document.getElementById('pixelstash-scroller-style')?.remove();
  if (el) {
    el.removeAttribute('data-pixelstash-scroller');
    el.scrollTop = prevTop;
  }
}

/**
 * LAB-720: cut device-px rows [start, end) out of a canvas. Used when a page or
 * panel ends up shorter than first measured, so the image has no blank band.
 */
function removeRows(canvas, start, end) {
  start = Math.max(0, Math.round(start));
  end = Math.min(canvas.height, Math.round(end));
  if (end <= start) return canvas;
  const out = new OffscreenCanvas(canvas.width, canvas.height - (end - start));
  const ctx = out.getContext('2d');
  if (start > 0) ctx.drawImage(canvas, 0, 0, canvas.width, start, 0, 0, canvas.width, start);
  if (end < canvas.height) {
    ctx.drawImage(canvas, 0, end, canvas.width, canvas.height - end, 0, start, canvas.width, canvas.height - end);
  }
  return out;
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

/**
 * LAB-647: scroll and stitch an inner panel, keeping the page around it.
 * The output is the first screen with the panel stretched to its full height:
 * the app's header stays on top, the panel shows its whole content (e.g. the
 * full email thread), and the strips beside it (Gmail's sidebar) are extended
 * downwards from their bottom row so the frame looks continuous. Anything
 * below the panel is moved to the bottom. Easy to crop down to the panel.
 * Caller restores the page and the panel.
 */
async function captureScroller(tab, page, scroller) {
  const { rect } = scroller;
  const vw = page.width;
  const vh = page.height;
  let panelH = scroller.fullHeight; // CSS px of panel content to stitch
  let truncated = false;
  let canvas = null;
  let ctx2d = null;
  let first = null; // first screen, used for the frame
  let scale = 1;
  let px = null; // panel rect in device px
  let top = 0;
  let tile = 0;
  let lastTop = -Infinity;
  let covered = panelH; // CSS px of panel content actually captured

  while (true) {
    const active = await getActiveTab();
    if (active?.id !== tab.id) throw new Error('Capture stopped: the tab was switched.');

    const actualTop = await runInPage(tab.id, scrollerScrollTo, [top]);
    if (actualTop === null) throw new Error('The scrolling panel disappeared during capture.');
    // LAB-720: the panel got shorter than measured and won't scroll further. Stop
    // here instead of retrying the same position forever (the "stuck at 97%" hang).
    if (actualTop <= lastTop + 0.5) {
      covered = Math.min(panelH, lastTop + rect.height);
      break;
    }
    if (tile === 0) await runInPage(tab.id, scrollerHideFixed, ['bottom']);
    else if (actualTop + rect.height >= panelH - 1) await runInPage(tab.id, scrollerShowBottom);
    await sleep(tile === 0 ? 120 : 250);
    const dataUrl = await grab(tab.windowId);
    const bmp = await createImageBitmap(dataUrlToBlob(dataUrl));

    if (!canvas) {
      scale = bmp.width / vw;
      px = {
        x: Math.round(rect.x * scale),
        y: Math.round(rect.y * scale),
        w: Math.round(rect.width * scale),
        h: Math.min(Math.round(rect.height * scale), bmp.height - Math.round(rect.y * scale)),
      };
      // Total CSS height = screen + extra panel content.
      const maxCssH = Math.floor(Math.min(MAX_CANVAS_SIDE, MAX_CANVAS_AREA / bmp.width) / scale);
      if (vh + panelH - rect.height > maxCssH) {
        panelH = maxCssH - vh + rect.height;
        truncated = true;
      }
      canvas = new OffscreenCanvas(bmp.width, Math.round((vh + panelH - rect.height) * scale));
      ctx2d = canvas.getContext('2d');
      first = bmp;
      const extra = canvas.height - bmp.height; // device px the panel grows by
      const below = px.y + px.h; // device px row where the panel ends on screen
      // Above the panel, full width, as on screen.
      ctx2d.drawImage(bmp, 0, 0, bmp.width, below, 0, 0, bmp.width, below);
      // Below the panel (status bars etc.), moved to the bottom.
      if (bmp.height > below) {
        ctx2d.drawImage(bmp, 0, below, bmp.width, bmp.height - below, 0, below + extra, bmp.width, bmp.height - below);
      }
      // Beside the panel: stretch the strips' last row down to fill the extra height.
      const row = below - 1;
      if (px.x > 0) ctx2d.drawImage(bmp, 0, row, px.x, 1, 0, below, px.x, extra);
      const rx = px.x + px.w;
      if (rx < bmp.width) ctx2d.drawImage(bmp, rx, row, bmp.width - rx, 1, rx, below, bmp.width - rx, extra);
    }
    // Panel content at its place in the frame.
    ctx2d.drawImage(bmp, px.x, px.y, px.w, px.h, px.x, px.y + Math.round(actualTop * scale), px.w, px.h);
    if (bmp !== first) bmp.close();

    if (tile === 0) await runInPage(tab.id, scrollerHideFixed, ['rest']);
    tile++;
    lastTop = actualTop;
    setBadge(`${Math.min(99, Math.round(((actualTop + rect.height) / panelH) * 100))}%`);

    if (actualTop + rect.height >= panelH - 1) break;
    if (tile >= MAX_TILES) {
      covered = actualTop + rect.height;
      truncated = true;
      break;
    }
    top = actualTop + rect.height;
  }

  first?.close();
  if (covered < panelH) {
    // Drop the unfilled part of the panel; whatever sat below it moves up.
    canvas = removeRows(canvas, px.y + covered * scale, px.y + panelH * scale);
  }
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return storeAndOpen(tab, blob, 'fullpage', { viewportWidth: vw, truncated });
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

    // The page itself doesn't scroll (much): look for an inner panel that does (LAB-647).
    if (fullH - vh < vh * 0.5) {
      const scroller = await runInPage(tab.id, scrollerFind, [Math.max(0, fullH - vh)]);
      if (scroller) {
        try {
          return await captureScroller(tab, page, scroller);
        } finally {
          await runInPage(tab.id, scrollerRestore, [scroller.prevTop]).catch(() => {});
        }
      }
    }

    // Single-screen page with nothing scrollable inside: one tile.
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
    let lastY = -Infinity;
    let endH = fullH; // CSS px actually captured

    while (true) {
      // Stop if the user switched tabs; captureVisibleTab would grab the wrong one.
      const active = await getActiveTab();
      if (active?.id !== tab.id) throw new Error('Capture stopped: the tab was switched.');

      const actualY = await runInPage(tab.id, pageScrollTo, [y]);
      // LAB-720: the page got shorter than first measured (content collapsed,
      // a banner closed) and won't scroll any further. Stop instead of retrying
      // the same position forever, which froze the badge at 97-99%.
      if (actualY <= lastY + 0.5) {
        endH = Math.min(fullH, lastY + vh);
        break;
      }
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
      lastY = actualY;
      setBadge(`${Math.min(99, Math.round(((actualY + vh) / fullH) * 100))}%`);

      if (actualY + vh >= fullH - 1) break;
      if (tile >= MAX_TILES) {
        endH = actualY + vh;
        truncated = true;
        break;
      }
      y = actualY + vh;

      // Pages that grow while scrolling (infinite scroll) are capped to the first measurement.
    }

    // Trim the blank band left when the page shrank during capture.
    if (endH < fullH) canvas = removeRows(canvas, endH * scale, canvas.height);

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
