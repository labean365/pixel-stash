// Editor preferences (last color, stroke/size, text background, blur mode),
// kept in chrome.storage.local. This is local to this Chrome profile; extension
// storage never leaves the machine unless chrome.storage.sync is used, which
// Pixel Stash deliberately doesn't.

export const COLORS = [
  { hex: '#E5383B', label: 'Red' },
  { hex: '#FFC21A', label: 'Yellow' },
  { hex: '#22B455', label: 'Green' },
  { hex: '#2F80ED', label: 'Blue' },
  { hex: '#111111', label: 'Black' },
  { hex: '#FFFFFF', label: 'White' },
];

// The three size presets. Values are in CSS pixels as the page looked; the
// editor multiplies by the capture's pixel ratio so they look the same on
// Retina and non-Retina captures.
//   css  = line width for boxes and arrows
//   text = font size for text annotations (LAB-590)
export const STROKES = [
  { id: 'thin', css: 2, text: 16, label: 'Thin', textLabel: 'Small' },
  { id: 'medium', css: 4, text: 24, label: 'Medium', textLabel: 'Medium' },
  { id: 'thick', css: 8, text: 36, label: 'Thick', textLabel: 'Large' },
];

// Text background "pill" for legibility on busy screenshots (LAB-590).
export const TEXT_BGS = [
  { id: 'none', label: 'No background' },
  { id: 'light', label: 'White background' },
  { id: 'dark', label: 'Dark background' },
];

// Redaction style (LAB-591).
export const BLUR_MODES = [
  { id: 'pixelate', label: 'Pixelate' },
  { id: 'solid', label: 'Solid black' },
];

export const DEFAULTS = Object.freeze({
  color: COLORS[0].hex,
  stroke: 'medium',
  textBg: 'none',
  blurMode: 'pixelate',
});

const KEY = 'editor';

const pick = (list, value, fallback, key = 'id') =>
  list.some((x) => x[key] === value) ? value : fallback;

export async function loadSettings() {
  try {
    const { [KEY]: saved } = await chrome.storage.local.get(KEY);
    return {
      color: pick(COLORS, saved?.color, DEFAULTS.color, 'hex'),
      stroke: pick(STROKES, saved?.stroke, DEFAULTS.stroke),
      textBg: pick(TEXT_BGS, saved?.textBg, DEFAULTS.textBg),
      blurMode: pick(BLUR_MODES, saved?.blurMode, DEFAULTS.blurMode),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings({ color, stroke, textBg, blurMode }) {
  return chrome.storage.local.set({ [KEY]: { color, stroke, textBg, blurMode } }).catch(() => {});
}
