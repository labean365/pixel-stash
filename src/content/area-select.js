// LAB-584: drag-to-select overlay, injected into the page on demand
// (chrome.scripting + activeTab, only after you click "Selected Area").
//
// Draws inside a closed shadow root so page CSS can't affect it, and removes
// itself completely before the screenshot is taken. Sends the selected
// rectangle (CSS px, relative to the viewport) to the service worker.
// Esc or a click without dragging cancels.

(() => {
  if (window.__pixelStashArea) return; // already selecting in this tab
  window.__pixelStashArea = true;

  const MIN = 4; // px; smaller drags count as a cancel

  const host = document.createElement('pixel-stash-area');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      :host { all: initial; }
      .layer {
        position: fixed; inset: 0;
        cursor: crosshair;
        background: rgba(0, 0, 0, 0.35);
        user-select: none;
        -webkit-user-select: none;
      }
      .layer.dragging { background: transparent; }
      .sel {
        position: fixed;
        display: none;
        outline: 1.5px solid #ffffff;
        box-shadow: 0 0 0 1px rgba(91, 70, 229, .9), 0 0 0 100vmax rgba(0, 0, 0, 0.35);
        pointer-events: none;
      }
      .size, .hint {
        position: fixed;
        font: 600 12px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
        color: #fff;
        background: rgba(27, 27, 32, 0.92);
        border-radius: 6px;
        padding: 6px 8px;
        pointer-events: none;
        white-space: nowrap;
        font-variant-numeric: tabular-nums;
      }
      .size { display: none; }
      .hint { left: 50%; top: 16px; transform: translateX(-50%); font-weight: 500; }
    </style>
    <div class="layer"></div>
    <div class="sel"></div>
    <div class="size"></div>
    <div class="hint">Drag to select an area · Esc to cancel</div>
  `;
  const layer = root.querySelector('.layer');
  const sel = root.querySelector('.sel');
  const size = root.querySelector('.size');
  const hint = root.querySelector('.hint');

  let start = null;
  let rect = null;

  function update(e) {
    const x = Math.max(0, Math.min(e.clientX, window.innerWidth));
    const y = Math.max(0, Math.min(e.clientY, window.innerHeight));
    const left = Math.min(start.x, x);
    const top = Math.min(start.y, y);
    const width = Math.abs(x - start.x);
    const height = Math.abs(y - start.y);
    rect = { x: left, y: top, width, height };
    Object.assign(sel.style, { display: 'block', left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    size.textContent = `${Math.round(width)} × ${Math.round(height)}`;
    const labelTop = top > 32 ? top - 30 : top + height + 8;
    Object.assign(size.style, { display: 'block', left: `${left}px`, top: `${Math.min(labelTop, window.innerHeight - 28)}px` });
  }

  function onDown(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    start = { x: e.clientX, y: e.clientY };
    layer.classList.add('dragging');
    hint.style.display = 'none';
    update(e);
  }

  function onMove(e) {
    if (!start) return;
    e.preventDefault();
    update(e);
  }

  function onUp(e) {
    if (!start) return;
    e.preventDefault();
    update(e);
    const r = rect;
    if (!r || r.width < MIN || r.height < MIN) {
      finish(null);
      return;
    }
    finish(r);
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finish(null);
    }
  }

  function cleanup() {
    window.removeEventListener('keydown', onKey, true);
    host.remove();
    delete window.__pixelStashArea;
  }

  function finish(r) {
    cleanup();
    if (!r) {
      chrome.runtime.sendMessage({ type: 'area-cancelled' });
      return;
    }
    // Wait for two frames so the overlay is gone from the screen before capturing.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        chrome.runtime.sendMessage({
          type: 'area-selected',
          rect: r,
          viewport: { width: window.innerWidth, height: window.innerHeight },
        });
      }),
    );
  }

  layer.addEventListener('mousedown', onDown);
  layer.addEventListener('mousemove', onMove);
  layer.addEventListener('mouseup', onUp);
  window.addEventListener('keydown', onKey, true);
  (document.documentElement || document.body).append(host);
})();
