#!/usr/bin/env node
'use strict';
/*
 * Focus-ring review of the Gates page and the gate editor (bw-cegk):  node scripts/ui-review/focus-ring.review.js
 *
 * For the area-rule and defaults fixtures in dark, light and hc: Tab through the Gates page, open "Edit this gate…" and
 * Tab through the editor, with trusted keys (bw-nuym). After every Tab it saves the cropped image and records the
 * snapshot's "# focus" line (bw-qenn), under docs/demos/bw-cegk/<fixture>-<theme>/. Writes docs/demos/bw-cegk/focus.md,
 * the table of focus stops. Needs `npm run compile` and `npm run compile:tests`. Runs in the isolated review window only.
 */
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('./mcp-server.js');
const { openWindow } = require('./window.js');

const OUT = path.resolve(__dirname, '..', '..', 'docs', 'demos', 'bw-cegk');
const MAX_TABS = 30;

async function main() {
  const w = await openWindow({ log: (m) => console.log(`ui-review ${m}`) });
  const server = createServer({ openWindow: async () => w, fixtures: require('./fixtures/gates.js'), log: () => {} });
  let id = 0;
  const call = async (name, args) => {
    const r = await server.handle({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } });
    if (r.error) throw new Error(`${name}: ${r.error.message}`);
    if (r.result.isError) throw new Error(r.result.content.map((c) => c.text).join('\n'));
    return r.result.content;
  };
  const textOf = (c) => c.filter((x) => x.type === 'text').map((x) => x.text).join('\n');
  const focusOf = (t) => (t.match(/# focus\n([^\n]*)/) ?? [, '(no focus line)'])[1];
  const rows = [];

  try {
    for (const fixture of ['area-rule', 'defaults']) {
      for (const theme of ['dark', 'light', 'hc']) {
        const dir = path.join(OUT, `${fixture}-${theme}`);
        fs.mkdirSync(dir, { recursive: true });
        await call('show', { screen: 'gates', fixture, theme });
        for (const [page, open] of [['gates', undefined], ['editor', 'Edit this gate…']]) {
          if (open) {
            // The edit button draws after the page is ready; the first Tab of the editor starts from the top of the page.
            await call('act', { action: 'click', text: open });
            await new Promise((r) => setTimeout(r, 1500));
          }
          const seen = new Set();
          for (let i = 1; i <= MAX_TABS; i++) {
            const c = await call('act', { action: 'key', key: 'Tab' });
            const focus = focusOf(textOf(c));
            const img = c.find((x) => x.type === 'image');
            const file = `${page}-${String(i).padStart(2, '0')}.png`;
            if (img) fs.writeFileSync(path.join(dir, file), Buffer.from(img.data, 'base64'));
            rows.push(`| ${fixture} | ${theme} | ${page} | ${i} | ${focus.replace(/\|/g, '\\|')} | ${fixture}-${theme}/${file} |`);
            console.log(`${fixture} ${theme} ${page} ${i}: ${focus}`);
            if (seen.has(focus)) break;
            seen.add(focus);
          }
        }
      }
    }
  } finally {
    await server.close();
  }
  fs.writeFileSync(
    path.join(OUT, 'focus.md'),
    `# bw-cegk: focus stops, Gates page and gate editor\n\nEach row is one trusted Tab; the focus column is the snapshot's "# focus" line.\n\n| fixture | theme | page | Tab | focused control | image |\n|---|---|---|---|---|---|\n${rows.join('\n')}\n`,
  );
  console.log(`wrote ${rows.length} stops under ${path.relative(process.cwd(), OUT)}`);
}

main().catch((e) => {
  console.error('focus-ring review failed:', e);
  process.exit(1);
});
