'use strict';
/**
 * Screenshots of the bead page (bw-sjkr) for the user's review: four states, three themes, narrow and wide, into the
 * bead's media folder. `npm run ui-review:bead-page`. The window is the isolated one of window.js.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { openWindow } = require('./window.js');
const { FIXTURES, applyFixture } = require('./fixtures/beadPage.js');

const ROOT = path.resolve(__dirname, '..', '..');
/** The window's size in CSS pixels, emulated: the page is two columns from 1240px on. */
const WIDTHS = { narrow: 900, wide: 1600 };

async function main() {
  const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'demo', 'media-dir.js'), 'bw-sjkr'], { cwd: ROOT, encoding: 'utf8' }).trim().split(/\r?\n/).pop();
  const w = await openWindow({ log: (m) => console.log(m) });
  try {
    await w.act({ command: 'workbench.action.closeSidebar' });
    await w.act({ command: 'workbench.action.closeAuxiliaryBar' });
    const { Cdp } = require(path.join(ROOT, 'out', 'test', 'demo', 'cdp.js'));
    const workbench = await new Cdp(w.port, async () => {}, () => {}).workbench();
    for (const name of Object.keys(FIXTURES)) {
      await w.loadFixture(({ workspace, home }) => applyFixture(workspace, home, name));
      for (const theme of ['dark', 'light', 'hc']) {
        await w.setTheme(theme);
        for (const [width, pixels] of Object.entries(WIDTHS)) {
          await workbench.call('Emulation.setDeviceMetricsOverride', { width: pixels, height: 1100, deviceScaleFactor: 1, mobile: false });
          await w.act({ command: 'workbench.action.closeAllEditors' });
          await w.open('bead-page', { expect: 'Description', args: FIXTURES[name].openArgs });
          await new Promise((r) => setTimeout(r, 1500));
          const cap = await w.capture({ target: 'webview', fullPage: true });
          const tiles = cap.tiles ?? [{ png: cap.png }];
          tiles.forEach((t, i) => {
            const file = path.join(out, `${name}-${theme}-${width}${tiles.length > 1 ? `-${i + 1}` : ''}.png`);
            fs.writeFileSync(file, t.png);
            console.log(file);
          });
        }
      }
    }
  } finally {
    await w.close();
  }
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
