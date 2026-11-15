#!/usr/bin/env node
'use strict';
/*
 * Demo of epic bw-ezct (Gates screen: fixes from the UI review), bead bw-dgja:  node scripts/demo/run-bw-dgja-demo.js
 *
 * Drives the real scripts/ui-review/mcp-server.js over stdio (as run-ui-review-demo.js does): show(gates, <fixture>, <theme>)
 * for the six fixtures in dark, light and hc, then opens the Plan gate's editor and checks the console. Writes
 * docs/demos/bw-dgja/:
 *   captures/<fixture>-<theme>.png, -window.png, .txt (the page snapshot the tool returned), editor-*.png, console.txt
 *   transcript.jsonl
 *   README.md   one before-and-after entry per other child of bw-ezct (the "before" is the review's evidence quoted from the
 *               child; the "after" is the capture on the same fixture and theme, with the snapshot lines that show it)
 * Exits non-zero if any call fails or returns no image.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const ROOT = path.resolve(__dirname, '..', '..');
const SERVER = path.join(ROOT, 'scripts', 'ui-review', 'mcp-server.js');
const BEAD = 'bw-dgja';
const FIXTURES = ['defaults', 'three-layers', 'merge-locked', 'area-rule', 'invalid-settings', 'long-names'];
const THEMES = ['dark', 'light', 'hc'];
const CALL_TIMEOUT_MS = 180000;

/**
 * One entry per other child of bw-ezct. `before` is the review's evidence, quoted from the child's description.
 * `capture` is the fixture/theme (or editor step) the "after" is shown on; `lines` are regexes picking the snapshot lines
 * that show the fix. `open: true` marks a child that has not landed: the entry shows what is still wrong.
 */
const CHILDREN = [
  { id: 'bw-kdec', title: 'Launch chip says Automatic for a check whose effective mode is approval before', pri: 'P2', fixture: 'three-layers', theme: 'light',
    before: 'three-layers, dark and light: Launch, Effective policy shows the chip "Automatic" next to "Check / approval before from global".',
    lines: [/Launch/, /approval before/i, /Approval|Automatic/] },
  { id: 'bw-hagt', open: true, title: 'Chip says Approval but keeps the Automatic style (dashed border, ring icon)', pri: 'P3', fixture: 'three-layers', theme: 'light',
    before: 'three-layers, light: the Launch chip says "Approval" but keeps the Automatic style: dashed border and gear icon. Other Approval chips use a solid border and the person icon.',
    lines: [/Launch/, /Approval|Automatic/] },
  { id: 'bw-yswa', title: 'Project view leaves out area-scoped rules', pri: 'P2', fixture: 'area-rule', theme: 'dark',
    before: 'area-rule: Merge, Effective policy lists only "Person / approval before from team". The team\'s AI review rule for the kit-hooks area is missing. The story says the project view shows both Merge entries.',
    lines: [/^Each applies only/, /^AI review/, /in area kit-hooks/, /^approval before from/i] },
  { id: 'bw-qzkv', title: 'Page says when a settings layer could not be read', pri: 'P2', fixture: 'invalid-settings', theme: 'dark',
    before: 'invalid-settings: the global file is not JSON. The page shows no message about the global layer. The only notice sits under the Merge gate only.',
    lines: [/not used/i, /global/i, /JSON/i, /local value/i] },
  { id: 'bw-dxfu', open: true, title: '"Some settings are not used" lines follow two patterns', pri: 'P3', fixture: 'invalid-settings', theme: 'dark',
    before: 'invalid-settings: "global settings: not valid JSON (Unexpected end of JSON input), ignored" starts lowercase, shows the raw parser message, and is phrased unlike "The local value for the Merge gate is ignored: an entry is unusable: ..." (which also stacks two colons).',
    lines: [/not used/i, /global/i, /JSON/i, /local value/i] },
  { id: 'bw-vvxf', title: 'Notices mix display words with raw mode ids and repeat themselves', pri: 'P3', fixture: 'merge-locked', theme: 'dark',
    before: 'merge-locked: "no layer can go below approval before." next to "looser than the repo lock (minimum human-before)". invalid-settings: the notice lists raw ids and repeats itself ("ignored: entry ignored:").',
    lines: [/lock/i, /looser/i, /minimum/i, /ignored/i] },
  { id: 'bw-ksqs', title: 'Merge card says no automatic checks are declared above the checks the team declared', pri: 'P2', fixture: 'long-names', theme: 'dark',
    before: 'long-names, Merge: "No automatic checks are declared for merge in this project\'s validations table." is followed by the entries "unit-tests-for-the-whole-extension-host-suite / automatic from team" and "script-tests-and-linters-and-formatters / automatic from team".',
    lines: [/automatic checks/i, /unit-tests-for/, /script-tests-and/] },
  { id: 'bw-cjst', title: 'Regions have distinct accessible names', pri: 'P3', fixture: 'merge-locked', theme: 'dark',
    before: 'Region "Merge gate" names both the Ready to merge and Merge sections; region "Built-in checks" is used three times.',
    lines: [/Merge gate/i, /Built-in checks/i, /region/i] },
  { id: 'bw-mhzz', title: 'Edit areas... and Edit this gate... are themed buttons', pri: 'P3', fixture: 'defaults', theme: 'hc',
    before: '"Edit areas..." and "Edit this gate..." render as plain browser buttons, in a different font from the page: grey fill in dark, the browser\'s grey style in light, grey fill with light text and no border in hc.',
    lines: [/Edit areas/, /Edit this gate/] },
  { id: 'bw-dcpz', title: 'Buttons use --vscode-focusBorder for their focus ring', pri: 'P3', fixture: 'defaults', theme: 'hc',
    before: 'defaults, hc, "Edit the Plan gate": after two Tab presses, no focus ring is visible on any control. (The cause was partly the review server\'s untrusted key events, bw-nuym; the buttons themselves had no focus rule.)',
    lines: [/Edit this gate/, /Edit areas/] },
  { id: 'bw-cegk', open: true, title: 'Editor in hc shows no visible focus ring after Tab', pri: 'P2', fixture: 'area-rule', theme: 'hc', editor: true,
    before: 'area-rule, hc, "Edit the Plan gate": after Tab, no control shows a focus ring. Seen in two runs. Cause unconfirmed: the missing focus style or the review server\'s keys not reaching the webview.',
    lines: [/Who checks/i, /Mode/i] },
  { id: 'bw-bztz', title: 'Gates editor names the parties "human" and "agent", not me, you and Person', pri: 'P3', fixture: 'defaults', theme: 'dark',
    before: 'Seen on every gate and in the editor: "You approve the plan in chat", "anything unusual asks you", "Questions for you", "Just me, on this project", "Who checks: Person", "A person approves first".',
    lines: [/\byou\b/i, /\byour\b/i, /human/i, /Person/] },
  { id: 'bw-dych', title: 'Sample field appears only for sampled review', pri: 'P3', fixture: 'three-layers', theme: 'light', editor: true,
    before: 'The "1 in" field is shown when Mode is "approval before"; it should appear only for sampled review.',
    lines: [/1 in/, /Sample/i, /Mode/i] },
  { id: 'bw-surw', open: true, title: 'Editor still draws the "1 in" field for every mode (.editor label display:block overrides hidden)', pri: 'P3', fixture: 'three-layers', theme: 'light', editor: true,
    before: 'Edit screen: the "1 in" field is visible when Mode is "approval before". bw-dych marked it hidden, but the editor\'s own label rule sets display and beats [hidden].',
    lines: [/1 in/, /Sample/i, /Mode/i] },
];

function redactImages(message, files) {
  const queue = [...files];
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      if (v.type === 'image' && typeof v.data === 'string') return { ...v, data: `<file ${queue.shift() ?? 'unsaved'}>` };
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  return walk(message);
}

/** The snapshot lines that match any of `patterns`, trimmed, de-duplicated, at most `max`. */
function pickLines(text, patterns, max = 8) {
  const seen = new Set();
  const out = [];
  for (const raw of text.split('\n')) {
    const l = raw.trim();
    if (!l || seen.has(l) || l.length > 240) continue;
    if (patterns.some((p) => p.test(l))) {
      seen.add(l);
      out.push(l);
      if (out.length >= max) break;
    }
  }
  return out;
}

function renderReadme(c) {
  const out = [
    `# Demo: the Gates page after the UI-review fixes (${BEAD}, epic bw-ezct)`,
    '',
    '## What this shows',
    '',
    'The epic fixed what the UI review of the Gates page found. This run starts the real `scripts/ui-review/mcp-server.js` (as Claude Desktop does) and captures the page on all six fixtures (defaults, three-layers, merge-locked, area-rule, invalid-settings, long-names) in dark, light and high contrast. Every image is what a `show` call returned; `transcript.jsonl` holds every request and response. Regenerate with `node scripts/demo/run-bw-dgja-demo.js`.',
    '',
    `All 18 captures are in [captures/](captures/): \`<fixture>-<theme>.png\` is the crop of the top of the page, \`-window.png\` the whole window, \`.txt\` the page snapshot the tool returned (the part of the page below the crop is read from there).`,
    '',
    '**Not everything has landed.** The review of the latest build filed four findings after this demo started; they are still open and each entry marked **STILL OPEN** shows the defect as it is today, not a fix: bw-hagt, bw-surw, bw-dxfu and bw-cegk. Two limits of the review server also apply (bw-ygby: content below the fold is read from the snapshot, not an image; bw-nuym: the Tab key the server sends is an untrusted script event and does not move focus, so a focus ring cannot be shown here).',
    '',
    '| Child | Fixed? | Capture |',
    '| --- | --- | --- |',
    ...CHILDREN.map((k) => `| ${k.id} | ${k.open ? '**still open**' : 'yes (merged)'} | [${k.file}](captures/${k.file}) |`),
    '',
  ];
  for (const k of CHILDREN) {
    out.push(`## ${k.id}${k.open ? ' (STILL OPEN)' : ''}: ${k.title} (${k.pri})`, '');
    out.push('**Before** (the review\'s evidence, from the child):', '', `> ${k.before}`, '');
    out.push(`**After** (\`${k.fixture}\`, ${k.theme === 'hc' ? 'high contrast' : k.theme}${k.editor ? ', Plan gate editor open' : ''}):`, '');
    out.push(`![${k.id} after: ${k.fixture} ${k.theme}](captures/${k.file})`, '');
    if (k.shown.length) out.push('Page snapshot lines that show it:', '', '```text', ...k.shown, '```', '');
    else out.push('No snapshot line matched; judge from the image.', '');
    if (k.open) out.push('This child is open, so the capture above shows the defect that remains, not a fix.', '');
  }
  out.push('## Console', '', 'The console after the last step:', '', '```text', c.trim() || '(empty)', '```', '');
  return out.join('\n');
}

async function main() {
  const outDir = path.join(ROOT, 'docs', 'demos', BEAD);
  const capDir = path.join(outDir, 'captures');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(capDir, { recursive: true });
  const transcript = fs.createWriteStream(path.join(outDir, 'transcript.jsonl'));

  const child = spawn(process.execPath, [SERVER], { stdio: ['pipe', 'pipe', 'inherit'] });
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  const waiting = new Map();
  let currentFiles = [];
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (w) w(m);
  });
  let id = 0;
  const call = (method, params, ms = 30000) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      const t = setTimeout(() => reject(new Error(`${method} got no answer in ${ms / 1000} s`)), ms);
      const request = { jsonrpc: '2.0', id: n, method, params };
      transcript.write(JSON.stringify({ direction: 'request', ...request }) + '\n');
      waiting.set(n, (m) => {
        clearTimeout(t);
        transcript.write(JSON.stringify({ direction: 'response', ...redactImages(m, currentFiles) }) + '\n');
        resolve(m);
      });
      child.stdin.write(JSON.stringify(request) + '\n');
    });

  /** Calls a tool; saves image blocks as captures/<base>.png and <base>-window.png and the text as <base>.txt. */
  async function tool(name, args, base) {
    currentFiles = [`${base}.png`, `${base}-window.png`];
    const t0 = Date.now();
    const r = await call('tools/call', { name, arguments: args }, CALL_TIMEOUT_MS);
    currentFiles = [];
    if (r.error || r.result?.isError) throw new Error(`${name} ${JSON.stringify(args)} failed: ${JSON.stringify(r.error ?? r.result.content)}`);
    let text = '';
    let images = 0;
    for (const c of r.result.content) {
      if (c.type === 'image') {
        fs.writeFileSync(path.join(capDir, images === 0 ? `${base}.png` : `${base}-window.png`), Buffer.from(c.data, 'base64'));
        images += 1;
      } else if (c.type === 'text') text += (text ? '\n' : '') + c.text;
    }
    if (['show', 'act'].includes(name) && images < 1) throw new Error(`${name} ${JSON.stringify(args)} returned no image`);
    fs.writeFileSync(path.join(capDir, `${base}.txt`), text);
    console.log(`${name} ${JSON.stringify(args)} ${((Date.now() - t0) / 1000).toFixed(1)} s, ${images} image(s)`);
    return text;
  }

  let failure;
  let consoleText = '';
  const texts = {};
  try {
    await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'demo-bw-dgja', version: '1' } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    await call('tools/list', {});

    for (const fixture of FIXTURES) {
      for (const theme of THEMES) {
        texts[`${fixture}-${theme}`] = await tool('show', { screen: 'gates', fixture, theme }, `${fixture}-${theme}`);
      }
    }

    // The editor of the Plan gate in the two fixtures the editor findings name.
    for (const [fixture, theme] of [['three-layers', 'light'], ['area-rule', 'hc']]) {
      await tool('show', { screen: 'gates', fixture, theme }, `editor-${fixture}-${theme}-before`);
      await tool('act', { action: 'click', text: 'Edit this gate…' }, `editor-${fixture}-${theme}-click`);
      // The editor replaces the page after the extension host answers the click (about 2 to 3 s); look again with a no-op.
      await new Promise((r) => setTimeout(r, 5000));
      texts[`editor-${fixture}-${theme}`] = await tool('act', { action: 'command', command: 'workbench.action.focusActiveEditorGroup' }, `editor-${fixture}-${theme}`);
    }
    consoleText = await tool('console', {}, 'console');
  } catch (e) {
    failure = e;
  }

  child.stdin.end();
  const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 60000))]);
  if (code === 'timeout') child.kill();
  await new Promise((r) => transcript.end(r));

  if (failure) {
    console.error(`demo bw-dgja FAILED: ${failure.message}`);
    process.exit(1);
  }
  for (const k of CHILDREN) {
    const base = k.editor ? `editor-${k.fixture}-${k.theme}` : `${k.fixture}-${k.theme}`;
    k.file = `${base}.png`;
    k.shown = pickLines(texts[base] ?? '', k.lines);
  }
  fs.writeFileSync(path.join(outDir, 'README.md'), renderReadme(consoleText));
  console.log(`demo bw-dgja ok: ${fs.readdirSync(capDir).length} files in ${path.relative(process.cwd(), capDir)}`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error('demo bw-dgja failed:', e);
    process.exit(1);
  });
}

module.exports = { pickLines, renderReadme, CHILDREN };
