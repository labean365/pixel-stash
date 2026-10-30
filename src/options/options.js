import { cleanFolder, loadSaveSettings, storeSaveSettings, loadDownloadBase } from '../shared/save-settings.js';
import { buildFilename } from '../editor/save.js';
import { feedbackUrl, SHORTCUTS_URL, DOWNLOAD_SETTINGS_URL } from '../shared/links.js';
import { renderShortcuts } from '../shared/shortcuts.js';

renderShortcuts(document.getElementById('editor-list'));

const folder = document.getElementById('folder');
const saveAs = document.getElementById('saveAs');
const example = document.getElementById('example');
const status = document.getElementById('status');

// Example only: real files use the domain of the page you captured.
const sample = { url: 'https://www.example.com/', createdAt: Date.now() };

function updateExample() {
  const f = cleanFolder(folder.value);
  example.textContent = `${f ? `${f}/` : ''}${buildFilename(sample)}`;
}

// ---------- saving: changes apply as you make them ----------

let statusTimer;
function showStatus(text) {
  status.textContent = text;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { status.textContent = ''; }, 1500);
}

async function persist() {
  try {
    await storeSaveSettings({ folder: folder.value, saveAs: saveAs.checked });
    showStatus('✓ Saved');
  } catch (err) {
    showStatus(`Couldn't save: ${err?.message || err}`);
  }
}

let typingTimer;
folder.addEventListener('input', () => {
  updateExample();
  clearTimeout(typingTimer);
  typingTimer = setTimeout(persist, 500);
});
folder.addEventListener('change', () => {
  // Tidy the text box once you're done typing (e.g. strip "../" or slashes).
  clearTimeout(typingTimer);
  folder.value = cleanFolder(folder.value);
  updateExample();
  persist();
});
folder.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') folder.blur();
});
saveAs.addEventListener('change', persist);

// ---------- shortcuts ----------

async function showShortcuts() {
  try {
    const cmds = await chrome.commands.getAll();
    for (const c of cmds) {
      const dd = document.querySelector(`dd[data-command="${c.name}"]`);
      if (!dd) continue;
      dd.textContent = c.shortcut || 'Not set';
      dd.classList.toggle('unset', !c.shortcut);
    }
  } catch { /* leave the dashes */ }
}

document.getElementById('change-shortcuts').addEventListener('click', () => {
  chrome.tabs.create({ url: SHORTCUTS_URL });
});

// Pick up changes made on chrome://extensions/shortcuts without reopening.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) showShortcuts();
});
window.addEventListener('focus', showShortcuts);

// ---------- about ----------

document.getElementById('version').textContent = `Pixel Stash ${chrome.runtime.getManifest().version}`;
document.getElementById('feedback').href = feedbackUrl('extension');

// ---------- download location ----------

document.getElementById('download-settings').addEventListener('click', () => {
  chrome.tabs.create({ url: DOWNLOAD_SETTINGS_URL });
});

// Chrome has no API to read the download location, so show it once a save
// has told us where it is. Until then the prefix says "Downloads/".
async function showDownloadBase() {
  const b = await loadDownloadBase();
  if (!b) return;
  const name = b.base.split(b.sep).filter(Boolean).pop() || b.base;
  const prefix = document.getElementById('base');
  prefix.textContent = `${name}/`;
  prefix.title = b.base;
  document.getElementById('base-full').textContent = ` (${b.base.replace(/^\/(Users|home)\/[^/]+/, '~')})`;
}
showDownloadBase();

async function init() {
  const s = await loadSaveSettings();
  folder.value = s.folder;
  saveAs.checked = s.saveAs;
  updateExample();
  showShortcuts();
}

init();
