#!/usr/bin/env node
'use strict';
/*
 * Smoke test of the review window (bw-uhav):  npm run ui-review:smoke
 *
 * Opens the Gates page (beadweaver.showGates) in dark, light and hc; writes <theme>.png (element crop) and
 * <theme>.snapshot.txt under .ui-review/smoke/; checks the snapshot holds the page heading, the timings, and that no
 * <tmp>/bw-demo-* folder or VS Code process of the run remains. Exits non-zero otherwise.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openWindow, processesFor } = require('./window.js');

const OUT = path.resolve(__dirname, '..', '..', '.ui-review', 'smoke');
const HEADING = 'Gates';
const FIRST_MAX_MS = 60000;
const NEXT_MAX_MS = 10000;

const demoDirs = () => new Set(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('bw-demo-')));
const fmt = (ms) => `${(ms / 1000).toFixed(1)} s`;

async function main() {
  const problems = [];
  const before = demoDirs();
  fs.mkdirSync(OUT, { recursive: true });
  const t0 = Date.now();
  const w = await openWindow({ log: (m) => console.log(`ui-review ${m}`) });
  const profile = w.run.profile;
  const timings = [];
  try {
    for (const theme of ['dark', 'light', 'hc']) {
      const t = Date.now();
      console.log(`[${fmt(Date.now() - t0)}] ${theme}: setTheme`);
      await w.setTheme(theme);
      console.log(`[${fmt(Date.now() - t0)}] ${theme}: open`);
      await w.open('gates');
      console.log(`[${fmt(Date.now() - t0)}] ${theme}: capture`);
      const tCap = Date.now();
      const { png, window: full, snapshot } = await w.capture({ target: 'webview' });
      const now = Date.now();
      // The first capture is measured from the start of the run (the warm start, VS Code already downloaded).
      const cycle = timings.length === 0 ? now - t0 : now - t;
      timings.push({ theme, cycle, capture: now - tCap });
      fs.writeFileSync(path.join(OUT, `${theme}.png`), png);
      fs.writeFileSync(path.join(OUT, `${theme}-window.png`), full);
      fs.writeFileSync(path.join(OUT, `${theme}.snapshot.txt`), snapshot);
      if (png.length === 0) problems.push(`${theme}: the PNG crop is empty`);
      if (!snapshot.includes(HEADING)) problems.push(`${theme}: the snapshot lacks the heading "${HEADING}"`);
      if (theme === 'hc') {
        // bw-qenn: open the gate editor, focus a known control, and the snapshot must name it.
        for (let i = 0; i < 20 && !(await w.act({ eval: `!!document_.querySelector('#add')` })); i++) {
          await w.act({ eval: `(document_.querySelector('[data-edit-gate]') || { click() {} }).click()` });
          await new Promise((r) => setTimeout(r, 1000));
        }
        let focused = '';
        for (let i = 0; i < 5; i++) {
          await w.act({ eval: `(document_.querySelector('#add') || { focus() {} }).focus()` });
          focused = (await w.capture({ target: 'webview' })).snapshot;
          if (/# focus\n[^\n]*button "Add an entry"/.test(focused)) break;
        }
        // A programmatic focus() leaves the webview without window focus, so the line says so and still names the control.
        if (!/# focus\n(outside the webview .*active element is )?button "Add an entry"/.test(focused)) problems.push(`hc: the snapshot does not name the focused control:\n${focused.slice(0, 300)}`);
      }
    }
  } finally {
    await w.close();
  }
  timings.forEach((t, i) => {
    console.log(`${t.theme}: ${i === 0 ? 'first capture (from launch)' : 'capture'} ${fmt(t.cycle)} (capture call alone ${fmt(t.capture)})`);
    const max = i === 0 ? FIRST_MAX_MS : NEXT_MAX_MS;
    if (t.cycle > max) problems.push(`${t.theme}: ${fmt(t.cycle)} is over ${fmt(max)}`);
  });
  const leftovers = [...demoDirs()].filter((n) => !before.has(n));
  if (leftovers.length) problems.push(`bw-demo folders remain in ${os.tmpdir()}: ${leftovers.join(', ')}`);
  const procs = processesFor(profile);
  if (procs.length) problems.push(`VS Code processes of the run remain: ${procs.join(', ')}`);
  if (problems.length) {
    console.error(`smoke FAILED:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`smoke ok: 3 themes captured under ${path.relative(process.cwd(), OUT)}; nothing left behind`);
}

main().catch((e) => {
  console.error('smoke failed:', e);
  process.exit(1);
});
