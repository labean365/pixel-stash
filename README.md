# Pixel Stash

Private screenshot capture and markup for Chrome. Capture the visible part, a selected area or the full page, then crop, box, arrow, label and redact it. Copy it or save a PNG. Nothing leaves your computer.

Built as a private alternative to popular screenshot extensions that aren't privacy-focused. It's distributed as a release zip that you load unpacked, so there are no automatic updates.

- **Version:** 0.3.1 (see [Changelog](#changelog))
- **License:** [MIT](LICENSE). Fabric.js is also MIT (see [Vendored dependencies](#vendored-dependencies))
- **Project page:** [321enterprise.com/work/pixel-stash](https://321enterprise.com/work/pixel-stash/) · **Feedback:** [#feedback](https://321enterprise.com/work/pixel-stash/#feedback)

## Principles

- **Local only.** No servers, accounts, analytics or network calls. Captures go straight to disk.
- **Minimal permissions.** `activeTab`, `scripting`, `downloads`, `storage`, `contextMenus`. No "read and change all your data on all websites."
- **No surprise updates.** Loaded unpacked, so nobody else can push an update. You decide when to install a new version.
- **Strict CSP** on extension pages: scripts from the extension only, and `connect-src` limited to `'self'`, `data:` and `blob:`, so even a bug can't phone home.

## Install

**From a release zip:** unzip `pixel-stash-<version>.zip`, move the `pixel-stash` folder somewhere permanent, then follow `INSTALL.txt` inside it. Chrome runs the extension from that folder, so moving or deleting it turns the extension off and resets its settings.

**From this repo (development):**

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and pick this folder (the one containing `manifest.json`).
3. Pin Pixel Stash from the puzzle-piece menu.

After editing files, click the reload icon on the Pixel Stash card. The size Chrome shows (several MB) includes `.git` and `docs/`; the release zip is much smaller.

## Capture shortcuts and menu

| Keys (Mac / Windows) | Capture |
|---|---|
| ⇧⌘1 / Ctrl+Shift+1 | Full page |
| ⇧⌘2 / Ctrl+Shift+2 | Visible part |
| ⇧⌘6 / Ctrl+Shift+6 | Selected area |

These are suggested defaults. If another extension already uses a combination, Chrome leaves it unassigned. Change or set them at `chrome://extensions/shortcuts`.

The same three captures are in the right-click menu under **Pixel Stash**. If a shortcut or menu capture fails (for example on a `chrome://` page), the toolbar icon shows a red **!** and hovering it gives the reason.

## Editor shortcuts

On Windows and Linux, use Ctrl wherever ⌘ appears. Press **?** in the editor (or click the **?** button) for this list. It's also in Options and under **Editor shortcuts** in the popup, all rendered from `src/shared/shortcuts.js`.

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
| ⌘C | Copy image to clipboard (paste into Slack, email, a doc) |
| ? | Show keyboard shortcuts |
| Shift while drawing a box | Square |
| Shift while drawing/dragging an arrow end | Snap to 45° |
| Enter / double-click (Crop) | Apply crop |
| Esc (Crop) | Cancel crop |
| Click (Text) / double-click any text | New text / edit text |
| Esc or click outside (while typing) | Finish text |

## Options

Gear icon in the popup, or **Details → Extension options** in `chrome://extensions`. Changes save as you make them.

- **Save folder** (default `PixelStash`) inside Chrome's download location, and whether to show Chrome's Save dialog each time. The `chrome.downloads` API only accepts paths relative to that location, so the base can't be changed from the extension; Options links to `chrome://settings/downloads` for that. Chrome can't report the location either, so after your first save Options shows the real folder, worked out from where that file landed (stored locally)
- **Capture shortcuts:** shows the current keys, flags any Chrome left unassigned, and **Change…** opens `chrome://extensions/shortcuts`
- **Editor shortcuts:** the full list (collapsible)
- Version number and **Send feedback** link (`/work/pixel-stash/?v=<version>&src=extension#feedback`; INSTALL.txt uses `src=install`)

## Redaction

Blur regions are **destructive in the saved PNG**: Pixelate averages each 10 px block (page pixels), and Solid paints black. A soft Gaussian blur is deliberately not offered because blurred text can sometimes be reconstructed. Regions stay movable until you save; the original capture in the extension's local storage is never modified and is purged after 24 h.

## How a capture flows

1. The popup, a keyboard shortcut or the right-click menu asks the service worker to capture.
2. The service worker calls `chrome.tabs.captureVisibleTab`, stores the PNG in the extension's own IndexedDB, and opens the editor tab next to the page.
   - **Selected Area** first injects an overlay (`src/content/area-select.js`) to drag a rectangle; the overlay removes itself, then the visible tab is captured and cropped.
   - **Full Page** scrolls the page one screen at a time, captures each screen (max 2 per second, Chrome's limit), and stitches them. Scrollbars and, after the first screen, fixed/sticky elements (headers, chat bubbles) are hidden so they don't repeat. Your scroll position is restored afterwards. Pages taller than ~32,000 px are cut off (Chrome's canvas limit) and the editor says so.
3. The editor loads the capture by id. Captures older than 24 hours are purged automatically.
4. **Save** flattens the annotations onto the screenshot at full resolution and hands the PNG to `chrome.downloads`: `Downloads/PixelStash/2026-10-24_14-32_example.com.png` by default: the local date and time of the capture, then the domain of the captured page (`www.` dropped; `capture` if there isn't one). If the name is taken, Chrome adds ` (1)`. Folder and the Save-as dialog are set in **Options** (gear icon in the popup).

No step uses the network.

## Check the privacy claim yourself

1. In `chrome://extensions`, open Pixel Stash's **Details**. **Permissions** should list only "Manage your downloads", and **Site access** should say "This extension has no additional site access". (`activeTab`, `scripting`, `storage` and `contextMenus` don't trigger a warning, so Chrome doesn't list them.)
2. Click **service worker** under "Inspect views" to open its DevTools, then open the **Network** tab.
3. Do a capture, then open DevTools in the editor tab too (⌥⌘I) and watch its Network tab while you annotate, copy and save.
4. Only `chrome-extension://`, `data:` and `blob:` entries should appear. Nothing goes to `http(s)://`.

The one outbound link is **Send feedback** in Options. It opens a normal browser tab only when you click it.

## Known limitations

- **Pages Chrome protects** (`chrome://` pages, the Chrome Web Store, other extensions' pages) can't be captured. The popup, or the red **!** on the toolbar icon, says so.
- **Full page on web apps that scroll an inner panel** (Gmail, some admin dashboards): Pixel Stash finds the biggest scrolling panel on screen and stitches that instead, so you get the panel's whole content (for example the full email thread) inside the page around it: the app's header stays on top and the sidebar is extended down the side. Crop it in the editor if you only want the panel. Panels inside iframes aren't handled yet.
- **Very tall pages** are cut off at about 32,000 px (Chrome's canvas limit); the editor tells you.
- **Infinite-scroll pages** are captured to the height measured when the capture started.
- Tested on Chrome for macOS. Windows and Linux should work but haven't been checked.

## Layout

```
manifest.json
LICENSE                    MIT license (also ships in the release zip)
INSTALL.txt                install guide that ships in the release zip ({{VERSION}} filled in)
scripts/package.sh         builds dist/pixel-stash-<version>.zip (see Releasing)
icons/                     16/32/48/128 px toolbar + store icons
src/background/            service worker (routes capture requests from popup, shortcuts, right-click menu)
src/popup/                 toolbar popup (Visible Part, Selected Area, Full Page)
src/content/area-select.js drag-to-select overlay, injected only when you pick Selected Area
src/shared/capture-store.js  local IndexedDB store for captures (purged after 24 h)
src/shared/save-settings.js  save folder + Save-as preference (shared with options page)
src/shared/links.js        feedback + shortcuts URLs (opened only when clicked)
src/shared/shortcuts.js    editor shortcut list, shown in the editor (?), Options and popup
src/editor/                annotation editor page (Fabric.js canvas, undo/redo, zoom, presets)
src/editor/tools/          one module per tool: crop, box, arrow, text, blur
src/editor/save.js         full-resolution PNG export + download
src/options/               options page (save folder, Save-as dialog, shortcuts, feedback link; saves as you change)
vendor/fabric.min.js       Fabric.js 7.4.0 UMD build, pinned (see below)
docs/PRIVACY.md            privacy policy (source for the page on 321enterprise.com)
docs/store/                Chrome Web Store listing text and images
docs/icon-512.png          icon source
```

## Vendored dependencies

| Library | Version | File | SHA-256 | License |
|---|---|---|---|---|
| Fabric.js | 7.4.0 (published 2026-05-18) | `vendor/fabric.min.js` (from `dist/index.min.js`) | `d4e908b3b3654db92c08ff0f31aa6a72ba1ddeeeb43a93bc41c833e51fe37f58` | MIT, `vendor/fabric.LICENSE` |

Fabric was chosen over vanilla canvas and Konva in LAB-582. Upgrading is a deliberate change: replace the file, update this table, and re-test.

## Releasing

1. Bump `version` in `manifest.json`, add a Changelog entry below, and commit.
2. Run `scripts/package.sh`. It refuses uncommitted changes, checks the Fabric.js hash against the table above, and writes `dist/pixel-stash-<version>.zip` (a single `pixel-stash/` folder with only `manifest.json`, `icons/`, `src/`, `vendor/`, `INSTALL.txt` and `LICENSE`). It prints the file count, size, SHA-256 and commit.
3. Test the zip in a fresh Chrome profile: unzip, Load unpacked, capture, copy, save, open Options.
4. Tag the commit (`git tag v<version>`) and share the zip.

`dist/` is git-ignored. Rebuild from the tag if you need an old zip.

## Changelog

### 0.3.1 (2026-11-30)

- **Full page no longer gets stuck at 97–99%:** when a page or panel gets shorter during capture (content collapsing after load), the capture now stops at the real bottom and trims the image to fit, instead of retrying forever. Applies to normal pages and to inner panels like Gmail. Also added a safety limit on the number of screens per capture (LAB-720)

### 0.3.0 (2026-11-02)

- **Full page on Gmail and other web apps that scroll an inner panel:** Pixel Stash finds the scrolling panel and stitches all of it, keeping the page around it (header on top, sidebar down the side). Sticky headers appear once at the top, and sticky footers like Gmail's Reply bar appear once at the end (LAB-647)

### 0.2.0 (2026-10-29), first shared release

- **Copy to clipboard:** Copy button and ⌘C in the editor (LAB-594)
- **Right-click menu and capture shortcuts:** ⇧⌘1 / ⇧⌘2 / ⇧⌘6, remappable in Chrome (LAB-595)
- Big centered confirmation for Copy and Save; clearer extension description (LAB-643)
- **Options:** saves as you change, capture shortcuts section, version and feedback link; fixed the dialog pulsing between two sizes (LAB-643)
- Popup shows the current shortcut next to each capture mode (LAB-643)
- All editor shortcuts shown in the editor (? key or button), Options and a collapsible popup section (LAB-645)
- Editor toolbar fits windows down to 720 px wide (LAB-594)
- `INSTALL.txt` and `scripts/package.sh` for release zips (LAB-642)

### 0.1.0 (2026-10-24), MVP

- Capture the visible part, a selected area or the full page (LAB-583, LAB-584, LAB-585)
- Editor: crop, box, arrow, text, blur/redact, undo/redo, zoom, color and stroke presets (LAB-586 to LAB-591; Fabric.js chosen in LAB-582)
- Save PNG to `Downloads/PixelStash` with date and domain file names, plus an Options page (LAB-592)
