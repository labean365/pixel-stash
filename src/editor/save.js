// LAB-592: flatten the canvas to a full-resolution PNG and save it via
// chrome.downloads into Downloads/<folder>/<date>_<time>_<domain>.png.
// The image goes from canvas -> Blob -> blob: URL -> disk. No network.

import { loadSaveSettings, rememberSavePath } from '../shared/save-settings.js';

const pad = (n) => String(n).padStart(2, '0');

/** e.g. 2026-10-24_14-32_example.com.png: local date/time of the capture + the captured page's domain (www. dropped). */
export function buildFilename(capture, ext = 'png') {
  const d = new Date(capture?.createdAt ?? Date.now());
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
  let host = '';
  try {
    host = capture?.url ? new URL(capture.url).hostname : '';
  } catch { /* not a URL */ }
  host = host.replace(/^www\./i, '').replace(/[^a-z0-9.-]/gi, '-').replace(/^-+|-+$/g, '');
  return `${stamp}_${host || 'capture'}.${ext}`;
}

/**
 * Render the annotated image at the capture's native resolution.
 * Temporarily uses an identity viewport so zoom never affects output size.
 */
export async function exportPngBlob(ctx) {
  const { canvas, state } = ctx;
  const active = canvas.getActiveObject();
  if (active?.isEditing) active.exitEditing();

  const vpt = canvas.viewportTransform.slice();
  let el;
  try {
    canvas.viewportTransform = [1, 0, 0, 1, 0, 0];
    el = canvas.toCanvasElement(1, { left: 0, top: 0, width: state.imgW, height: state.imgH });
  } finally {
    canvas.viewportTransform = vpt;
    canvas.requestRenderAll();
  }

  return new Promise((resolve, reject) => {
    el.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not create PNG'))), 'image/png');
  });
}

/**
 * LAB-594: copy the flattened PNG to the system clipboard.
 * The Blob is handed to ClipboardItem as a promise so the write starts inside
 * the click/keypress (Chrome requires a user gesture) while rendering finishes.
 */
export async function copyImage(ctx) {
  const item = new ClipboardItem({ 'image/png': exportPngBlob(ctx) });
  await navigator.clipboard.write([item]);
}

/** Resolve when the download finishes; reject if it's interrupted. */
function waitForDownload(id, timeoutMs = 60_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Save timed out'));
    }, timeoutMs);

    function cleanup() {
      clearTimeout(timer);
      chrome.downloads.onChanged.removeListener(onChanged);
    }

    async function onChanged(delta) {
      if (delta.id !== id || !delta.state) return;
      if (delta.state.current === 'complete') {
        cleanup();
        const [item] = await chrome.downloads.search({ id });
        resolve(item);
      } else if (delta.state.current === 'interrupted') {
        cleanup();
        reject(new Error(delta.error?.current === 'USER_CANCELED' ? 'canceled' : delta.error?.current || 'interrupted'));
      }
    }

    chrome.downloads.onChanged.addListener(onChanged);
    // In case it completed before the listener was attached.
    chrome.downloads.search({ id }).then(([item]) => {
      if (item?.state === 'complete') {
        cleanup();
        resolve(item);
      }
    });
  });
}

/**
 * Save the current canvas. Returns the saved file's full path,
 * or null if the user canceled the Save-as dialog.
 */
export async function saveImage(ctx) {
  const blob = await exportPngBlob(ctx);
  const { folder, saveAs } = await loadSaveSettings();
  const name = buildFilename(ctx.state.capture);
  const url = URL.createObjectURL(blob);
  try {
    let id;
    try {
      id = await chrome.downloads.download({
        url,
        filename: folder ? `${folder}/${name}` : name,
        saveAs,
        conflictAction: 'uniquify',
      });
    } catch (err) {
      if (/cancel/i.test(String(err?.message || err))) return null;
      throw err;
    }
    try {
      const item = await waitForDownload(id);
      if (item?.filename) rememberSavePath(item.filename, folder, saveAs);
      return item?.filename || name;
    } catch (err) {
      if (err?.message === 'canceled') return null;
      throw err;
    }
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}
