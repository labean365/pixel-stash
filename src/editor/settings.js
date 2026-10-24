// Editor preferences (last color + stroke), kept in chrome.storage.local.
// This is local to this Chrome profile; extension storage never leaves the machine
// unless chrome.storage.sync is used, which Pixel Stash deliberately doesn't.

export const COLORS = [
  { hex: '#E5383B', label: 'Red' },
  { hex: '#FFC21A', label: 'Yellow' },
  { hex: '#22B455', label: 'Green' },
  { hex: '#2F80ED', label: 'Blue' },
  { hex: '#111111', label: 'Black' },
  { hex: '#FFFFFF', label: 'White' },
];

// Widths are in CSS pixels as the page looked; the editor multiplies by the
// capture's pixel ratio so lines look the same on Retina and non-Retina captures.
export const STROKES = [
  { id: 'thin', css: 2, label: 'Thin' },
  { id: 'medium', css: 4, label: 'Medium' },
  { id: 'thick', css: 8, label: 'Thick' },
];

export const DEFAULTS = Object.freeze({ color: COLORS[0].hex, stroke: 'medium' });

const KEY = 'editor';

export async function loadSettings() {
  try {
    const { [KEY]: saved } = await chrome.storage.local.get(KEY);
    const color = COLORS.some((c) => c.hex === saved?.color) ? saved.color : DEFAULTS.color;
    const stroke = STROKES.some((s) => s.id === saved?.stroke) ? saved.stroke : DEFAULTS.stroke;
    return { color, stroke };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings({ color, stroke }) {
  return chrome.storage.local.set({ [KEY]: { color, stroke } }).catch(() => {});
}
