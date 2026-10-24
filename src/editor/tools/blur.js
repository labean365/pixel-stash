// LAB-591: Blur / redact tool.
//
// - Drag a rectangle over anything sensitive (emails, account data, API keys).
// - Two modes, picked in the toolbar: Pixelate (default) or Solid black.
// - Regions stay movable/resizable until you save.
//
// Redaction is destructive in the saved PNG: pixelation averages each block
// (default 10 page px) so the original pixels are not recoverable, and a light
// Gaussian blur is deliberately NOT offered, since blurred text can sometimes
// be reconstructed. The live capture in IndexedDB is untouched; only the
// exported image is redacted.

const fabric = window.fabric;
const { Rect, classRegistry } = fabric;

const BLOCK_CSS = 10; // pixel block size in page CSS px
const MIN_SIZE_CSS = 4;

/** A rectangle that pixelates (or blacks out) the screenshot underneath it. */
export class Redact extends Rect {
  static type = 'Redact';

  constructor(options = {}) {
    super({
      fill: '#111111',
      stroke: null,
      strokeWidth: 0,
      lockRotation: true,
      lockSkewingX: true,
      lockSkewingY: true,
      objectCaching: false, // content depends on the screenshot under it
      psKind: 'blur',
      psMode: 'pixelate',
      psBlock: 20,
      ...options,
    });
    this.setControlVisible?.('mtr', false);
  }

  toObject(props = []) {
    return super.toObject(['psMode', 'psBlock', ...props]);
  }

  /**
   * Average the screenshot under this region into blocks.
   * Returns a small canvas (one pixel per block) or null if off-image.
   */
  _pixelate() {
    const bg = this.canvas?.backgroundImage;
    const el = bg?.getElement?.();
    if (!el) return null;

    // Region in scene px; the background's top-left is at scene (0,0) and shows
    // the original capture starting at (cropX, cropY).
    const w = this.width * this.scaleX;
    const h = this.height * this.scaleY;
    const sx = Math.round(this.left - w / 2 + (bg.cropX || 0));
    const sy = Math.round(this.top - h / 2 + (bg.cropY || 0));
    const sw = Math.max(1, Math.round(w));
    const sh = Math.max(1, Math.round(h));
    const block = Math.max(2, Math.round(this.psBlock));

    const key = [sx, sy, sw, sh, block, el.naturalWidth || el.width].join(',');
    if (this._pxKey === key && this._pxCanvas) return this._pxCanvas;

    const src = document.createElement('canvas');
    src.width = sw;
    src.height = sh;
    const sctx = src.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(el, sx, sy, sw, sh, 0, 0, sw, sh);
    const { data } = sctx.getImageData(0, 0, sw, sh);

    const cols = Math.ceil(sw / block);
    const rows = Math.ceil(sh / block);
    const out = document.createElement('canvas');
    out.width = cols;
    out.height = rows;
    const octx = out.getContext('2d');
    const img = octx.createImageData(cols, rows);

    for (let by = 0; by < rows; by++) {
      for (let bx = 0; bx < cols; bx++) {
        let r = 0, g = 0, b = 0, n = 0;
        const x0 = bx * block, y0 = by * block;
        const x1 = Math.min(x0 + block, sw), y1 = Math.min(y0 + block, sh);
        for (let y = y0; y < y1; y++) {
          let i = (y * sw + x0) * 4;
          for (let x = x0; x < x1; x++, i += 4) {
            r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
          }
        }
        const o = (by * cols + bx) * 4;
        img.data[o] = r / n;
        img.data[o + 1] = g / n;
        img.data[o + 2] = b / n;
        img.data[o + 3] = 255; // fully opaque: nothing underneath shows through
      }
    }
    octx.putImageData(img, 0, 0);

    this._pxKey = key;
    this._pxCanvas = out;
    return out;
  }

  _render(ctx) {
    const w = this.width;
    const h = this.height;
    if (this.psMode === 'pixelate') {
      const px = this._pixelate();
      if (px) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(-w / 2, -h / 2, w, h);
        ctx.clip(); // the last row/column of blocks may be partial
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(px, -w / 2, -h / 2, px.width * (this.psBlock / this.scaleX), px.height * (this.psBlock / this.scaleY));
        ctx.restore();
        return;
      }
    }
    ctx.fillStyle = '#111111';
    ctx.fillRect(-w / 2, -h / 2, w, h);
  }
}

classRegistry.setClass(Redact);

/** @param {any} ctx the editor context from editor.js */
export function createBlurTool(ctx) {
  const { canvas, history, state } = ctx;

  /** @type {Redact | null} */ let rect = null;
  /** @type {{x:number,y:number} | null} */ let start = null;

  const point = (opt) => opt.scenePoint ?? canvas.getScenePoint(opt.e);
  const blockPx = () => Math.max(4, Math.round(BLOCK_CSS * state.dpr));

  function onDown(opt) {
    if (opt.target) return;
    if (typeof opt.e.button === 'number' && opt.e.button !== 0) return;
    start = point(opt);
    history.pause();
    canvas.discardActiveObject();
    rect = new Redact({
      left: start.x,
      top: start.y,
      width: 0,
      height: 0,
      psMode: state.blurMode,
      psBlock: blockPx(),
      selectable: false,
      evented: false,
    });
    canvas.add(rect);
  }

  function onMove(opt) {
    if (!rect || !start) return;
    const p = point(opt);
    const dx = p.x - start.x;
    const dy = p.y - start.y;
    rect.set({ width: Math.abs(dx), height: Math.abs(dy), left: start.x + dx / 2, top: start.y + dy / 2 });
    rect.setCoords();
    canvas.requestRenderAll();
  }

  function finish() {
    if (!rect) return;
    const r = rect;
    rect = null;
    start = null;
    const min = MIN_SIZE_CSS * state.dpr;
    if (r.width < min || r.height < min) {
      canvas.remove(r);
      history.resume();
      canvas.requestRenderAll();
      return;
    }
    r.set({ selectable: true, evented: true });
    r.setCoords();
    canvas.setActiveObject(r);
    history.resume();
    history.record(); // one undo step per region
    canvas.requestRenderAll();
  }

  // Fold resize scaling into width/height so blocks stay square.
  canvas.on('object:modified', ({ target }) => {
    if (target?.psKind !== 'blur') return;
    if (target.scaleX === 1 && target.scaleY === 1) return;
    target.set({ width: target.width * target.scaleX, height: target.height * target.scaleY, scaleX: 1, scaleY: 1 });
    target.setCoords();
  });

  return {
    label: 'Blur',
    key: 'b',
    activate() {
      canvas.selection = false;
      canvas.defaultCursor = 'crosshair';
      canvas.on('mouse:down', onDown);
      canvas.on('mouse:move', onMove);
      canvas.on('mouse:up', finish);
    },
    deactivate() {
      finish();
      canvas.off('mouse:down', onDown);
      canvas.off('mouse:move', onMove);
      canvas.off('mouse:up', finish);
      canvas.selection = true;
      canvas.defaultCursor = 'default';
    },
  };
}
