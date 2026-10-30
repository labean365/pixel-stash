// One list of editor shortcuts, rendered in the editor's "?" sheet, the
// Options dialog and the popup, so they can't drift apart.
// "Mod" means Cmd on a Mac and Ctrl everywhere else.

export const IS_MAC = /Mac|iPhone|iPad/.test(navigator.userAgentData?.platform || navigator.platform || '');

/** Turn "Mod+Shift+Z" into "⇧⌘Z" on a Mac or "Ctrl+Shift+Z" elsewhere. */
export function formatKeys(combo) {
  if (!IS_MAC) return combo.replace(/Mod/g, 'Ctrl');
  const parts = combo.split('+');
  const mods = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Mod: '⌘' };
  const order = ['Ctrl', 'Alt', 'Shift', 'Mod'];
  const keys = parts.filter((p) => !(p in mods));
  const prefix = order.filter((m) => parts.includes(m)).map((m) => mods[m]).join('');
  return prefix + keys.join('+');
}

/** Groups of [keys, description]. Each "keys" entry may list alternatives with " / ". */
export const EDITOR_SHORTCUTS = [
  {
    title: 'Tools',
    tools: true, // rendered as a compact grid
    items: [
      ['V', 'Select'],
      ['C', 'Crop'],
      ['R', 'Box'],
      ['A', 'Arrow'],
      ['T', 'Text'],
      ['B', 'Blur / redact'],
    ],
  },
  {
    title: 'Finish',
    items: [
      ['Mod+C', 'Copy image'],
      ['Mod+S', 'Save PNG'],
    ],
  },
  {
    title: 'Edit',
    items: [
      ['Mod+Z', 'Undo'],
      ['Mod+Shift+Z', 'Redo'],
      ['Delete', 'Delete selection'],
      ['Mod+A', 'Select all'],
      ['Esc', 'Deselect, back to Select'],
    ],
  },
  {
    title: 'While drawing',
    items: [
      ['Shift', 'Square box · 45° arrow'],
      ['Enter / Esc', 'Apply / cancel crop'],
      ['Double-click', 'Edit text'],
    ],
  },
  {
    title: 'View',
    items: [
      ['Mod++ / Mod+−', 'Zoom in / out'],
      ['Mod+0', 'Actual size'],
      ['Mod+9', 'Fit to window'],
      ['?', 'Show shortcuts'],
    ],
  },
];

function keysHtml(keys) {
  const frag = document.createDocumentFragment();
  keys.split(' / ').forEach((alt, i) => {
    if (i) frag.append(' ');
    const k = document.createElement('kbd');
    k.textContent = /^(Mod|Shift|Ctrl|Alt)\+/.test(alt) ? formatKeys(alt) : alt;
    frag.append(k);
  });
  return frag;
}

/** Render the list into `container` (class "shortcut-list"). Styling is up to each page. */
export function renderShortcuts(container, groups = EDITOR_SHORTCUTS) {
  container.replaceChildren();
  container.classList.add('shortcut-list');
  for (const g of groups) {
    const sec = document.createElement('div');
    sec.className = g.tools ? 'sc-group sc-tools' : 'sc-group';
    const h = document.createElement('div');
    h.className = 'sc-title';
    h.textContent = g.title;
    const dl = document.createElement('dl');
    for (const [keys, label] of g.items) {
      const row = document.createElement('div');
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.append(keysHtml(keys));
      row.append(dt, dd);
      dl.append(row);
    }
    sec.append(h, dl);
    container.append(sec);
  }
}
