// The bw-reme-11 offline harness (../bw-reme-11/render.js: the real deriveDispatch/buildDispatchView, a stub
// acquireVsCodeApi, the built dispatch bundle), opened straight on Dispatch -> Graph: the page now defaults to the Now
// tab (bw-vkgh.2), so the stub hands back the Graph centre as saved state and the host's restoreView for the Dispatch tab.
// Usage: node render.js <worktree> <out.html> [distDir]. The page also writes, into <pre id="probe">, the on-screen size
// of a card title (computed font-size x the canvas transform's scale) and the canvas's left offset in its box, so
// `msedge --headless --dump-dom` can read them back (bw-pdhb AC2/AC5).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const [worktree, outFile, distArg] = process.argv.slice(2);
execFileSync(process.execPath, [path.join(__dirname, '../bw-reme-11/render.js'), worktree, outFile, ...(distArg ? [distArg] : [])], { stdio: 'inherit' });
const html = fs
  .readFileSync(outFile, 'utf8')
  .replace("getState() { return undefined; }", "getState() { return { centre: 'graph' }; }")
  .replace("window.postMessage({ type: 'model',", "window.postMessage({ type: 'restoreView', tab: 'dispatch', epicFilter: 'all' }, '*'), window.postMessage({ type: 'model',");
if (!html.includes("centre: 'graph'") || !html.includes("type: 'restoreView'")) {
  throw new Error('the bw-reme-11 harness changed shape; the Graph stubs were not applied');
}
const probe = `<pre id="probe"></pre><script>
  setTimeout(() => {
    const surface = document.querySelector('.canvas-surface');
    const title = surface && [...surface.querySelectorAll('*')].filter((e) => e.textContent.trim().endsWith('Demo bead bw-a7')).pop();
    if (!surface || !title) { document.getElementById('probe').textContent = 'probe: no graph'; return; }
    const scale = surface.getBoundingClientRect().width / surface.offsetWidth;
    const box = surface.parentElement.getBoundingClientRect();
    const fit = {
      viewport: innerWidth, scale, titleCssPx: parseFloat(getComputedStyle(title).fontSize),
      titleOnScreenPx: parseFloat(getComputedStyle(title).fontSize) * scale,
      canvasLeftInBox: surface.getBoundingClientRect().left - box.left, boxWidth: box.width,
    };
    // Ctrl+wheel to each end of the zoom range, then a background drag (AC3).
    const vp = document.querySelector('.tree-viewport');
    const camScale = () => new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.canvas-surface')).transform).a;
    const r = vp.getBoundingClientRect();
    const wheel = (deltaY, n) => { for (let i = 0; i < n; i++) vp.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY, clientX: r.left + 200, clientY: r.top + 100, bubbles: true, cancelable: true })); };
    const later = (f) => new Promise((res) => setTimeout(() => res(f()), 300));
    (async () => {
      wheel(-400, 40);
      const max = await later(camScale);
      wheel(400, 60);
      const min = await later(camScale);
      wheel(-400, 40);
      await later(() => 0);
      const target = document.querySelector('.canvas-scroll');
      const before = vp.scrollLeft;
      const at = { x: r.left + 1500, y: r.top + 20 };
      target.dispatchEvent(new PointerEvent('pointerdown', { clientX: at.x, clientY: at.y, bubbles: true, pointerId: 1 }));
      // Dragged right by 300 px: the content follows the pointer, so the box scrolls back by 300 (the zoom left it scrolled right).
      target.dispatchEvent(new PointerEvent('pointermove', { clientX: at.x + 300, clientY: at.y, bubbles: true, pointerId: 1 }));
      target.dispatchEvent(new PointerEvent('pointerup', { clientX: at.x + 300, clientY: at.y, bubbles: true, pointerId: 1 }));
      const pan = await later(() => ({ scrollLeftBefore: before, scrollLeftAfter: vp.scrollLeft, scrollMax: vp.scrollWidth - vp.clientWidth }));
      document.getElementById('probe').textContent = 'probe: ' + JSON.stringify({ ...fit, zoomMax: max, zoomMin: min, pan });
    })();
  }, 2000);
</script>`;
fs.writeFileSync(outFile, html.replace('</body>', `${probe}</body>`));
