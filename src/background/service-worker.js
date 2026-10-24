// Pixel Stash service worker.
// Receives capture requests from the popup and routes them to the right
// capture mode:
//   visible  -> LAB-583 (built)
//   area     -> LAB-584
//   fullpage -> LAB-585
//
// Privacy rule: this file must never call fetch() or open network
// connections. Captures go into the extension's own IndexedDB and are
// opened in the editor tab from there.

import { putCapture, purgeOldCaptures, dataUrlToBlob } from '../shared/capture-store.js';

const CAPTURE_MODES = /** @type {const} */ (['visible', 'area', 'fullpage']);

// Pages Chrome never lets extensions capture.
const RESTRICTED_URL =
  /^(chrome|chrome-untrusted|edge|about|devtools|view-source|chrome-extension):|^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/i;

const handlers = {
  visible: captureVisible,
  area: notImplemented('LAB-584'),
  fullpage: notImplemented('LAB-585'),
};

function notImplemented(ticket) {
  return async () => ({ ok: false, reason: `Not built yet (${ticket})` });
}

function fail(reason) {
  return { ok: false, reason };
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

function friendlyCaptureError(err) {
  const msg = String(err?.message || err);
  if (/activeTab|permission|Cannot access|not allowed/i.test(msg)) {
    return "Chrome doesn't allow capturing this page.";
  }
  if (/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND/i.test(msg)) {
    return 'Too many captures at once. Try again in a second.';
  }
  return msg;
}

/** LAB-583: capture the visible viewport of the active tab. */
async function captureVisible() {
  const tab = await getActiveTab();
  if (!tab || tab.windowId === undefined) return fail('No active tab to capture.');
  if (tab.url && RESTRICTED_URL.test(tab.url)) {
    return fail("Chrome doesn't allow capturing this page.");
  }

  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch (err) {
    return fail(friendlyCaptureError(err));
  }

  const id = crypto.randomUUID();
  await putCapture({
    id,
    blob: dataUrlToBlob(dataUrl),
    mode: 'visible',
    url: tab.url ?? '',
    title: tab.title ?? '',
    viewportWidth: tab.width, // CSS px; the editor uses it to work out the capture's pixel ratio
    createdAt: Date.now(),
  });

  await openEditor(id, tab);
  purgeOldCaptures().catch(() => {}); // housekeeping, never blocks a capture
  return { ok: true, id };
}

function openEditor(id, sourceTab) {
  return chrome.tabs.create({
    url: chrome.runtime.getURL(`src/editor/editor.html?id=${encodeURIComponent(id)}`),
    windowId: sourceTab.windowId,
    index: sourceTab.index + 1,
    openerTabId: sourceTab.id,
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Only accept messages from our own extension pages.
  if (sender.id !== chrome.runtime.id) return false;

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
