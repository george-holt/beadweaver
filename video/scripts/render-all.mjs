#!/usr/bin/env node
// Runs every render target in dependency order (each -square crop reads the
// -1080p file rendered just before it) and records wall-clock time per
// target to out/render-times.json, for bw-vzhd.8 AC5.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const TARGETS = [
  'render:product-1080p',
  'render:product-1440p',
  'render:product-square',
  'render:hiring-1080p',
  'render:hiring-1440p',
  'render:hiring-square',
  'render:gif',
];

const timings = [];
let failedTarget = null;

for (const script of TARGETS) {
  const startedAt = new Date();
  const result = spawnSync('npm', ['run', script], {
    cwd: root,
    stdio: 'inherit',
    shell: true,
  });
  const elapsedMs = Date.now() - startedAt.getTime();
  const exitCode = result.status ?? 1;
  timings.push({ target: script, startedAt: startedAt.toISOString(), elapsedMs, exitCode });
  console.log(`[render:all] ${script}: ${(elapsedMs / 1000).toFixed(1)}s (exit ${exitCode})`);
  if (exitCode !== 0) {
    failedTarget = script;
    break;
  }
}

mkdirSync(join(root, 'out'), { recursive: true });
writeFileSync(
  join(root, 'out', 'render-times.json'),
  JSON.stringify({ recordedAt: new Date().toISOString(), timings }, null, 2),
);

if (failedTarget) {
  console.error(`[render:all] stopped: "${failedTarget}" exited non-zero`);
  process.exit(1);
}
