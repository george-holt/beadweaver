#!/usr/bin/env node
'use strict';
/*
 * Demo of the epic "Claude Desktop can review Beadweaver screens" (bw-zxvh):  npm run demo:ui-review
 *
 * Does exactly what Claude Desktop would: starts the real scripts/ui-review/mcp-server.js over stdio, and as a scripted MCP
 * client calls list_screens, list_fixtures, show(gates, <fixture>, <theme>) for every Gates fixture in dark, light and hc,
 * one act step (open a gate's editor) and console. It writes docs/demos/bw-zxvh/:
 *   README.md         the customer problem, then each step with its capture and what a reviewer can read from it
 *   captures/         the PNGs the tools returned
 *   transcript.jsonl  every request and response, with image data replaced by the capture's file name
 * Exits non-zero if any call fails or returns no image.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const ROOT = path.resolve(__dirname, '..', '..');
const SERVER = path.join(ROOT, 'scripts', 'ui-review', 'mcp-server.js');
const BEAD = 'bw-zxvh';
const THEMES = ['dark', 'light', 'hc'];
const THEME_WORDS = { dark: 'dark', light: 'light', hc: 'high contrast' };
const CALL_TIMEOUT_MS = 180000;

/** A transcript copy of an MCP message: every image block's data replaced by `file` names, in order, from `files`. */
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

/** The Gates fixture names, from the lines of list_fixtures' text (each name starts a line at column 0). */
function parseFixtureNames(listText) {
  return listText.split('\n').filter((l) => /^[\w-]+$/.test(l));
}

const fileName = (step) => `${String(step.n).padStart(2, '0')}-${step.slug}`;

/** The README: the customer problem, then each step with its capture(s) and what a reviewer can read from it. */
function renderReadme(steps) {
  const out = [
    `# Demo: Claude Desktop reviews the Gates page (${BEAD})`,
    '',
    '## The problem',
    '',
    'Reviewing a Beadweaver screen meant the human building each state by hand (settings in three layers, a locked gate, a broken file), switching themes, taking a screenshot and pasting it to Claude one at a time. Claude could only judge what it was given, and the human did the setup every time.',
    '',
    '## What this run shows',
    '',
    'This README was written by `npm run demo:ui-review`, which starts the real `scripts/ui-review/mcp-server.js` and drives it as Claude Desktop would. Nobody made a screenshot: every image below is what a tool call returned. `transcript.jsonl` holds every request and response.',
    '',
    'Each `show` returns a crop of the page as it opens (the top of the page, the Plan and Launch gates), a smaller image of the whole VS Code window, and a text snapshot of the whole page. A gate further down, such as Merge in the "merge-locked" fixture, is in the snapshot but below the crop; Claude reads it there or scrolls with `act`.',
    '',
  ];
  for (const s of steps) {
    out.push(`## ${s.n}. ${s.title}`, '', `Call: \`${s.call}\``, '');
    for (const c of s.captures) out.push(`![${s.title}: ${c}](captures/${c})`, '');
    if (s.text) out.push('What a reviewer reads from it:', '', '```text', s.text.trim(), '```', '');
    if (s.note) out.push(s.note, '');
  }
  return out.join('\n');
}

/** What a reviewer can read from the text block of a show/act reply: the header, the story and the spec line, not the snapshot. */
function reviewerText(text) {
  const head = text.split('\n\n')[0];
  return head;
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

  const steps = [];
  let n = 0;
  /** Calls a tool, saves its image blocks as captures/<NN>-<slug>[-window].png, and records the step. */
  async function tool(name, args, { slug, title, note }) {
    n += 1;
    const step = { n, slug, title, note, call: `${name}(${Object.entries(args).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ')})`, captures: [], text: '' };
    const images = [];
    // Predict the file names so the transcript can name them: the first image is the crop, the second the whole window.
    currentFiles = [`${fileName(step)}.png`, `${fileName(step)}-window.png`];
    const t0 = Date.now();
    const r = await call('tools/call', { name, arguments: args }, CALL_TIMEOUT_MS);
    currentFiles = [];
    if (r.error || r.result?.isError) throw new Error(`${name} ${JSON.stringify(args)} failed: ${JSON.stringify(r.error ?? r.result.content)}`);
    for (const c of r.result.content) {
      if (c.type === 'image') images.push(c);
      else if (c.type === 'text') step.text += (step.text ? '\n' : '') + c.text;
    }
    images.forEach((im, i) => {
      const f = i === 0 ? `${fileName(step)}.png` : `${fileName(step)}-window.png`;
      fs.writeFileSync(path.join(capDir, f), Buffer.from(im.data, 'base64'));
      step.captures.push(f);
    });
    if (['show', 'act'].includes(name) && images.length < 1) throw new Error(`${name} ${JSON.stringify(args)} returned no image`);
    step.text = name === 'console' || name.startsWith('list_') ? step.text : reviewerText(step.text);
    step.seconds = (Date.now() - t0) / 1000;
    console.log(`${step.call} ${step.seconds.toFixed(1)} s, ${step.captures.length} capture(s)`);
    steps.push(step);
    return step;
  }

  let failure;
  try {
    await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'demo-ui-review', version: '1' } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    await call('tools/list', {});

    await tool('list_screens', {}, { slug: 'list-screens', title: 'Claude asks which screens it can see' });
    const fixtures = await tool('list_fixtures', {}, { slug: 'list-fixtures', title: 'Claude asks which states each screen can be put in', note: 'Each fixture comes with a story: what the page should show and why, so Claude can judge a capture against it.' });
    const names = parseFixtureNames(fixtures.text);
    if (names.length < 2) throw new Error(`list_fixtures named ${names.length} fixtures`);

    for (const fixture of names) {
      for (const theme of THEMES) {
        await tool('show', { screen: 'gates', fixture, theme }, { slug: `gates-${fixture}-${theme}`, title: `Gates, "${fixture}", ${THEME_WORDS[theme]}` });
      }
    }

    await tool('show', { screen: 'gates', fixture: 'three-layers', theme: 'hc' }, { slug: 'gates-before-act', title: 'Gates, "three-layers", high contrast, before the act step' });
    await tool('act', { action: 'click', text: 'Edit this gate…' }, { slug: 'act-open-editor', title: 'Claude opens a gate\'s editor', note: 'The click was delivered, but this image was taken before the extension host drew the editor (about 2 to 3 s): the page still shows the policy list. A reviewer who sees this should look again, as the next step does.' });
    // The editor replaces the page after the extension host answers the click, which takes about 2 to 3 s and so can
    // outlast act's own settle time (measured); Claude would simply look again, so the demo does too, with a command
    // that changes nothing on the page.
    await new Promise((r) => setTimeout(r, 5000));
    await tool('act', { action: 'command', command: 'workbench.action.focusActiveEditorGroup' }, { slug: 'act-look-again', title: 'Claude looks again once the editor has had time to draw', note: 'The Gates page now shows the Plan gate\'s editor (who checks, mode, which beads, which layer the change is for, Save) instead of the policy list: Claude opened it without the human touching VS Code.' });
    await tool('console', {}, { slug: 'console', title: 'Claude checks the console for errors', note: 'A clean capture with an error here would mean the review is not finished.' });
  } catch (e) {
    failure = e;
  }

  child.stdin.end();
  const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 60000))]);
  if (code === 'timeout') child.kill();
  await new Promise((r) => transcript.end(r));

  if (failure) {
    console.error(`demo:ui-review FAILED: ${failure.message}`);
    process.exit(1);
  }
  fs.writeFileSync(path.join(outDir, 'README.md'), renderReadme(steps));
  console.log(`demo:ui-review ok: ${steps.length} steps, ${fs.readdirSync(capDir).length} files in ${path.relative(process.cwd(), capDir)}`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error('demo:ui-review failed:', e);
    process.exit(1);
  });
}

module.exports = { redactImages, parseFixtureNames, renderReadme, reviewerText, THEMES };
