#!/usr/bin/env node
'use strict';
/*
 * Demo of the epic "ui-review server: gaps found during the Gates review" (bw-dete, demo bead bw-wqyk):
 *   npm run demo:ui-review-gates
 *
 * Does what Claude Desktop would: starts the real scripts/ui-review/mcp-server.js over stdio and, as a scripted MCP client,
 * reviews the Gates page. One step (or more) for each other child of bw-dete:
 *   bw-eyyu  the tool descriptions and fixture stories name the parties "the user" and "the agent"
 *   bw-ygby  show(full_page) reaches the Closed stage below the fold
 *   bw-nuym  the scope picker (select) changes the Merge policy; Tab (a trusted key) moves focus
 *   bw-qenn  every snapshot says which element has focus
 *   bw-pdqq  the capture after "Edit this gate…" shows the editor, not the list
 *   bw-bknu  the preflight message with no build output, and the checkout the server says it serves
 *   bw-vddq  show says which build the window runs
 *   bw-bskj  a reload command is refused and the server still answers
 * It writes docs/demos/bw-wqyk/: README.md, captures/ (the PNGs the tools returned) and transcript.jsonl (every request and
 * response, image data replaced by the capture's file name). Exits non-zero if any call fails or an expectation is not met.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { redactImages } = require('./run-ui-review-demo.js');
const { assertBuilt } = require('../ui-review/preflight.js');

const ROOT = path.resolve(__dirname, '..', '..');
const SERVER = path.join(ROOT, 'scripts', 'ui-review', 'mcp-server.js');
const BEAD = 'bw-wqyk';
const CALL_TIMEOUT_MS = 240000;

const fileName = (step) => `${String(step.n).padStart(2, '0')}-${step.slug}`;

/** The lines of `text` that match `re`, trimmed, at most `max`. */
function excerpt(text, re, max = 12) {
  return text.split('\n').map((l) => l.trim()).filter((l) => l && re.test(l)).slice(0, max).join('\n');
}

/** The "# focus" line of a snapshot (bw-qenn), or undefined. */
function focusLine(snapshotText) {
  const m = /# focus\n([^\n]*)/.exec(snapshotText);
  return m ? m[1].trim() : undefined;
}

/** The snapshot's visible-text section only, so a comparison ignores the focus line and the header. */
function visibleText(text) {
  const i = text.indexOf('# visible text');
  return i < 0 ? text : text.slice(i);
}

/** The README: the problem, then each step with its capture(s), what it proves and the evidence it read. */
function renderReadme(steps) {
  const out = [
    `# Demo: the ui-review server can review the whole Gates page (${BEAD}, epic bw-dete)`,
    '',
    '## The problem',
    '',
    'Claude Desktop reviewed the Gates page through the ui-review server and hit eight gaps: captures stopped at the fold so the Merge, Landed and Closed stages could not be seen; `act` could not operate the scope drop-down or a key; snapshots did not say where focus was; the capture after a click showed the screen from before it; a missing build or a stale one surfaced as a bare error or nothing; and a window reload hung the server.',
    '',
    '## What this run shows',
    '',
    'This README was written by `npm run demo:ui-review-gates`, which starts the real `scripts/ui-review/mcp-server.js` and drives it as Claude Desktop would. Nobody made a screenshot: every image below is what a tool call returned. `transcript.jsonl` holds every request and response. Each step names the bead of the epic it demonstrates and the check the script made.',
    '',
  ];
  for (const s of steps) {
    out.push(`## ${s.n}. ${s.title}`, '', `Demonstrates: ${s.bead}`, '', `Call: \`${s.call}\``, '');
    for (const c of s.captures) out.push(`![${s.title}: ${c}](captures/${c})`, '');
    if (s.text) out.push('What a reviewer reads from it:', '', '```text', s.text.trim(), '```', '');
    if (s.checks.length) out.push('Checked by the script:', '', ...s.checks.map((c) => `- ${c}`), '');
    if (s.note) out.push(s.note, '');
  }
  return out.join('\n');
}

async function main() {
  const outDir = path.join(ROOT, 'docs', 'demos', BEAD);
  const capDir = path.join(outDir, 'captures');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(capDir, { recursive: true });
  const transcript = [];

  const child = spawn(process.execPath, [SERVER], { stdio: ['pipe', 'pipe', 'inherit'] });
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  const waiting = new Map();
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
      transcript.push({ direction: 'request', ...request });
      waiting.set(n, (m) => {
        clearTimeout(t);
        transcript.push({ direction: 'response', ...m });
        resolve(m);
      });
      child.stdin.write(JSON.stringify(request) + '\n');
    });

  const steps = [];
  let n = 0;
  let failure;
  const expect = (step, ok, what) => {
    if (!ok) throw new Error(`step ${step.n} (${step.slug}): expected ${what}`);
    step.checks.push(what);
  };

  /** Calls a tool, saves its images as captures/<NN>-<slug>[-k].png, and records the step. */
  async function tool(name, args, { slug, title, bead, note, show }) {
    n += 1;
    const step = { n, slug, title, bead, note, call: `${name}(${Object.entries(args).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ')})`, captures: [], text: '', checks: [], full: '', isError: false };
    const t0 = Date.now();
    const r = await call('tools/call', { name, arguments: args }, CALL_TIMEOUT_MS);
    const content = r.result?.content ?? [];
    step.isError = Boolean(r.error || r.result?.isError);
    step.full = r.error ? String(r.error.message) : content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    const images = content.filter((c) => c.type === 'image');
    const files = images.map((im, i) => (i === images.length - 1 && images.length > 1 ? `${fileName(step)}-window.png` : images.length > 2 ? `${fileName(step)}-${i + 1}.png` : `${fileName(step)}.png`));
    images.forEach((im, i) => {
      fs.writeFileSync(path.join(capDir, files[i]), Buffer.from(im.data, 'base64'));
      step.captures.push(files[i]);
    });
    // Name the images in this response's transcript entry.
    const entry = transcript[transcript.length - 1];
    if (entry && entry.direction === 'response') transcript[transcript.length - 1] = redactImages(entry, files);
    const head = step.full.split('\n\n')[0];
    step.text = [head, show ? show(step.full) : ''].filter(Boolean).join('\n\n');
    step.seconds = (Date.now() - t0) / 1000;
    console.log(`${step.call} ${step.seconds.toFixed(1)} s, ${step.captures.length} capture(s)`);
    steps.push(step);
    return step;
  }
  /** Same, but the call must succeed and (for show/act/reset) return an image. */
  async function okTool(name, args, opts) {
    const step = await tool(name, args, opts);
    if (step.isError) throw new Error(`${name} ${JSON.stringify(args)} failed: ${step.full}`);
    if (['show', 'act', 'reset'].includes(name) && step.captures.length < 1) throw new Error(`${name} ${JSON.stringify(args)} returned no image`);
    return step;
  }

  try {
    const init = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'demo-ui-review-gates', version: '1' } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const list = await call('tools/list', {});
    if (init.error || list.error) throw new Error('initialize / tools/list failed');
    const toolText = list.result.tools.map((t) => `${t.name}: ${t.description}`).join('\n');

    // 1. bw-eyyu: no "human" in what Claude reads before it starts.
    const screens = await okTool('list_screens', {}, { slug: 'list-screens', title: 'Claude asks which screens it can see, and which checkout answers', bead: 'bw-eyyu (party names), bw-bknu (the checkout the server says it serves)' });
    const fixtures = await okTool('list_fixtures', {}, { slug: 'list-fixtures', title: 'Claude reads every fixture story and the tool descriptions', bead: 'bw-eyyu', note: 'The script read every tool description (`tools/list`) and every fixture story (`list_fixtures`) and found neither uses "human"; the parties are "the user" and "the agent". The transcript holds the full text.' });
    expect(fixtures, !/\bhuman\b/i.test(toolText), 'no tool description (tools/list) uses the word "human"');
    expect(fixtures, !/\bhuman\b/i.test(fixtures.full), 'no fixture story (list_fixtures) uses the word "human"');
    expect(screens, /serving the checkout /.test(screens.full), 'list_screens says which checkout the server serves');
    screens.text = excerpt(screens.full, /serving the checkout/);
    fixtures.text = `fixtures: ${fixtures.full.split('\n').filter((l) => /^[\w-]+$/.test(l)).join(', ')}`;

    // 2. bw-ygby: the whole page, to the Closed stage; bw-vddq: the build the window runs.
    const full = await okTool('show', { screen: 'gates', fixture: 'long-names', theme: 'dark', full_page: true }, {
      slug: 'long-names-full-page', title: 'Claude shows the long-names fixture as the whole page, down to the Closed stage', bead: 'bw-ygby (below the fold), bw-vddq (which build the window runs)',
      show: (t) => `${excerpt(t, /^full page:/)}\n${excerpt(t, /^build:|^serving the checkout|^WARNING/)}\n\nstage headings in the snapshot:\n${excerpt(t, /heading "(Plan|Launch|Session|Verify|Ready to merge|Merge|Landed|Closed)"/)}`,
      note: 'The images are ordered tiles from the top of the page, then one smaller image of the whole window. The last tile is the Closed stage.',
    });
    expect(full, /^full page: \d+ tiles/m.test(full.full), 'show with full_page returned ordered tiles covering the scroll height');
    expect(full, /Closed/.test(full.full), 'the snapshot reaches the Closed stage');
    expect(full, /^build: /m.test(full.full), 'show says which build the window runs');
    expect(full, full.captures.length >= 3, `more than one tile plus the window image (${full.captures.length} images)`);

    // 3. bw-nuym: the scope picker on area-rule; the Merge policy changes with the scope.
    const before = await okTool('show', { screen: 'gates', fixture: 'area-rule', theme: 'dark' }, { slug: 'area-rule-project', title: 'Gates, "area-rule", scope "The whole project"', bead: 'bw-nuym (the baseline for the scope picker)', show: (t) => excerpt(t, /# focus|^[^\n]*focus[^\n]*$/i, 2) });
    const kit = await okTool('act', { action: 'select', selector: '#scope', text: 'kit-hooks' }, { slug: 'scope-kit-hooks', title: 'Claude chooses the kit-hooks area in the scope picker', bead: 'bw-nuym (select sets a native drop-down and fires change)' });
    const docs = await okTool('act', { action: 'select', selector: '#scope', text: 'docs' }, { slug: 'scope-docs', title: 'Claude chooses the docs area', bead: 'bw-nuym' });
    expect(kit, visibleText(kit.full) !== visibleText(before.full), 'choosing kit-hooks changed the page (the Merge policy for that area)');
    expect(docs, visibleText(docs.full) !== visibleText(kit.full), 'choosing docs changed the page again (the kit-hooks rule no longer applies)');
    for (const s of [kit, docs]) s.text += `\n\n${excerpt(s.full, /AI review|ai-review|kit-hooks|applies|Show the policy for/i, 10)}`;

    // 4. bw-nuym + bw-qenn: Tab through the page with trusted keys; each snapshot marks the focused element.
    const focuses = [];
    for (let i = 1; i <= 4; i += 1) {
      const s = await okTool('act', { action: 'key', key: 'Tab' }, { slug: `tab-${i}`, title: `Claude presses Tab (${i})`, bead: 'bw-nuym (trusted keys), bw-qenn (focus in the snapshot)' });
      const f = focusLine(s.full);
      expect(s, Boolean(f), 'the snapshot has a "# focus" line');
      s.text += `\n\n# focus\n${f}`;
      focuses.push(f);
    }
    expect(steps[steps.length - 1], new Set(focuses).size > 1, `Tab moved focus: ${focuses.map((f) => JSON.stringify(f)).join(' → ')}`);

    // 5. bw-pdqq: a navigating click returns the screen after the step.
    await okTool('show', { screen: 'gates', fixture: 'three-layers', theme: 'dark' }, { slug: 'three-layers', title: 'Gates, "three-layers", before the click', bead: 'bw-pdqq (the page before)' });
    const edit = await okTool('act', { action: 'click', text: 'Edit this gate…' }, { slug: 'edit-this-gate', title: 'Claude clicks "Edit this gate…"; the capture shows the editor straight away', bead: 'bw-pdqq', show: (t) => `${excerpt(t, /^settled|^warning/, 2)}\n\neditor text in the snapshot:\n${excerpt(visibleText(t), /Save|Cancel|Who checks|Mode|layer|Back/i, 8)}` });
    expect(edit, !/^warning: the webview had not settled/m.test(edit.full), 'act waited for the webview to settle (no "not settled" warning)');
    expect(edit, /\bSave\b/.test(edit.full) && !/Edit this gate…/.test(visibleText(edit.full)), 'the capture already shows the editor (Save) and no longer the list ("Edit this gate…")');

    // 6. bw-bknu: the preflight, from a checkout with no build output.
    const empty = require('../temp-workspace.js').tempWorkspace('bw-wqyk-nobuild-');
    let preflight = '';
    try { assertBuilt(empty); } catch (e) { preflight = e.message; } finally { fs.rmSync(empty, { recursive: true, force: true }); }
    n += 1;
    const pre = { n, slug: 'preflight', title: 'The preflight, from a checkout with no build output', bead: 'bw-bknu', call: 'assertBuilt(<empty folder>)', captures: [], text: preflight.replace(empty, '<empty folder>'), checks: [], note: 'This is the message the server returns on the first `show` when a checkout has not been compiled, instead of a bare "Cannot find module".' };
    expect(pre, /npm run compile/.test(preflight) && /npm run compile:tests/.test(preflight), 'the message names the missing files and both npm commands to run');
    steps.push(pre);

    // 7. bw-bskj: a reload is refused and the server still answers.
    const reload = await tool('act', { action: 'command', command: 'workbench.action.reloadWindow' }, { slug: 'reload-refused', title: 'Claude asks to reload the window; the server refuses it', bead: 'bw-bskj' });
    expect(reload, reload.isError && /reset/.test(reload.full), 'the reload was refused with a message pointing to reset');
    const after = await okTool('reset', {}, { slug: 'after-refused-reload', title: 'The next call is answered', bead: 'bw-bskj', note: 'Before the fix a reload hung every later call until the server restarted.' });
    expect(after, after.captures.length >= 1, 'reset returned the screen after the refused reload');

    await okTool('console', {}, { slug: 'console', title: 'Claude checks the console for errors', bead: 'all of the above', note: 'A clean capture with an error here would mean the review is not finished.' });
  } catch (e) {
    failure = e;
  }

  child.stdin.end();
  const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 60000))]);
  if (code === 'timeout') child.kill();
  fs.writeFileSync(path.join(outDir, 'transcript.jsonl'), transcript.map((t) => JSON.stringify(t)).join('\n') + '\n');

  if (failure) {
    console.error(`demo:ui-review-gates FAILED: ${failure.message}`);
    process.exit(1);
  }
  fs.writeFileSync(path.join(outDir, 'README.md'), renderReadme(steps));
  console.log(`demo:ui-review-gates ok: ${steps.length} steps, ${fs.readdirSync(capDir).length} files in ${path.relative(process.cwd(), capDir)}`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error('demo:ui-review-gates failed:', e);
    process.exit(1);
  });
}

module.exports = { excerpt, focusLine, visibleText, renderReadme };
