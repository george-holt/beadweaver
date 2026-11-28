#!/usr/bin/env node
'use strict';

/*
 * Does a plain bd READ change files the extension watches (bw-qvwf)? The extension refreshes on any event under
 * `.beads/*` and `.beads/embeddeddolt/**` (src/dispatch/beadsWatch.ts), so if reads touch those files, every read causes
 * more reads. Makes a throwaway embedded demo workspace, then runs N reads while fs.watch records which files change.
 *
 *   node scripts/diagnostics/bd-hang/read-touches-files.js [reads=5]
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createDemoWorkspace } = require('../../demo-workspace.js');
const { BD } = require('../../seed-bw-demo');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const reads = Number(process.argv[2] ?? 5);
const CALLS = [['list', '--all', '--json'], ['comments', 'demo-1', '--json'], ['dep', 'list', 'demo-1', '--direction=up', '--json']];

async function main() {
  const ws = createDemoWorkspace({});
  try {
    const events = new Map();
    const watcher = fs.watch(path.join(ws.path, '.beads'), { recursive: true }, (type, name) => {
      if (name && !/worktrees/.test(name)) events.set(name, (events.get(name) ?? 0) + 1);
    });
    await sleep(8000); // let the seeding's own writes and the 1 s auto-export settle
    events.clear();
    const id = execFileSync(BD, ['list', '--all', '--json'], { cwd: ws.path, encoding: 'utf8' });
    const first = JSON.parse(id)[0]?.id ?? 'demo-1';
    await sleep(3000);
    events.clear();
    for (const call of CALLS) {
      events.clear();
      for (let i = 0; i < reads; i++) execFileSync(BD, call.map((a) => (a === 'demo-1' ? first : a)), { cwd: ws.path, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      await sleep(1500);
      const rows = [...events].sort((a, b) => b[1] - a[1]).map(([f, n]) => `${n}x ${f}`);
      console.log(`${reads} x bd ${call.join(' ')}: ${events.size} files changed${rows.length ? '\n  ' + rows.join('\n  ') : ''}`);
    }
    watcher.close();
  } finally {
    ws.cleanup();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
