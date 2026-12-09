#!/usr/bin/env node
'use strict';
/*
 * Smoke test of the UI-review MCP server (bw-hfum):  npm run ui-review:mcp-smoke
 *
 * A scripted stdio MCP client: starts the real scripts/ui-review/mcp-server.js, runs initialize and tools/list, calls
 * show(gates, three-layers, hc), and checks it got an image block whose data decodes to a valid PNG and text naming the
 * gates. Then it shows the bead panel's Runs list (bw-vezu, fixture bead-runs) in dark and light and checks the text carries
 * both groups, a failed run's failed step, a run that covered several beads and the AI review's findings. Then it closes stdin, waits for the server to exit, and checks that no VS Code process and no <tmp>/bw-demo-*
 * folder of the run remains. Writes the images under .ui-review/mcp-smoke/. Exits non-zero on any problem.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const zlib = require('node:zlib');
const { processesFor } = require('./window.js');

const SERVER = path.join(__dirname, 'mcp-server.js');
const OUT = path.resolve(__dirname, '..', '..', '.ui-review', 'mcp-smoke');
const CALL_TIMEOUT_MS = 180000;

const demoDirs = () => new Set(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('bw-demo-')));

/** Throws unless `buf` is a structurally valid PNG: signature, IHDR, every chunk's CRC, IDAT that inflates, IEND. */
function assertPng(buf) {
  const sig = Buffer.from('89504e470d0a1a0a', 'hex');
  if (buf.length < 33 || !buf.subarray(0, 8).equals(sig)) throw new Error('not a PNG (bad signature)');
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  let off = 8;
  let first;
  let ended = false;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('latin1');
    const data = buf.subarray(off + 8, off + 8 + len);
    if (off + 12 + len > buf.length) throw new Error(`PNG chunk ${type} runs past the end`);
    if (buf.readUInt32BE(off + 8 + len) !== crc(buf.subarray(off + 4, off + 8 + len))) throw new Error(`PNG chunk ${type} has a bad CRC`);
    first ??= type;
    if (type === 'IDAT') idat.push(data);
    if (type === 'IEND') ended = true;
    off += 12 + len;
  }
  if (first !== 'IHDR') throw new Error('PNG does not start with IHDR');
  if (!ended) throw new Error('PNG has no IEND');
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (!width || !height) throw new Error('PNG has zero size');
  zlib.inflateSync(Buffer.concat(idat));
  return { width, height };
}

async function main() {
  const problems = [];
  const dirsBefore = demoDirs();
  const pidsBefore = new Set(processesFor('bw-demo-'));
  fs.mkdirSync(OUT, { recursive: true });

  // From a directory outside the repo, as Claude Desktop starts it (bw-evjv): started from the repo, the smoke passed
  // while the real server failed to find the VS Code cache.
  const elsewhere = require('../temp-workspace.js').tempWorkspace('bw-mcp-smoke-cwd-');
  const child = spawn(process.execPath, [SERVER], { cwd: elsewhere, stdio: ['pipe', 'pipe', 'inherit'] });
  const exited = new Promise((resolve) => child.on('exit', (code, sig) => resolve({ code, sig })));
  const waiting = new Map();
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let m;
    try { m = JSON.parse(line); } catch { problems.push(`the server wrote a non-JSON line to stdout: ${line.slice(0, 80)}`); return; }
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (w) w(m);
  });
  let id = 0;
  const call = (method, params, ms = 30000) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      const t = setTimeout(() => reject(new Error(`${method} got no answer in ${ms / 1000} s`)), ms);
      waiting.set(n, (m) => { clearTimeout(t); resolve(m); });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
    });

  try {
    const init = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcp-smoke', version: '1' } });
    if (!init.result?.capabilities?.tools) problems.push('initialize: no tools capability');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const list = await call('tools/list', {});
    const names = (list.result?.tools ?? []).map((t) => t.name);
    for (const n of ['list_screens', 'list_fixtures', 'show', 'act', 'console', 'reset']) if (!names.includes(n)) problems.push(`tools/list lacks ${n}`);

    const t0 = Date.now();
    const shown = await call('tools/call', { name: 'show', arguments: { screen: 'gates', fixture: 'three-layers', theme: 'hc' } }, CALL_TIMEOUT_MS);
    console.log(`show(gates, three-layers, hc) took ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    if (shown.error || shown.result?.isError) {
      problems.push(`show failed: ${JSON.stringify(shown.error ?? shown.result.content)}`);
    } else {
      const content = shown.result.content;
      const images = content.filter((c) => c.type === 'image');
      if (images.length < 1) problems.push('show returned no image block');
      images.forEach((im, i) => {
        if (im.mimeType !== 'image/png') problems.push(`image ${i}: mimeType ${im.mimeType}`);
        const png = Buffer.from(im.data, 'base64');
        try {
          const { width, height } = assertPng(png);
          console.log(`image ${i}: valid PNG ${width}x${height}, ${png.length} bytes`);
          fs.writeFileSync(path.join(OUT, i === 0 ? 'show-crop.png' : 'show-window.png'), png);
        } catch (e) {
          problems.push(`image ${i}: ${e.message}`);
        }
      });
      const body = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
      fs.writeFileSync(path.join(OUT, 'show.txt'), body);
      if (!/Gates/.test(body)) problems.push('the text does not name the gates');
      if (!/three-layers/.test(body)) problems.push('the text does not name the fixture');
    }

    // bw-vezu: the bead panel's Runs list, in both themes: in time order, states in words, a failed run's failed step on its row.
    for (const theme of ['dark', 'light']) {
      const t1 = Date.now();
      const runs = await call('tools/call', { name: 'show', arguments: { screen: 'bead-runs', fixture: 'bead-runs', theme, full_page: true } }, CALL_TIMEOUT_MS);
      console.log(`show(bead-runs, bead-runs, ${theme}) took ${((Date.now() - t1) / 1000).toFixed(1)} s`);
      if (runs.error || runs.result?.isError) {
        problems.push(`show bead-runs (${theme}) failed: ${JSON.stringify(runs.error ?? runs.result.content)}`);
        continue;
      }
      const content = runs.result.content;
      content.filter((c) => c.type === 'image').forEach((im, i) => {
        try {
          assertPng(Buffer.from(im.data, 'base64'));
          fs.writeFileSync(path.join(OUT, `bead-runs-${theme}-${i}.png`), Buffer.from(im.data, 'base64'));
        } catch (e) {
          problems.push(`bead-runs ${theme} image ${i}: ${e.message}`);
        }
      });
      const body = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
      fs.writeFileSync(path.join(OUT, `bead-runs-${theme}.txt`), body);
      for (const [what, re] of [
        ['the Runs list', /Runs/],
        ['the Merge gate group', /Merge gate/],
        ['the After merge group', /After merge/],
        ['a failed run\'s failed step on its row', /failed at step 3 of 4: npm test/],
        ['a run that covered several beads', /covers 3 beads/],
        ['the AI review row with its findings', /AI review[\s\S]*The shout flag upper-cases the name twice/],
        ['a state in words', /passed in /],
      ]) {
        if (!re.test(body)) problems.push(`bead-runs ${theme}: the text lacks ${what}`);
      }
    }
  } catch (e) {
    problems.push(e.message);
  }

  // stdin closing is how Claude Desktop quits: the server must close the window and exit by itself.
  child.stdin.end();
  const end = await Promise.race([exited, new Promise((r) => setTimeout(() => r(undefined), 60000))]);
  if (!end) {
    problems.push('the server did not exit within 60 s of stdin closing');
    child.kill();
  } else if (end.code !== 0) {
    problems.push(`the server exited with ${end.code ?? end.sig}`);
  }
  await new Promise((r) => setTimeout(r, 1500)); // let the OS reap VS Code
  const dirs = [...demoDirs()].filter((n) => !dirsBefore.has(n));
  if (dirs.length) problems.push(`bw-demo folders remain in ${os.tmpdir()}: ${dirs.join(', ')}`);
  const procs = processesFor('bw-demo-').filter((p) => !pidsBefore.has(p));
  if (procs.length) problems.push(`VS Code processes of the run remain: ${procs.join(', ')}`);

  if (problems.length) {
    console.error(`mcp-smoke FAILED:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`mcp-smoke ok: show returned a valid PNG and text naming the gates; after stdin closed nothing was left behind (images in ${path.relative(process.cwd(), OUT)})`);
}

main().catch((e) => {
  console.error('mcp-smoke failed:', e);
  process.exit(1);
});
