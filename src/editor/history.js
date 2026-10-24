// Undo/redo for the annotation layer.
//
// Each history entry is a JSON snapshot of the canvas objects (the screenshot
// itself is the background image and is not part of the snapshot). Changes are
// recorded automatically from Fabric's add/modify/remove events, coalesced per
// microtask so one user action = one undo step.
//
// Tools that change something Fabric doesn't report (e.g. crop changing the
// background, LAB-587) can call history.record() themselves, and can extend
// snapshots via the getExtraState/setExtraState hooks.

export class History {
  /**
   * @param {any} canvas Fabric canvas
   * @param {{ limit?: number, props?: string[], onChange?: () => void }} [opts]
   */
  constructor(canvas, { limit = 100, props = [], onChange } = {}) {
    this.canvas = canvas;
    this.limit = limit;
    this.props = props;
    this.onChange = onChange;
    this.stack = [];
    this.index = -1;
    this.restoring = false;
    this.pending = false;
    this.busy = false;
    /** @type {null | (() => any)} */
    this.getExtraState = null;
    /** @type {null | ((extra: any) => Promise<void> | void)} */
    this.setExtraState = null;

    for (const ev of ['object:added', 'object:modified', 'object:removed']) {
      canvas.on(ev, () => this.schedule());
    }
  }

  serialize() {
    return JSON.stringify({
      objects: this.canvas.getObjects().map((o) => o.toObject(this.props)),
      extra: this.getExtraState ? this.getExtraState() : null,
    });
  }

  schedule() {
    if (this.restoring || this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      this.record();
    });
  }

  record() {
    if (this.restoring) return;
    const snap = this.serialize();
    if (this.stack[this.index] === snap) return;
    this.stack.splice(this.index + 1);
    this.stack.push(snap);
    if (this.stack.length > this.limit) this.stack.shift();
    this.index = this.stack.length - 1;
    this.onChange?.();
  }

  /** Start fresh from the current canvas state (e.g. after loading a capture). */
  reset() {
    this.stack = [this.serialize()];
    this.index = 0;
    this.onChange?.();
  }

  get canUndo() { return this.index > 0 && !this.busy; }
  get canRedo() { return this.index < this.stack.length - 1 && !this.busy; }
  /** True once anything has changed since the capture was loaded. */
  get dirty() { return this.index > 0; }

  async undo() {
    if (!this.canUndo) return;
    await this.goto(this.index - 1);
  }

  async redo() {
    if (!this.canRedo) return;
    await this.goto(this.index + 1);
  }

  async goto(i) {
    this.busy = true;
    this.restoring = true;
    try {
      const { objects, extra } = JSON.parse(this.stack[i]);
      const enlivened = await window.fabric.util.enlivenObjects(objects);
      const c = this.canvas;
      c.discardActiveObject();
      c.remove(...c.getObjects());
      if (enlivened.length) c.add(...enlivened);
      if (this.setExtraState) await this.setExtraState(extra);
      c.requestRenderAll();
      this.index = i;
    } finally {
      this.restoring = false;
      this.busy = false;
      this.onChange?.();
    }
  }
}
