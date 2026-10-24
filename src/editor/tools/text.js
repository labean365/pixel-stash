// LAB-590: Text annotation tool.
//
// - Click on empty space to place a text box and start typing.
// - Click elsewhere or press Esc to finish. Empty text boxes are discarded.
// - Double-click any text (in any tool) to edit it again.
// - Size uses the toolbar's size presets (Small / Medium / Large);
//   color uses the current color.
// - Optional background "pill" (white or dark) for legibility on busy
//   screenshots, toggled from the toolbar.
// - System font stack only; no web fonts are downloaded.

const fabric = window.fabric;
const { IText, classRegistry } = fabric;

export const FONT_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';

const PILL = {
  light: { fill: 'rgba(255, 255, 255, 0.92)', edge: 'rgba(0, 0, 0, 0.12)' },
  dark: { fill: 'rgba(24, 24, 28, 0.88)', edge: 'rgba(255, 255, 255, 0.12)' },
};

/** Text with an optional rounded background pill (psBg: 'none' | 'light' | 'dark'). */
export class PsText extends IText {
  static type = 'PsText';

  constructor(text, options = {}) {
    super(text, {
      fontFamily: FONT_STACK,
      fontWeight: '600',
      lineHeight: 1.2,
      lockSkewingX: true,
      lockSkewingY: true,
      objectCaching: false, // the pill is drawn outside the text's own box
      psKind: 'text',
      psBg: 'none',
      editingBorderColor: '#5b46e5',
      cursorColor: undefined,
      ...options,
    });
    this.setControlVisible?.('mtr', false);

    // Fabric 7 positions objects by their center, so typing would grow the
    // text in both directions. Pin the top-left corner while editing instead.
    let anchor = null;
    this.on('editing:entered', () => {
      anchor = this.topLeft();
    });
    this.on('changed', () => {
      if (!anchor) return;
      const w = this.width * this.scaleX;
      const h = this.height * this.scaleY;
      this.set({ left: anchor.x + w / 2, top: anchor.y + h / 2 });
      this.setCoords();
    });
    this.on('editing:exited', () => {
      anchor = null;
    });
  }

  /** Top-left corner in scene coordinates (no rotation for text). */
  topLeft() {
    return {
      x: this.left - (this.width * this.scaleX) / 2,
      y: this.top - (this.height * this.scaleY) / 2,
    };
  }

  pillPadding() {
    return Math.round(this.fontSize * 0.35);
  }

  _renderBackground(ctx) {
    const pill = PILL[this.psBg];
    if (!pill) return;
    const dim = this._getNonTransformedDimensions();
    const pad = this.pillPadding();
    const w = dim.x + pad * 2;
    const h = dim.y + pad * 1.2;
    const r = Math.min(h / 2, this.fontSize * 0.45);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, r);
    ctx.fillStyle = pill.fill;
    ctx.fill();
    ctx.lineWidth = Math.max(1, this.fontSize / 24);
    ctx.strokeStyle = pill.edge;
    ctx.stroke();
    ctx.restore();
  }

  toObject(props = []) {
    return super.toObject(['psBg', ...props]);
  }
}

classRegistry.setClass(PsText);

/** @param {any} ctx the editor context from editor.js */
export function createTextTool(ctx) {
  const { canvas, history, state } = ctx;

  /** The text box created by this tool that is being typed into, if any. */
  let fresh = null;
  /** Whether a text box was being edited when the current click started. */
  let wasEditing = false;

  const point = (opt) => opt.scenePoint ?? canvas.getScenePoint(opt.e);

  function onBeforeDown() {
    wasEditing = Boolean(canvas.getActiveObject()?.isEditing);
  }

  function onDown(opt) {
    if (opt.target) return; // select / edit existing objects normally
    if (wasEditing) return; // this click just finishes the current text
    if (typeof opt.e.button === 'number' && opt.e.button !== 0) return;

    const p = point(opt);
    history.pause(); // the new text becomes one undo step once it has content
    const t = new PsText('', {
      left: p.x,
      top: p.y,
      fill: state.color,
      fontSize: ctx.textPx(),
      psBg: state.textBg,
    });
    canvas.add(t);
    // Start the text at the click point's x, with the first line centered on
    // the click's y (Fabric 7 positions by center; the empty text is one line tall).
    t.set({ left: p.x + t.width / 2, top: p.y });
    t.setCoords();
    fresh = t;
    canvas.setActiveObject(t);
    t.enterEditing();
    t.hiddenTextarea?.focus();
    canvas.requestRenderAll();
  }

  // Runs for every text that stops being edited, whichever tool is active.
  canvas.on('text:editing:exited', ({ target }) => {
    if (!target || target !== fresh) return;
    fresh = null;
    history.resume();
    if (!target.text.trim()) {
      canvas.remove(target); // nothing typed: no object, no undo step
      canvas.requestRenderAll();
    } else {
      history.record();
    }
  });

  // Resizing text with its corner handles changes the font size, not the scale.
  canvas.on('object:modified', ({ target }) => {
    if (target?.psKind !== 'text') return;
    if (target.scaleX === 1 && target.scaleY === 1) return;
    const tl = target.topLeft();
    target.set({ fontSize: Math.max(4, Math.round(target.fontSize * target.scaleY)), scaleX: 1, scaleY: 1 });
    target.set({ left: tl.x + target.width / 2, top: tl.y + target.height / 2 });
    target.setCoords();
  });

  return {
    label: 'Text',
    key: 't',
    activate() {
      canvas.selection = false;
      canvas.defaultCursor = 'text';
      canvas.on('mouse:down:before', onBeforeDown);
      canvas.on('mouse:down', onDown);
    },
    deactivate() {
      const active = canvas.getActiveObject();
      if (active?.isEditing) active.exitEditing();
      canvas.off('mouse:down:before', onBeforeDown);
      canvas.off('mouse:down', onDown);
      canvas.selection = true;
      canvas.defaultCursor = 'default';
    },
  };
}
