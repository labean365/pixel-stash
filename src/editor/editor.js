// Editor shell placeholder (LAB-586 builds the real editor).
// For now this just proves vendored Fabric.js loads under the extension CSP.

const { Canvas, version } = window.fabric ?? {};

if (!Canvas) {
  document.getElementById('empty').textContent = 'Fabric.js failed to load.';
  throw new Error('Fabric.js missing');
}

const canvas = new Canvas('canvas', { width: 1, height: 1, selection: true });

window.pixelStash = { canvas, fabricVersion: version };
