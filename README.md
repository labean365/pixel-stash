# Pixel Stash

Private screenshot capture and markup for Chrome. Replaces FireShot and Awesome Screenshot for internal use.

**Linear project:** [Pixel Stash (Chrome Extension)](https://linear.app/321enterprise/project/pixel-stash-chrome-extension-06b57ce0281b)

## Principles

- **Local only.** No servers, accounts, analytics or network calls. Captures go straight to disk.
- **Minimal permissions.** `activeTab`, `scripting`, `downloads`, `storage`, `contextMenus`. No "read and change all your data on all websites."
- **Self-updated only.** Loaded unpacked, so nobody else can push an update.
- **Strict CSP** on extension pages: scripts from the extension only, and `connect-src` limited to `'self'`, `data:` and `blob:`, so even a bug can't phone home.

## Install (load unpacked)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick this folder (the one containing `manifest.json`).
4. Pin Pixel Stash from the puzzle-piece menu.

After editing files, click the reload icon on the Pixel Stash card in `chrome://extensions`.

## Capture shortcuts and menu

| Keys (Mac / Windows) | Capture |
|---|---|
| ⇧⌘1 / Ctrl+Shift+1 | Full page |
| ⇧⌘2 / Ctrl+Shift+2 | Visible part |
| ⇧⌘6 / Ctrl+Shift+6 | Selected area |

These are suggested defaults. If another extension already uses a combination, Chrome leaves it unassigned. Change or set them at `chrome://extensions/shortcuts`.

The same three captures are in the right-click menu under **Pixel Stash**. If a shortcut or menu capture fails (for example on a `chrome://` page), the toolbar icon shows a red **!** and hovering it gives the reason.

## Editor shortcuts

| Keys | Action |
|---|---|
| V · C · R · A · T · B | Select · Crop · Box · Arrow · Text · Blur |
| ⌘Z / ⇧⌘Z (or ⌘Y) | Undo / redo |
| Delete or Backspace | Delete selection |
| ⌘A | Select all annotations |
| Esc | Deselect, back to Select tool |
| ⌘+ / ⌘− / ⌘0 / ⌘9 | Zoom in / out / actual size / fit |
| ⌘ + scroll, or pinch | Zoom |
| ⌘S | Save PNG |
| ⌘C | Copy image to clipboard (paste into Slack, email, Linear) |
| Shift while drawing a box | Square |
| Shift while drawing/dragging an arrow end | Snap to 45° |
| Enter / double-click (Crop) | Apply crop |
| Esc (Crop) | Cancel crop |
| Click (Text) / double-click any text | New text / edit text |
| Esc or click outside (while typing) | Finish text |

## Redaction

Blur regions are **destructive in the saved PNG**: Pixelate averages each 10 px block (page pixels), and Solid paints black. A soft Gaussian blur is deliberately not offered because blurred text can sometimes be reconstructed. Regions stay movable until you save; the original capture in the extension's local storage is never modified and is purged after 24 h.

## How a capture flows

1. The popup, a keyboard shortcut or the right-click menu asks the service worker to capture.
2. The service worker calls `chrome.tabs.captureVisibleTab`, stores the PNG in the extension's own IndexedDB, and opens the editor tab next to the page.
   - **Selected Area** first injects an overlay (`src/content/area-select.js`) to drag a rectangle; the overlay removes itself, then the visible tab is captured and cropped.
   - **Full Page** scrolls the page one screen at a time, captures each screen (max 2 per second, Chrome's limit), and stitches them. Scrollbars and, after the first screen, fixed/sticky elements (headers, chat bubbles) are hidden so they don't repeat. Your scroll position is restored afterwards. Pages taller than ~32,000 px are cut off (Chrome's canvas limit) and the editor says so.
3. The editor loads the capture by id. Captures older than 24 hours are purged automatically.
4. **Save** flattens the annotations onto the screenshot at full resolution and hands the PNG to `chrome.downloads`: `Downloads/PixelStash/2026-10-24_14-32_labean.org.png` by default. Folder and the Save-as dialog are set in **Options** (gear icon in the popup).

No step uses the network.

## Layout

```
manifest.json
icons/                     16/32/48/128 px toolbar + store icons
src/background/            service worker (routes capture requests from popup, shortcuts, right-click menu)
src/popup/                 toolbar popup (Visible Part, Selected Area, Full Page)
src/content/area-select.js drag-to-select overlay, injected only when you pick Selected Area
src/shared/capture-store.js  local IndexedDB store for captures (purged after 24 h)
src/shared/save-settings.js  save folder + Save-as preference (shared with options page)
src/shared/links.js        feedback + shortcuts URLs (opened only when clicked)
src/editor/                annotation editor page (Fabric.js canvas, undo/redo, zoom, presets)
src/editor/tools/          one module per tool: crop, box, arrow, text, blur
src/editor/save.js         full-resolution PNG export + download
src/options/               options page (save folder, Save-as dialog, shortcuts, feedback link; saves as you change)
vendor/fabric.min.js       Fabric.js 7.4.0 UMD build, pinned (see below)
docs/reference/            screenshots of FireShot / Awesome Screenshot for feature reference
docs/icon-512.png          icon source
```

## Vendored dependencies

| Library | Version | File | SHA-256 | License |
|---|---|---|---|---|
| Fabric.js | 7.4.0 (published 2026-05-18) | `vendor/fabric.min.js` (from `dist/index.min.js`) | `d4e908b3b3654db92c08ff0f31aa6a72ba1ddeeeb43a93bc41c833e51fe37f58` | MIT, `vendor/fabric.LICENSE` |

Fabric was chosen over vanilla canvas and Konva in LAB-582. Upgrading is a deliberate change: replace the file, update this table, and re-test.

## Status

| Ticket | Item | State |
|---|---|---|
| LAB-581 | Scaffold | done |
| LAB-582 | Editor approach (Fabric.js) | decided |
| LAB-583 | Capture visible part | done |
| LAB-584 | Capture selected area | done |
| LAB-585 | Capture full page | done |
| LAB-586 | Editor shell | done |
| LAB-587 | Crop | done |
| LAB-588 | Box | done |
| LAB-589 | Arrow | done |
| LAB-590 | Text | done |
| LAB-591 | Blur / redact | done |
| LAB-592 | Save PNG + options | done |
| LAB-594 | Copy to clipboard | done |
| LAB-595 | Right-click menu + capture shortcuts | done |
