import { cleanFolder, loadSaveSettings, storeSaveSettings } from '../shared/save-settings.js';
import { buildFilename } from '../editor/save.js';

const form = document.getElementById('form');
const folder = document.getElementById('folder');
const saveAs = document.getElementById('saveAs');
const example = document.getElementById('example');
const status = document.getElementById('status');

const sample = { url: 'https://labean.org/', createdAt: Date.now() };

function updateExample() {
  const f = cleanFolder(folder.value);
  example.textContent = `Downloads/${f ? `${f}/` : ''}${buildFilename(sample)}`;
}

async function init() {
  const s = await loadSaveSettings();
  folder.value = s.folder;
  saveAs.checked = s.saveAs;
  updateExample();
}

folder.addEventListener('input', updateExample);

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const cleaned = cleanFolder(folder.value);
  folder.value = cleaned;
  updateExample();
  try {
    await storeSaveSettings({ folder: cleaned, saveAs: saveAs.checked });
    status.textContent = 'Saved';
  } catch (err) {
    status.textContent = `Couldn't save: ${err?.message || err}`;
  }
  setTimeout(() => { status.textContent = ''; }, 2000);
});

init();
