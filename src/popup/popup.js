const statusEl = document.getElementById('status');
const defaultStatus = statusEl.textContent;
const buttons = document.querySelectorAll('button[data-mode]');

document.getElementById('options').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
  window.close();
});

for (const btn of buttons) {
  btn.addEventListener('click', () => capture(btn.dataset.mode));
}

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
