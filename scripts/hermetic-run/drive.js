'use strict';

/*
 * Driving the extension from outside its window (bw-xyye). The hermetic run needs a normal VS Code window for Sling: a window
 * started with --extensionTestsPath keeps its state in memory and refuses every dialog (DialogService: refused to show dialog
 * in tests), and the first Sling of an installation opens a modal disclosure. A normal window reads the acknowledgement the
 * run recorded in the isolated user-data, so this file asks it to Sling over the workspace's agent-sling pipe
 * (src/dispatch/agentSling.ts, bw-gebv: the same handler as the Sling verb, answering with the cockpit's own reason) and
 * watches the bead through bd. Plain node; no VS Code.
 */

const crypto = require('node:crypto');
const net = require('node:net');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Polls `fn` once a second until it returns a truthy value; a `{giveUp}` value or `ms` running out throws. */
async function waitFor(what, ms, fn) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v && v.giveUp) throw new Error(v.giveUp);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out after ${Math.round(ms / 1000)}s waiting for ${what}`);
    await sleep(1000);
  }
}

/** The pipe a window on `repoRoot` listens on: src/dispatch/agentSling.ts `slingPipe`, which scripts/dispatch/sling.js repeats. */
function slingPipeName(repoRoot, platform, tmpdir) {
  const normal = path.resolve(repoRoot).replace(/\\/g, '/').replace(/\/+$/, '');
  const key = crypto.createHash('sha1').update(platform === 'win32' ? normal.toLowerCase() : normal).digest('hex').slice(0, 12);
  return platform === 'win32' ? `\\\\.\\pipe\\beadweaver-sling-${key}` : path.posix.join(tmpdir, `beadweaver-sling-${key}.sock`);
}

/** One request on the pipe, retried while the window is still starting. Resolves the reply `{status, id, message?}`. */
async function slingThroughPipe(repoRoot, bead, { connectMs = 120000, answerMs = 120000, tmpdir = require('node:os').tmpdir() } = {}) {
  const pipe = slingPipeName(repoRoot, process.platform, tmpdir);
  const end = Date.now() + connectMs;
  for (;;) {
    try {
      return await new Promise((resolve, reject) => {
        const socket = net.connect(pipe);
        let data = '';
        const timer = setTimeout(() => { socket.destroy(); reject(new Error(`no answer on the sling pipe within ${Math.round(answerMs / 1000)}s`)); }, answerMs);
        socket.on('connect', () => socket.write(`${JSON.stringify({ bead })}\n`));
        socket.on('data', (c) => {
          data += c;
          if (data.includes('\n')) {
            clearTimeout(timer);
            socket.end();
            try { resolve(JSON.parse(data.split('\n')[0])); } catch (e) { reject(e); }
          }
        });
        socket.on('error', (e) => { clearTimeout(timer); reject(Object.assign(new Error(`sling pipe ${pipe}: ${e.message}`), { connect: true })); });
      });
    } catch (e) {
      if (!e.connect || Date.now() > end) throw e;
      await sleep(1000);
    }
  }
}

/** `bd` run in `cwd` with `env` (a .cmd shim on Windows, so through a shell); returns stdout. */
function bdIn(cwd, env, args) {
  const r = spawnSync('bd', args, { cwd, env, encoding: 'utf8', shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`bd ${args.join(' ')} exit ${r.status}: ${(r.stdout || '') + (r.stderr || '')}`);
  return r.stdout;
}

function showBeadIn(cwd, env, id) {
  const j = JSON.parse(bdIn(cwd, env, ['show', id, '--json']));
  return Array.isArray(j) ? j[0] : j;
}

/** Stops a process this script started, with its children (an Electron window is a tree). */
function stopTree(child) {
  if (!child || child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
}

module.exports = { sleep, waitFor, slingPipeName, slingThroughPipe, bdIn, showBeadIn, stopTree };
