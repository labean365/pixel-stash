// Save preferences (LAB-592), shared by the editor and the options page.
// Stored in chrome.storage.local only (never .sync).

export const SAVE_DEFAULTS = Object.freeze({
  /** Subfolder inside the Downloads folder. Empty = Downloads itself. */
  folder: 'PixelStash',
  /** Show Chrome's "Save as" dialog for every save. */
  saveAs: true,
});

const KEY = 'save';

/** Make a folder path safe for chrome.downloads (relative, no "..", no illegal characters). */
export function cleanFolder(input) {
  return String(input ?? '')
    .split(/[\\/]+/)
    .map((seg) => seg.replace(/[<>:"|?*\u0000-\u001f]/g, '').trim())
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
}

export async function loadSaveSettings() {
  try {
    const { [KEY]: saved } = await chrome.storage.local.get(KEY);
    return {
      folder: typeof saved?.folder === 'string' ? cleanFolder(saved.folder) : SAVE_DEFAULTS.folder,
      saveAs: typeof saved?.saveAs === 'boolean' ? saved.saveAs : SAVE_DEFAULTS.saveAs,
    };
  } catch {
    return { ...SAVE_DEFAULTS };
  }
}

const LAST_KEY = 'lastSave';

/**
 * Remember Chrome's download location, worked out from a save that went to
 * the configured folder (not a Save-as pick elsewhere). Local only.
 */
export async function rememberSavePath(fullPath, folder, saveAs) {
  if (!folder && saveAs) return; // can't tell a dialog pick from the download location
  const sep = fullPath.includes('\\') && !fullPath.includes('/') ? '\\' : '/';
  const dir = fullPath.slice(0, fullPath.lastIndexOf(sep));
  const tail = folder ? sep + folder.split('/').join(sep) : '';
  if (tail && !dir.endsWith(tail)) return; // saved somewhere else via the dialog
  const base = tail ? dir.slice(0, -tail.length) : dir;
  try { await chrome.storage.local.set({ [LAST_KEY]: { base, sep, at: Date.now() } }); } catch { /* not important */ }
}

/** { base, sep } of Chrome's download location, if a save has told us; otherwise null. */
export async function loadDownloadBase() {
  try {
    const { [LAST_KEY]: v } = await chrome.storage.local.get(LAST_KEY);
    return v?.base ? v : null;
  } catch {
    return null;
  }
}

export function storeSaveSettings({ folder, saveAs }) {
  return chrome.storage.local.set({ [KEY]: { folder: cleanFolder(folder), saveAs: Boolean(saveAs) } });
}
