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

export function storeSaveSettings({ folder, saveAs }) {
  return chrome.storage.local.set({ [KEY]: { folder: cleanFolder(folder), saveAs: Boolean(saveAs) } });
}
