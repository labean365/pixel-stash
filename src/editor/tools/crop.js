// LAB-587: Crop tool.
//
// - Drag to mark the area to keep. Adjust it with the edge/corner handles or
//   drag it to move. Dragging outside the frame starts a new one.
// - The bar at the bottom shows the output size live (in saved-image pixels).
// - Enter, double-click inside the frame, or Apply = crop. Esc or Cancel = leave it.
//
// Cropping is non-destructive: the original capture stays intact and the
// editor shows a window into it (state.crop, in original-image pixels).
// Annotations shift with the crop so they stay on the same content.
// Each crop is one undo step; undo restores the previous crop window.

const MIN_SIZE_CSS = 8;

/** @param {any} ctx the editor context from editor.js */
export function createCropTool(ctx) {
  const { canvas, fabric, history, state } = ctx;
  const bar = document.getElementById('crop-bar');
  const sizeLabel = document.getElementById('crop-size');

  /** @type {any} */ let frame = null;
  /** @type {{x:number,y:number} | null} */ let start = null;
  let drawing = false;

  const point = (opt) => opt.scenePoint ?? canvas.getScenePoint(opt.e);

  /** The frame's area in current image px, clamped to the image. */
  function frameRect() {
    if (!frame) return null;
    const w = frame.width * frame.scaleX;
    const h = frame.height * frame.scaleY;
    const x1 = Math.max(0, Math.round(frame.left - w / 2));
    const y1 = Math.max(0, Math.round(frame.top - h / 2));
    const x2 = Math.min(state.imgW, Math.round(frame.left + w / 2));
    const y2 = Math.min(state.imgH, Math.round(frame.top + h / 2));
    if (x2 <= x1 || y2 <= y1) return null;
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }

  function updateLabel() {
    const r = frameRect();
    sizeLabel.textContent = r ? `${r.w} × ${r.h} px` : 'Drag to select the area to keep';
    document.getElementById('crop-apply').disabled = !r;
  }

  function makeFrame(x, y) {
    const f = new fabric.Rect({
      left: x,
      top: y,
      width: 0,
      height: 0,
      fill: 'rgba(0,0,0,0)',
      stroke: null,
      strokeWidth: 0,
      hasBorders: true,
      borderColor: '#ffffff',
      borderDashArray: [6, 4],
      borderScaleFactor: 1.5,
      cornerColor: '#ffffff',
      cornerStrokeColor: '#1b1b20',
      cornerStyle: 'rect',
      cornerSize: 10,
      transparentCorners: false,
      lockRotation: true,
      excludeFromExport: true,
      selectable: false,
      evented: false,
      psKind: 'crop-frame',
    });
    f.setControlVisible('mtr', false);
    return f;
  }

  /** Fold scale into width/height and keep the frame inside the image. */
  function normalizeFrame() {
    if (!frame) return;
    const r = frameRect();
    if (!r) return;
    frame.set({ width: r.w, height: r.h, scaleX: 1, scaleY: 1, left: r.x + r.w / 2, top: r.y + r.h / 2 });
    frame.setCoords();
  }

  function keepInside({ target }) {
    if (target !== frame) return;
    const w = frame.width * frame.scaleX;
    const h = frame.height * frame.scaleY;
    frame.set({
      left: Math.min(Math.max(frame.left, w / 2), state.imgW - w / 2),
      top: Math.min(Math.max(frame.top, h / 2), state.imgH - h / 2),
    });
    updateLabel();
  }

  // Darken everything outside the frame.
  function drawShade({ ctx: c }) {
    // Only on the main canvas layer; the overlay layer (handles) renders separately.
    if (!frame || !c || c !== canvas.getContext()) return;
    const w = frame.width * frame.scaleX;
    const h = frame.height * frame.scaleY;
    const v = canvas.viewportTransform;
    c.save();
    c.transform(v[0], v[1], v[2], v[3], v[4], v[5]);
    c.beginPath();
    c.rect(0, 0, state.imgW, state.imgH);
    c.rect(frame.left - w / 2, frame.top - h / 2, w, h);
    c.fillStyle = 'rgba(0, 0, 0, 0.55)';
    c.fill('evenodd');
    c.restore();
  }

  function onDown(opt) {
    if (opt.target === frame && frame) return; // move/resize the existing frame
    if (typeof opt.e.button === 'number' && opt.e.button !== 0) return;
    const p = point(opt);
    start = {
      x: Math.min(Math.max(p.x, 0), state.imgW),
      y: Math.min(Math.max(p.y, 0), state.imgH),
    };
    if (frame) canvas.remove(frame);
    frame = makeFrame(start.x, start.y);
    canvas.add(frame);
    drawing = true;
    updateLabel();
  }

  function onMove(opt) {
    if (!drawing || !frame || !start) return;
    const p = point(opt);
    const x = Math.min(Math.max(p.x, 0), state.imgW);
    const y = Math.min(Math.max(p.y, 0), state.imgH);
    let dx = x - start.x;
    let dy = y - start.y;
    if (opt.e.shiftKey) {
      const side = Math.min(Math.abs(dx), Math.abs(dy));
      dx = (dx < 0 ? -1 : 1) * side;
      dy = (dy < 0 ? -1 : 1) * side;
    }
    frame.set({ width: Math.abs(dx), height: Math.abs(dy), left: start.x + dx / 2, top: start.y + dy / 2 });
    frame.setCoords();
    updateLabel();
    canvas.requestRenderAll();
  }

  function onUp() {
    if (!drawing || !frame) return;
    drawing = false;
    start = null;
    const min = MIN_SIZE_CSS * state.dpr;
    if (frame.width < min || frame.height < min) {
      canvas.remove(frame);
      frame = null;
    } else {
      frame.set({ selectable: true, evented: true });
      frame.setCoords();
      canvas.setActiveObject(frame);
    }
    updateLabel();
    canvas.requestRenderAll();
  }

  function onModified({ target }) {
    if (target !== frame) return;
    normalizeFrame();
    updateLabel();
  }

  function onDblClick(opt) {
    if (frame && opt.target === frame) apply();
  }

  function apply() {
    const r = frameRect();
    if (!r) return;
    // Leaving the tool removes the frame and resumes history first,
    // so the crop below is recorded as one clean undo step.
    ctx.setTool('select');
    const current = state.crop;
    const next = { x: current.x + r.x, y: current.y + r.y, w: r.w, h: r.h };
    if (r.x === 0 && r.y === 0 && r.w === state.imgW && r.h === state.imgH) return; // nothing to crop
    for (const o of canvas.getObjects()) {
      // Position only; arrows derive their endpoints from position + shape.
      o.set({ left: o.left - r.x, top: o.top - r.y });
      o.setCoords();
    }
    ctx.setCrop(next, { refit: true });
    history.record();
    ctx.toast(`Cropped to ${r.w} × ${r.h} px`);
  }

  function cancel() {
    ctx.setTool('select');
  }

  document.getElementById('crop-apply').addEventListener('click', apply);
  document.getElementById('crop-cancel').addEventListener('click', cancel);

  return {
    label: 'Crop',
    key: 'c',
    activate() {
      history.pause(); // the frame is not an annotation
      canvas.discardActiveObject();
      canvas.forEachObject((o) => { o.selectable = false; o.evented = false; });
      canvas.selection = false;
      canvas.defaultCursor = 'crosshair';
      canvas.on('mouse:down', onDown);
      canvas.on('mouse:move', onMove);
      canvas.on('mouse:up', onUp);
      canvas.on('mouse:dblclick', onDblClick);
      canvas.on('object:moving', keepInside);
      canvas.on('object:scaling', updateLabel);
      canvas.on('object:modified', onModified);
      canvas.on('after:render', drawShade);
      bar.hidden = false;
      updateLabel();
      canvas.requestRenderAll();
    },
    deactivate() {
      canvas.off('mouse:down', onDown);
      canvas.off('mouse:move', onMove);
      canvas.off('mouse:up', onUp);
      canvas.off('mouse:dblclick', onDblClick);
      canvas.off('object:moving', keepInside);
      canvas.off('object:scaling', updateLabel);
      canvas.off('object:modified', onModified);
      canvas.off('after:render', drawShade);
      if (frame) {
        canvas.discardActiveObject();
        canvas.remove(frame);
        frame = null;
      }
      drawing = false;
      start = null;
      bar.hidden = true;
      canvas.selection = true;
      canvas.defaultCursor = 'default';
      canvas.forEachObject((o) => { o.selectable = true; o.evented = true; });
      history.resume();
      canvas.requestRenderAll();
    },
    /** Enter applies; Delete/Backspace must not delete the frame as an object. */
    onKeyDown(e) {
      if (e.key === 'Enter') { e.preventDefault(); apply(); return true; }
      if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); return true; }
      return false;
    },
  };
}
