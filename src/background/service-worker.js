// Pixel Stash service worker.
// Receives capture requests from the popup and routes them to the right
// capture mode. Capture implementations land in their own tickets:
//   visible  -> LAB-583
//   area     -> LAB-584
//   fullpage -> LAB-585
//
// Privacy rule: this file must never call fetch() or open network
// connections. Images move between extension pages in memory only.

const CAPTURE_MODES = /** @type {const} */ (['visible', 'area', 'fullpage']);

const handlers = {
  visible: notImplemented('LAB-583'),
  area: notImplemented('LAB-584'),
  fullpage: notImplemented('LAB-585'),
};

function notImplemented(ticket) {
  return async () => ({ ok: false, reason: `Not built yet (${ticket})` });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Only accept messages from our own extension pages.
  if (sender.id !== chrome.runtime.id) return false;

  if (msg?.type === 'capture' && CAPTURE_MODES.includes(msg.mode)) {
    handlers[msg.mode](msg)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, reason: String(err?.message || err) }));
    return true; // keep the channel open for the async response
  }

  if (msg?.type === 'ping') {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
    return false;
  }

  return false;
});
