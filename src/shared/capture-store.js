// Local-only storage for captures, shared by the service worker and the editor.
//
// Captures live in this extension's own IndexedDB (never synced, never
// uploaded). The editor reads a capture by id, so reloading the editor tab
// still works. Anything older than MAX_AGE_MS is purged on each new capture.

const DB_NAME = 'pixelstash';
const DB_VERSION = 1;
const STORE = 'captures';
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** @typedef {{
 *   id: string,
 *   blob: Blob,
 *   mode: 'visible' | 'area' | 'fullpage',
 *   url: string,
 *   title: string,
 *   viewportWidth?: number,
 *   createdAt: number,
 * }} CaptureRecord */

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Run fn against the object store inside one transaction and resolve with
 * whatever fn returns (or the IDBRequest's result) once the transaction commits.
 */
async function withStore(mode, fn) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const out = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(out instanceof IDBRequest ? out.result : out);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** @param {CaptureRecord} record */
export function putCapture(record) {
  return withStore('readwrite', (s) => s.put(record));
}

/** @returns {Promise<CaptureRecord | undefined>} */
export function getCapture(id) {
  return withStore('readonly', (s) => s.get(id));
}

export function purgeOldCaptures(now = Date.now()) {
  const cutoff = IDBKeyRange.upperBound(now - MAX_AGE_MS);
  return withStore('readwrite', (s) => {
    const req = s.index('createdAt').openCursor(cutoff);
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };
  });
}

/** Convert a data: URL to a Blob without any network call. */
export function dataUrlToBlob(dataUrl) {
  const comma = dataUrl.indexOf(',');
  const header = dataUrl.slice(5, comma); // after "data:"
  const mime = header.split(';')[0] || 'application/octet-stream';
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
