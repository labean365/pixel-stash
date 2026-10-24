// LAB-589: Arrow tool.
//
// - Drag from tail to head; the arrowhead scales with the stroke width.
// - Hold Shift to snap the angle to 45° steps (while drawing or dragging an end).
// - After drawing, each end has its own handle you can drag; drag the shaft to move it.
//
// Arrows are a small Fabric class (Arrow extends Line) registered with Fabric's
// class registry, so they serialize for undo/redo and come back with their handles.

const fabric = window.fabric;
const { Point, Line, Control, classRegistry, util } = fabric;

const MIN_LENGTH_CSS = 6; // shorter drags are treated as clicks

/** Snap point p to the nearest 45° ray from anchor a, keeping its distance. */
function snap45(a, p) {
  const dx = p.x - a.x;
  const dy = p.y - a.y;
  const len = Math.hypot(dx, dy);
  const step = Math.PI / 4;
  const ang = Math.round(Math.atan2(dy, dx) / step) * step;
  return new Point(a.x + Math.cos(ang) * len, a.y + Math.sin(ang) * len);
}

/** Absolute (scene) positions of an arrow's tail and head. */
export function getEndpoints(arrow) {
  const rel = arrow.calcLinePoints();
  const m = arrow.calcTransformMatrix();
  // calcLinePoints() is ordered by x1/y1 vs x2/y2, so it keeps tail = 1, head = 2.
  return {
    tail: util.transformPoint(new Point(rel.x1, rel.y1), m),
    head: util.transformPoint(new Point(rel.x2, rel.y2), m),
  };
}

function setEndpoints(arrow, tail, head) {
  arrow.set({ x1: tail.x, y1: tail.y, x2: head.x, y2: head.y });
  arrow.setCoords();
}

function renderHandle(ctx, left, top, _style, obj) {
  const r = 6;
  ctx.save();
  ctx.beginPath();
  ctx.arc(left, top, r, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = obj.borderColor || '#5b46e5';
  ctx.stroke();
  ctx.restore();
}

function endpointControl(which) {
  return new Control({
    actionName: 'modifyArrow',
    cursorStyle: 'crosshair',
    sizeX: 18,
    sizeY: 18,
    positionHandler(_dim, _finalMatrix, obj) {
      const pts = getEndpoints(obj);
      const p = which === 'tail' ? pts.tail : pts.head;
      return util.transformPoint(p, obj.canvas.viewportTransform);
    },
    actionHandler(e, transform, x, y) {
      const obj = transform.target;
      const pts = getEndpoints(obj);
      const fixed = which === 'tail' ? pts.head : pts.tail;
      let moved = new Point(x, y);
      if (e.shiftKey) moved = snap45(fixed, moved);
      if (which === 'tail') setEndpoints(obj, moved, fixed);
      else setEndpoints(obj, fixed, moved);
      return true;
    },
    render: renderHandle,
  });
}

export class Arrow extends Line {
  static type = 'Arrow';

  static createControls() {
    return { controls: { tail: endpointControl('tail'), head: endpointControl('head') } };
  }

  constructor(points, options = {}) {
    super(points, {
      fill: null,
      strokeLineCap: 'round',
      hasBorders: false,
      lockScalingX: true,
      lockScalingY: true,
      lockRotation: true,
      lockSkewingX: true,
      lockSkewingY: true,
      perPixelTargetFind: true, // only the arrow itself is clickable, not its bounding box
      objectCaching: false, // the head extends past the line's bounding box
      psKind: 'arrow',
      ...options,
    });
  }

  /** Head length in object units; grows with stroke width. */
  headSize(len) {
    const sw = this.strokeWidth || 1;
    const length = Math.min(Math.max(sw * 4, 10), len * 0.6);
    return { length, halfWidth: length * 0.55 };
  }

  _render(ctx) {
    const { x1, y1, x2, y2 } = this.calcLinePoints();
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (!len) return;
    const ux = dx / len;
    const uy = dy / len;
    const { length: hl, halfWidth: hw } = this.headSize(len);
    const color = typeof this.stroke === 'string' ? this.stroke : '#E5383B';

    // Shaft stops inside the head so the round cap doesn't poke through the tip.
    const baseX = x2 - ux * hl;
    const baseY = y2 - uy * hl;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2 - ux * hl * 0.6, y2 - uy * hl * 0.6);
    ctx.lineWidth = this.strokeWidth;
    ctx.lineCap = 'round';
    ctx.strokeStyle = color;
    ctx.stroke();

    // Head: filled triangle.
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(baseX - uy * hw, baseY + ux * hw);
    ctx.lineTo(baseX + uy * hw, baseY - ux * hw);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1, this.strokeWidth * 0.5);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.stroke(); // slightly rounds the head's corners
  }
}

classRegistry.setClass(Arrow);

/** @param {any} ctx the editor context from editor.js */
export function createArrowTool(ctx) {
  const { canvas, history, state } = ctx;

  /** @type {Arrow | null} */ let arrow = null;
  /** @type {Point | null} */ let start = null;

  const point = (opt) => opt.scenePoint ?? canvas.getScenePoint(opt.e);

  function onDown(opt) {
    if (opt.target) return; // let Fabric handle existing objects
    if (typeof opt.e.button === 'number' && opt.e.button !== 0) return;
    start = point(opt);
    history.pause();
    canvas.discardActiveObject();
    arrow = new Arrow([start.x, start.y, start.x, start.y], {
      stroke: state.color,
      strokeWidth: ctx.strokePx(),
      selectable: false,
      evented: false,
    });
    canvas.add(arrow);
  }

  function onMove(opt) {
    if (!arrow || !start) return;
    let p = point(opt);
    if (opt.e.shiftKey) p = snap45(start, p);
    setEndpoints(arrow, start, p);
    canvas.requestRenderAll();
  }

  function finish() {
    if (!arrow) return;
    const a = arrow;
    arrow = null;
    start = null;
    const { tail, head } = getEndpoints(a);
    if (Math.hypot(head.x - tail.x, head.y - tail.y) < MIN_LENGTH_CSS * state.dpr) {
      canvas.remove(a);
      history.resume();
      canvas.requestRenderAll();
      return;
    }
    a.set({ selectable: true, evented: true });
    a.setCoords();
    canvas.setActiveObject(a);
    history.resume();
    history.record(); // one undo step per arrow
    canvas.requestRenderAll();
  }

  return {
    label: 'Arrow',
    key: 'a',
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
