// Pixel Stash editor shell (LAB-586).
//
// Loads a capture from local IndexedDB onto a Fabric.js canvas as the
// background image, and provides the shared editor plumbing every tool uses:
// toolbar, tool switching, color + stroke presets, selection, delete,
// undo/redo and zoom.
//
// Coordinates: canvas objects live in *image pixels* (the capture's native
// resolution). Zoom only changes how big that is drawn on screen, so export
// (LAB-592) can always render at full resolution.
//
// Tools live in ./tools/ and plug in via registerTool():
//   crop LAB-587 · box LAB-588 · arrow LAB-589 · text LAB-590 · blur LAB-591

import { getCapture } from '../shared/capture-store.js';
import { History } from './history.js';
import { COLORS, STROKES, TEXT_BGS, BLUR_MODES, loadSettings, saveSettings } from './settings.js';
import { saveImage, copyImage } from './save.js';
import { renderShortcuts, formatKeys } from '../shared/shortcuts.js';
import { createBoxTool } from './tools/box.js';
import { createArrowTool } from './tools/arrow.js';
import { createCropTool } from './tools/crop.js';
import { createTextTool } from './tools/text.js';
import { createBlurTool } from './tools/blur.js';

const fabric = window.fabric;
const $ = (id) => document.getElementById(id);

// Custom properties that must survive undo/redo snapshots.
const CUSTOM_PROPS = ['psKind', 'psBg', 'psMode', 'psBlock'];

// Zoom levels, as a multiple of the size the page appeared on screen (1 = 100%).
const ZOOM_STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2, 3, 4];
const ZOOM_MIN = 0.05;
const ZOOM_MAX = 8;
const STAGE_PADDING = 24;

const state = {
  tool: 'select',
  color: COLORS[0].hex,
  stroke: 'medium',
  /** Text background pill: 'none' | 'light' | 'dark' (LAB-590). */
  textBg: 'none',
  /** Redaction style: 'pixelate' | 'solid' (LAB-591). */
  blurMode: 'pixelate',
  /** Image pixels per CSS pixel on the page that was captured (2 on Retina). */
  dpr: 1,
  /** Current zoom; 1 = the size it looked on the page. */
  zoom: 1,
  /** True while zoom should follow the window size. */
  autoFit: true,
  /** Current image size in px (after any crop). */
  imgW: 0,
  imgH: 0,
  /** Visible window into the original capture, in original-image px (LAB-587). */
  crop: { x: 0, y: 0, w: 0, h: 0 },
  /** @type {import('../shared/capture-store.js').CaptureRecord | null} */
  capture: null,
};

// ---------- canvas ----------

applyFabricDefaults();

const canvas = new fabric.Canvas('canvas', {
  width: 1,
  height: 1,
  selection: true,
  preserveObjectStacking: true,
  uniformScaling: false, // free resize; hold Shift to keep proportions
  targetFindTolerance: 6, // makes thin outlines (boxes hit-test on their stroke) easier to grab
  selectionColor: 'rgba(91, 70, 229, 0.12)',
  selectionBorderColor: '#5b46e5',
  selectionLineWidth: 1,
});

const history = new History(canvas, {
  props: CUSTOM_PROPS,
  onChange: updateUndoButtons,
});

function applyFabricDefaults() {
  const interactive = fabric.InteractiveFabricObject?.ownDefaults;
  if (interactive) {
    Object.assign(interactive, {
      borderColor: '#5b46e5',
      cornerColor: '#ffffff',
      cornerStrokeColor: '#5b46e5',
      cornerStyle: 'circle',
      cornerSize: 10,
      transparentCorners: false,
      borderScaleFactor: 1.5,
      padding: 2,
    });
  }
  const base = fabric.FabricObject?.ownDefaults;
  if (base) {
    Object.assign(base, {
      strokeUniform: true, // resizing a box doesn't fatten its outline
      objectCaching: true,
    });
  }
}

// ---------- tools ----------

/**
 * @typedef {{
 *   label: string,
 *   key: string,
 *   ticket?: string,
 *   activate?: (ctx: typeof ctx) => void,
 *   deactivate?: (ctx: typeof ctx) => void,
 * }} Tool
 */

/** @type {Record<string, Tool>} */
const tools = {
  select: {
    label: 'Select',
    key: 'v',
    activate() {
      canvas.isDrawingMode = false;
      canvas.selection = true;
      canvas.defaultCursor = 'default';
      canvas.forEachObject((o) => { o.selectable = true; o.evented = true; });
    },
  },
  crop: { label: 'Crop', key: 'c', ticket: 'LAB-587' },
  box: { label: 'Box', key: 'r', ticket: 'LAB-588' },
  arrow: { label: 'Arrow', key: 'a', ticket: 'LAB-589' },
  text: { label: 'Text', key: 't', ticket: 'LAB-590' },
  blur: { label: 'Blur', key: 'b', ticket: 'LAB-591' },
};

/** Tool tickets call this to replace a placeholder with the real tool. */
function registerTool(name, tool) {
  tools[name] = { ...tools[name], ...tool, ticket: undefined };
  renderToolButtons();
}

function setTool(name) {
  const next = tools[name];
  if (!next) return;
  if (next.ticket) {
    toast(`${next.label} is coming in ${next.ticket}`);
    return;
  }
  if (state.tool === name && name !== 'select') return;
  tools[state.tool]?.deactivate?.(ctx);
  state.tool = name;
  next.activate?.(ctx);
  renderToolButtons();
  updateContextControls();
}

function renderToolButtons() {
  for (const btn of document.querySelectorAll('[data-tool]')) {
    const tool = tools[btn.dataset.tool];
    const pending = Boolean(tool?.ticket);
    btn.setAttribute('aria-pressed', String(btn.dataset.tool === state.tool));
    btn.classList.toggle('pending', pending);
    btn.style.opacity = pending ? '0.45' : '';
    btn.title = pending
      ? `${tool.label} (${tool.key.toUpperCase()}) · coming in ${tool.ticket}`
      : `${tool.label} (${tool.key.toUpperCase()})`;
  }
}

// ---------- style presets ----------

/** Stroke width in image pixels for the current preset. */
function strokePx(id = state.stroke) {
  const preset = STROKES.find((s) => s.id === id) ?? STROKES[1];
  return Math.max(1, Math.round(preset.css * state.dpr));
}

/** Font size in image pixels for a size preset. */
function textPx(id = state.stroke) {
  const preset = STROKES.find((s) => s.id === id) ?? STROKES[1];
  return Math.max(6, Math.round(preset.text * state.dpr));
}

function isText(o) {
  return /text/i.test(o.type ?? '');
}

/** Apply the current color to an object the way that object expects it. */
function applyColor(o, color = state.color) {
  if (o.psKind === 'blur') return false;
  if (isText(o)) {
    o.set('fill', color);
  } else {
    o.set('stroke', color);
    if (o.psKind === 'arrow') o.set('fill', color);
  }
  return true;
}

function applyStroke(o, id = state.stroke) {
  if (o.psKind === 'blur') return false;
  if (isText(o)) {
    // Size presets double as text sizes; keep the text's top-left in place.
    const tl = o.topLeft?.();
    o.set('fontSize', textPx(id));
    if (tl) o.set({ left: tl.x + (o.width * o.scaleX) / 2, top: tl.y + (o.height * o.scaleY) / 2 });
    o.setCoords();
    return true;
  }
  o.set('strokeWidth', strokePx(id));
  return true;
}

function setTextBg(id) {
  state.textBg = id;
  renderChips();
  saveSettings(state);
  restyleSelection((o) => {
    if (o.psKind !== 'text') return false;
    o.set('psBg', id);
    return true;
  });
}

function setBlurMode(id) {
  state.blurMode = id;
  renderChips();
  saveSettings(state);
  restyleSelection((o) => {
    if (o.psKind !== 'blur') return false;
    o.set('psMode', id);
    return true;
  });
}

function renderChipGroup(wrapId, items, current, onPick) {
  const wrap = $(wrapId);
  if (!wrap.childElementCount) {
    for (const item of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.setAttribute('role', 'radio');
      b.dataset.id = item.id;
      b.textContent = item.label.replace(/ background$/, '');
      b.title = item.label;
      b.addEventListener('click', () => onPick(item.id));
      wrap.append(b);
    }
  }
  for (const b of wrap.children) b.setAttribute('aria-checked', String(b.dataset.id === current));
}

function renderChips() {
  renderChipGroup('text-bgs', TEXT_BGS, state.textBg, setTextBg);
  renderChipGroup('blur-modes', BLUR_MODES, state.blurMode, setBlurMode);
}

/** Show the text/blur options when that tool is active or such an object is selected. */
function updateContextControls() {
  const kinds = new Set(canvas.getActiveObjects().map((o) => o.psKind));
  $('ctx-text').hidden = !(state.tool === 'text' || kinds.has('text'));
  $('ctx-blur').hidden = !(state.tool === 'blur' || kinds.has('blur'));
}

/** Restyle the current selection; one undo step for the whole change. */
function restyleSelection(fn) {
  const targets = canvas.getActiveObjects();
  let changed = false;
  for (const o of targets) changed = fn(o) || changed;
  if (changed) {
    canvas.requestRenderAll();
    history.record();
  }
}

function setColor(hex) {
  state.color = hex;
  renderSwatches();
  saveSettings(state);
  restyleSelection((o) => applyColor(o));
}

function setStroke(id) {
  state.stroke = id;
  renderStrokes();
  saveSettings(state);
  restyleSelection((o) => applyStroke(o));
}

function renderSwatches() {
  const wrap = $('colors');
  if (!wrap.childElementCount) {
    for (const c of COLORS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', c.label);
      b.title = c.label;
      b.dataset.color = c.hex;
      b.style.background = c.hex;
      b.addEventListener('click', () => setColor(c.hex));
      wrap.append(b);
    }
  }
  for (const b of wrap.children) {
    b.setAttribute('aria-checked', String(b.dataset.color === state.color));
  }
}

function renderStrokes() {
  const wrap = $('strokes');
  if (!wrap.childElementCount) {
    for (const s of STROKES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'stroke';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', `${s.label} line`);
      b.title = `${s.label} line · ${s.textLabel} text`;
      b.dataset.stroke = s.id;
      const bar = document.createElement('span');
      bar.style.height = `${Math.min(s.css, 6)}px`;
      b.append(bar);
      b.addEventListener('click', () => setStroke(s.id));
      wrap.append(b);
    }
  }
  for (const b of wrap.children) {
    b.setAttribute('aria-checked', String(b.dataset.stroke === state.stroke));
  }
}

// ---------- selection ----------

function deleteSelection() {
  const targets = canvas.getActiveObjects();
  if (!targets.length) return;
  canvas.discardActiveObject();
  canvas.remove(...targets);
  canvas.requestRenderAll();
}

// When something is selected, reflect its color/stroke in the toolbar.
function syncToolbarToSelection() {
  const o = canvas.getActiveObject();
  if (!o || o.type === 'activeselection' || o.type === 'activeSelection') return;
  const color = isText(o) ? o.fill : o.stroke;
  if (typeof color === 'string' && COLORS.some((c) => c.hex.toLowerCase() === color.toLowerCase())) {
    state.color = COLORS.find((c) => c.hex.toLowerCase() === color.toLowerCase()).hex;
    renderSwatches();
  }
  if (o.psKind !== 'blur') {
    const match = isText(o)
      ? STROKES.find((s) => textPx(s.id) === Math.round(o.fontSize))
      : STROKES.find((s) => strokePx(s.id) === o.strokeWidth);
    if (match) {
      state.stroke = match.id;
      renderStrokes();
    }
  }
  if (o.psKind === 'text' && TEXT_BGS.some((b) => b.id === o.psBg)) state.textBg = o.psBg;
  if (o.psKind === 'blur' && BLUR_MODES.some((m) => m.id === o.psMode)) state.blurMode = o.psMode;
  renderChips();
}
canvas.on('selection:created', () => { syncToolbarToSelection(); updateContextControls(); });
canvas.on('selection:updated', () => { syncToolbarToSelection(); updateContextControls(); });
canvas.on('selection:cleared', updateContextControls);

// ---------- undo / redo ----------

// Leaving a tool that has work in progress (e.g. an unapplied crop frame) first.
function leaveModalTool() {
  const active = canvas.getActiveObject();
  if (active?.isEditing) active.exitEditing(); // finish typing first (records it)
  if (state.tool === 'crop') setTool('select');
}

async function undo() {
  leaveModalTool();
  await history.undo();
}
async function redo() {
  leaveModalTool();
  await history.redo();
}

function updateUndoButtons() {
  $('undo').disabled = !history.canUndo;
  $('redo').disabled = !history.canRedo;
}

// ---------- zoom ----------

function setZoom(z, { auto = false } = {}) {
  if (!state.imgW) return;
  z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
  state.zoom = z;
  state.autoFit = auto;
  const scale = z / state.dpr; // CSS px per image px
  canvas.setDimensions({
    width: Math.max(1, Math.round(state.imgW * scale)),
    height: Math.max(1, Math.round(state.imgH * scale)),
  });
  canvas.setZoom(scale);
  canvas.requestRenderAll();
  $('zoom-label').textContent = `${Math.round(z * 100)}%`;
}

/** Largest zoom (max 100%) that fits the window; tall pages fit width only. */
function fitZoom() {
  const stage = $('stage');
  const availW = Math.max(100, stage.clientWidth - STAGE_PADDING * 2);
  const availH = Math.max(100, stage.clientHeight - STAGE_PADDING * 2);
  const zW = (availW * state.dpr) / state.imgW;
  const zH = (availH * state.dpr) / state.imgH;
  const isTall = state.imgH / state.imgW > 2.5;
  return Math.min(1, isTall ? zW : Math.min(zW, zH));
}

function zoomIn() {
  setZoom(ZOOM_STEPS.find((s) => s > state.zoom + 0.001) ?? ZOOM_MAX);
}
function zoomOut() {
  setZoom([...ZOOM_STEPS].reverse().find((s) => s < state.zoom - 0.001) ?? ZOOM_MIN);
}
function zoomFit() {
  setZoom(fitZoom(), { auto: true });
}

/**
 * Show a window into the original capture (LAB-587). `crop` is in original-image px.
 * Annotations are not moved here; the crop tool shifts them before calling this.
 */
function setCrop(crop, { refit = false } = {}) {
  const img = canvas.backgroundImage;
  if (!img || !crop) return;
  img.set({
    cropX: crop.x,
    cropY: crop.y,
    width: crop.w,
    height: crop.h,
    left: crop.w / 2,
    top: crop.h / 2,
  });
  img.dirty = true;
  state.crop = { ...crop };
  state.imgW = crop.w;
  state.imgH = crop.h;
  if (refit || state.autoFit) zoomFit();
  else setZoom(state.zoom);
}

window.addEventListener('resize', () => {
  if (state.autoFit) zoomFit();
});

// ⌘/Ctrl + scroll wheel (and trackpad pinch, which Chrome reports the same way)
$('stage').addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setZoom(state.zoom * Math.exp(-e.deltaY * 0.0025));
  },
  { passive: false },
);

// ---------- keyboard ----------

// ---------- keyboard shortcuts sheet ----------

function helpOpen() { return !$('help-sheet').hidden; }
function toggleHelp(show = !helpOpen()) {
  $('help-sheet').hidden = !show;
  if (show) $('help-close').focus();
  else $('help').focus();
}
renderShortcuts($('help-list'));
chrome.commands.getAll().then((cmds) => {
  const k = Object.fromEntries(cmds.map((c) => [c.name, c.shortcut || 'not set']));
  $('help-capture').textContent = `Capture: full page ${k['capture-fullpage']} · visible ${k['capture-visible']} · area ${k['capture-area']}. Change them in Options.`;
}).catch(() => {});
$('help-sheet').addEventListener('click', (e) => { if (e.target === $('help-sheet')) toggleHelp(false); });

document.addEventListener('keydown', (e) => {
  if (helpOpen()) {
    if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); toggleHelp(false); }
    return; // the sheet is modal: no tool keys while it's open
  }
  const active = canvas.getActiveObject();
  if (active?.isEditing) return; // typing in a text annotation
  if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return;

  // Let the active tool handle its own keys first (e.g. Enter applies a crop).
  if (tools[state.tool]?.onKeyDown?.(e)) return;

  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();

  if (mod) {
    if (key === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (key === 'y') { e.preventDefault(); redo(); return; }
    if (key === '=' || key === '+') { e.preventDefault(); zoomIn(); return; }
    if (key === '-' || key === '_') { e.preventDefault(); zoomOut(); return; }
    if (key === '0') { e.preventDefault(); setZoom(1); return; }
    if (key === '9') { e.preventDefault(); zoomFit(); return; }
    if (key === 's') { e.preventDefault(); save(); return; }
    if (key === 'c' && !e.shiftKey && !e.altKey) { e.preventDefault(); copy(); return; }
    if (key === 'a') {
      e.preventDefault();
      const objs = canvas.getObjects().filter((o) => o.selectable !== false);
      if (objs.length) {
        canvas.discardActiveObject();
        canvas.setActiveObject(new fabric.ActiveSelection(objs, { canvas }));
        canvas.requestRenderAll();
      }
      return;
    }
    return;
  }

  if (e.altKey) return;

  if (key === 'backspace' || key === 'delete') {
    e.preventDefault();
    deleteSelection();
    return;
  }
  if (e.key === '?') {
    e.preventDefault();
    toggleHelp(true);
    return;
  }
  if (key === 'escape') {
    canvas.discardActiveObject();
    canvas.requestRenderAll();
    if (state.tool !== 'select') setTool('select');
    return;
  }
  const tool = Object.entries(tools).find(([, t]) => t.key === key);
  if (tool) setTool(tool[0]);
});

// ---------- UI helpers ----------

function showMessage(text) {
  const m = $('message');
  m.textContent = text;
  m.hidden = false;
}

let toastTimer;
/** Small status line at the bottom of the window. */
function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
}

let confirmTimer;
/** Big centered confirmation for Copy and Save, so it can't be missed. */
function confirmDone(title, detail = '') {
  $('toast').hidden = true;
  const c = $('confirm');
  $('confirm-title').textContent = title;
  $('confirm-detail').textContent = detail;
  $('confirm-detail').hidden = !detail;
  c.hidden = false;
  c.classList.remove('show');
  void c.offsetWidth; // restart the animation on repeat copies
  c.classList.add('show');
  clearTimeout(confirmTimer);
  confirmTimer = setTimeout(() => { c.hidden = true; c.classList.remove('show'); }, 1600);
}

function showSource(capture) {
  let host = 'Capture';
  try {
    if (capture.url) host = new URL(capture.url).hostname || capture.url;
  } catch { /* keep default */ }
  $('source-host').textContent = host;
  $('source-title').textContent = capture.title || '';
  $('source').title = capture.url || '';
  document.title = `${host} · Pixel Stash`;
}

/** Image px per CSS px of the captured page, snapped to common ratios. */
function detectDpr(imgWidth, viewportWidth) {
  const raw = viewportWidth ? imgWidth / viewportWidth : window.devicePixelRatio || 1;
  if (!Number.isFinite(raw) || raw < 0.5 || raw > 4) return window.devicePixelRatio || 1;
  return Math.round(raw * 4) / 4; // 1, 1.25, 1.5, 2, ...
}

// ---------- save (LAB-592) ----------

let saving = false;
async function save() {
  if (saving || !state.imgW) return;
  leaveModalTool(); // an unapplied crop frame is discarded, not saved
  saving = true;
  $('save').disabled = true;
  try {
    const path = await saveImage(ctx);
    if (path === null) {
      toast('Save canceled');
      return;
    }
    history.markSaved();
    const shown = path.split(/[\\/]/).slice(-2).join('/');
    confirmDone('Saved', shown);
  } catch (err) {
    console.error(err);
    toast(`Couldn't save: ${err?.message || err}`);
  } finally {
    saving = false;
    $('save').disabled = false;
  }
}

// ---------- copy to clipboard (LAB-594) ----------

let copying = false;
async function copy() {
  if (copying || !state.imgW) return;
  leaveModalTool(); // same as Save: an unapplied crop frame is discarded
  copying = true;
  $('copy').disabled = true;
  try {
    await copyImage(ctx);
    // The image now lives in the clipboard, so closing the tab is safe.
    history.markSaved();
    confirmDone('Copied to clipboard', 'Paste it into Slack, email or a doc');
  } catch (err) {
    console.error(err);
    toast(`Couldn't copy: ${err?.message || err}`);
  } finally {
    copying = false;
    $('copy').disabled = false;
  }
}

// ---------- wiring ----------

function wireToolbar() {
  for (const btn of document.querySelectorAll('[data-tool]')) {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  }
  $('undo').addEventListener('click', undo);
  $('redo').addEventListener('click', redo);
  $('zoom-in').addEventListener('click', zoomIn);
  $('zoom-out').addEventListener('click', zoomOut);
  $('zoom-fit').addEventListener('click', zoomFit);
  $('zoom-label').addEventListener('click', () => setZoom(1));
  $('copy').addEventListener('click', copy);
  $('help').addEventListener('click', () => toggleHelp());
  $('help-close').addEventListener('click', () => toggleHelp(false));
  $('save').addEventListener('click', save);
}

// Warn before closing a tab with annotations that haven't been saved.
window.addEventListener('beforeunload', (e) => {
  if (history.dirty) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// ---------- startup ----------

async function init() {
  Object.assign(state, await loadSettings());
  renderSwatches();
  renderStrokes();
  renderChips();
  renderToolButtons();
  wireToolbar();

  const id = new URLSearchParams(location.search).get('id');
  if (!id) {
    showMessage('Nothing to edit yet. Click the Pixel Stash toolbar button to take a screenshot.');
    return;
  }

  let capture;
  try {
    capture = await getCapture(id);
  } catch (err) {
    showMessage(`Couldn't open this capture: ${err?.message || err}`);
    return;
  }
  if (!capture) {
    showMessage('This capture is no longer available. Captures are kept on this computer for 24 hours.');
    return;
  }
  state.capture = capture;
  showSource(capture);

  const url = URL.createObjectURL(capture.blob);
  const img = await fabric.FabricImage.fromURL(url);
  state.imgW = img.width;
  state.imgH = img.height;
  state.dpr = detectDpr(img.width, capture.viewportWidth);

  // Fabric 7 positions objects by their center by default.
  img.set({ left: img.width / 2, top: img.height / 2, selectable: false, evented: false });
  canvas.backgroundImage = img;
  state.crop = { x: 0, y: 0, w: img.width, h: img.height };

  // Crop is part of undo/redo history.
  history.getExtraState = () => state.crop;
  history.setExtraState = (crop) => setCrop(crop ?? { x: 0, y: 0, w: img.width, h: img.height });

  $('message').hidden = true;
  $('canvas-wrap').hidden = false;
  zoomFit();
  history.reset();
  setTool('select');
  $('copy').disabled = false;
  $('save').disabled = false;
  if (capture.truncated) {
    // LAB-585: Chrome canvases top out around 32,000 px tall.
    toast(`Very long page: captured the first ${Math.round(img.height / state.dpr).toLocaleString()} px`);
  }
}

// Shared editor context for tool modules (LAB-587 to LAB-592) and debugging.
const ctx = {
  fabric,
  canvas,
  state,
  history,
  registerTool,
  save,
  copy,
  setTool,
  setZoom,
  zoomFit,
  setCrop,
  strokePx,
  textPx,
  applyColor,
  applyStroke,
  deleteSelection,
  toast,
};
window.pixelStash = ctx;

registerTool('box', createBoxTool(ctx));
registerTool('arrow', createArrowTool(ctx));
registerTool('crop', createCropTool(ctx));
registerTool('text', createTextTool(ctx));
registerTool('blur', createBlurTool(ctx));

init().catch((err) => {
  console.error(err);
  showMessage(`Something went wrong loading the editor: ${err?.message || err}`);
});
