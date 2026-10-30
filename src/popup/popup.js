import { renderShortcuts } from '../shared/shortcuts.js';

const statusEl = document.getElementById('status');

// Editor shortcuts: collapsible, remembers whether you left it open.
const more = document.getElementById('more');
renderShortcuts(document.getElementById('editor-list'));
try { more.open = localStorage.getItem('popup.shortcutsOpen') === '1'; } catch { /* ignore */ }
more.addEventListener('toggle', () => {
  try { localStorage.setItem('popup.shortcutsOpen', more.open ? '1' : '0'); } catch { /* ignore */ }
});
const defaultStatus = statusEl.textContent;
const buttons = document.querySelectorAll('button[data-mode]');

document.getElementById('options').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
  window.close();
});

for (const btn of buttons) {
  btn.addEventListener('click', () => capture(btn.dataset.mode));
}

// Show the current shortcut next to each mode (users can remap them in Chrome).
const COMMAND_FOR_MODE = { visible: 'capture-visible', area: 'capture-area', fullpage: 'capture-fullpage' };
chrome.commands.getAll().then((cmds) => {
  const keys = Object.fromEntries(cmds.map((c) => [c.name, c.shortcut]));
  for (const btn of buttons) {
    const kbd = btn.querySelector('kbd');
    if (kbd) kbd.textContent = keys[COMMAND_FOR_MODE[btn.dataset.mode]] || '';
  }
}).catch(() => {});

async function capture(mode) {
  setBusy(true);
  if (mode === 'fullpage') {
    clearTimeout(showStatus.t);
    statusEl.classList.remove('error');
    statusEl.textContent = 'Capturing full page… keep this tab open';
  }
  try {
    const res = await chrome.runtime.sendMessage({ type: 'capture', mode });
    if (res?.ok) {
      window.close(); // editor tab takes over
      return;
    }
    showStatus(res?.reason || 'Capture failed', true);
  } catch (err) {
    showStatus(String(err?.message || err), true);
  } finally {
    setBusy(false);
  }
}

function setBusy(busy) {
  for (const b of buttons) b.disabled = busy;
}

function showStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('error', isError);
  clearTimeout(showStatus.t);
  showStatus.t = setTimeout(() => {
    statusEl.textContent = defaultStatus;
    statusEl.classList.remove('error');
  }, 3000);
}
