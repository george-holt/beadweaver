#!/usr/bin/env node
'use strict';

/*
 * One command to back up everything that exists only on this machine (bw-vbsy.16, docs/design/backup.md).
 *
 *   node scripts/backup/backup.js --dest <folder on another drive> [--repo <main checkout>] [--home <~/.beadweaver>]
 *   node scripts/backup/backup.js --verify <backup folder>      read an earlier backup back again
 *
 * The destination is the user's choice and has no default: it is refused if it is inside the repo or on the repo's
 * disk. Each run makes a new dated folder under it, so a rerun before the cut never overwrites an earlier backup.
 * After copying, the run verifies (re-reads the copy, clones the bundle, restores the bead store in a scratch folder
 * and runs `bd list`) and exits 1 unless everything checks out.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runBackup, runVerify } = require('./lib.js');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** The main checkout, even when run from a bead worktree. */
function mainCheckout() {
  const r = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('not inside a git repo; pass --repo');
  return path.dirname(r.stdout.trim());
}

function prefixOf(repo) {
  try {
    const m = /^issue-prefix:\s*["']?([\w-]+)/m.exec(fs.readFileSync(path.join(repo, '.beads', 'config.yaml'), 'utf8'));
    return m ? m[1] : 'bw';
  } catch {
    return 'bw';
  }
}

async function main() {
  const log = (m) => console.log(`[backup] ${m}`);
  const verifyOnly = arg('verify');
  if (verifyOnly) {
    const v = await runVerify({ out: path.resolve(verifyOnly), prefix: arg('prefix') ?? 'bw', log });
    console.log(v.ok ? 'verify: PASS' : 'verify: FAIL (see RECORD.md)');
    return v.ok ? 0 : 1;
  }
  const dest = arg('dest');
  if (!dest) {
    console.error('usage: node scripts/backup/backup.js --dest <folder on another drive>   (the destination is yours to choose)');
    return 2;
  }
  const repo = path.resolve(arg('repo') ?? mainCheckout());
  const record = await runBackup({ repo, dest: path.resolve(dest), ...(arg('home') ? { home: path.resolve(arg('home')) } : {}), allowSameDisk: process.argv.includes('--allow-same-disk'), log });
  const v = await runVerify({ out: record.out, prefix: prefixOf(repo), log });
  console.log(fs.readFileSync(path.join(record.out, 'RECORD.md'), 'utf8'));
  return record.ok && v.ok ? 0 : 1;
}

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`backup failed: ${err.message}`);
      process.exit(1);
    },
  );
}

module.exports = { prefixOf };
