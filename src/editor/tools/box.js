// LAB-588: Box (rectangle outline) tool.
//
// - Drag on empty space to draw a box in the current color + stroke.
// - Hold Shift while dragging for a square.
// - Clicking an existing annotation still selects/moves/resizes it, so you
//   can adjust boxes without switching back to Select.
// - Boxes are hit-tested on their outline only, so you can start a new box
//   inside an existing one.
// - After resizing, scale is folded back into width/height so the corner
//   radius and outline stay crisp and undo snapshots stay simple.

const RADIUS_CSS = 2; // slight corner rounding, in page CSS px
const MIN_SIZE_CSS = 4; // smaller drags are treated as clicks, not boxes

/** @param {any} ctx the editor context from editor.js */
export function createBoxTool(ctx) {
  const { canvas, fabric, history, state } = ctx;

  /** @type {any} */ let rect = null;
  /** @type {{x:number,y:number} | null} */ let start = null;

  const radius = () => Math.round(RADIUS_CSS * state.dpr);
  const point = (opt) => opt.scenePoint ?? canvas.getScenePoint(opt.e);

  function onDown(opt) {
    if (opt.target) return; // let Fabric handle the existing object
    if (typeof opt.e.button === 'number' && opt.e.button !== 0) return;

    start = point(opt);
    history.pause();
    canvas.discardActiveObject();
    rect = new fabric.Rect({
      left: start.x,
      top: start.y,
      width: 0,
      height: 0,
      fill: 'transparent',
      stroke: state.color,
      strokeWidth: ctx.strokePx(),
      rx: radius(),
      ry: radius(),
      strokeUniform: true,
      perPixelTargetFind: true,
      selectable: false,
      evented: false,
      psKind: 'box',
    });
    canvas.add(rect);
  }

  function onMove(opt) {
    if (!rect || !start) return;
    const p = point(opt);
    let dx = p.x - start.x;
    let dy = p.y - start.y;
    if (opt.e.shiftKey) {
      const side = Math.max(Math.abs(dx), Math.abs(dy));
      dx = (dx < 0 ? -1 : 1) * side;
      dy = (dy < 0 ? -1 : 1) * side;
    }
    // Fabric 7 positions by center by default.
    rect.set({
      width: Math.abs(dx),
      height: Math.abs(dy),
      left: start.x + dx / 2,
      top: start.y + dy / 2,
    });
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
    history.record(); // exactly one undo step per box
    canvas.requestRenderAll();
  }

  // Fold resize scaling back into width/height (any tool, any time).
  canvas.on('object:modified', ({ target }) => {
    if (target?.psKind !== 'box') return;
    if (target.scaleX === 1 && target.scaleY === 1) return;
    target.set({
      width: target.width * target.scaleX,
      height: target.height * target.scaleY,
      scaleX: 1,
      scaleY: 1,
    });
    target.setCoords();
  });

  return {
    label: 'Box',
    key: 'r',
    activate() {
      canvas.selection = false; // dragging on empty space draws, not rubber-band selects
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
