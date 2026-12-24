#!/usr/bin/env node
'use strict';
/**
 * npm run test:linux (bw-qhru.7): build the Linux image (repo copied in per .dockerignore, never mounted), run the
 * steps in scripts/linux/run-steps.js inside it, and save the full output to test-results/linux-<n>.log.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const { takeSlot } = require('../take-slot.js');

const root = path.resolve(__dirname, '..', '..');
const IMAGE = 'beadweaver-linux';

function nextLog(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const used = fs.readdirSync(dir).map((n) => /^linux-(\d+)\.log$/.exec(n)).filter(Boolean).map((m) => Number(m[1]));
  return path.join(dir, `linux-${Math.max(0, ...used) + 1}.log`);
}

function tee(cmd, args, log) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = fs.createWriteStream(log, { flags: 'a' });
    for (const s of [p.stdout, p.stderr]) {
      s.on('data', (d) => { process.stdout.write(d); out.write(d); });
    }
    p.on('error', (e) => { process.stdout.write(`${e.message}\n`); out.write(`${e.message}\n`); resolve(1); });
    p.on('close', (code) => out.end(() => resolve(code === null ? 1 : code)));
  });
}

(async () => {
  await takeSlot({ cwd: root }); // bw-unfy.10: released when this process exits
  if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) {
    console.error('Docker is not running. Start Docker Desktop (Linux containers) and re-run.');
    process.exit(2);
  }
  const log = nextLog(path.join(root, 'test-results'));
  console.log(`full output: ${log}`);
  const t0 = Date.now();
  const b = await tee('docker', ['build', '-f', 'scripts/linux/Dockerfile', '--load', '-t', IMAGE, '.'], log);
  const buildS = ((Date.now() - t0) / 1000).toFixed(1);
  const line = `\n=== docker build: ${b === 0 ? 'ok' : `FAILED(${b})`} ${buildS}s\n`;
  process.stdout.write(line); fs.appendFileSync(log, line);
  if (b !== 0) process.exit(b);
  // bw-dhns.7: the sandbox of the boundary step needs user namespaces and its own /proc. `-- --only <step>` runs one step.
  const only = process.argv.slice(2);
  const command = only.length ? ['node', 'scripts/linux/run-steps.js', ...only] : [];
  const security = ['--security-opt', 'seccomp=unconfined', '--security-opt', 'systempaths=unconfined'];
  // bw-dhns.12: the adversarial step is a real session. The sign-in is mounted read-only for that step alone, into a
  // container that is removed afterwards; it is never part of the image.
  const signIn = [];
  if (only.includes('adversarial')) {
    const credentials = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), '.credentials.json');
    if (!fs.existsSync(credentials)) {
      console.error(`Not signed in: ${credentials} does not exist.`);
      process.exit(2);
    }
    signIn.push('-v', `${credentials}:/root/.claude/.credentials.json:ro`);
  }
  const r = await tee('docker', ['run', '--rm', '--tmpfs', '/tmp:exec', ...security, ...signIn, IMAGE, ...command], log);
  const total = `=== total wall time (build + run): ${((Date.now() - t0) / 1000).toFixed(1)}s\n`;
  process.stdout.write(total); fs.appendFileSync(log, total);
  process.exit(r);
})();
