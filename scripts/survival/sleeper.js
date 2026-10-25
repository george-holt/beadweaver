#!/usr/bin/env node
'use strict';

/*
 * A session stand-in that takes no tokens, to test whether a background dispatch session survives
 * Developer: Reload Window or a quit (bw-pnct). Set as `beadweaver.lite.sessionCommand`:
 *
 *   node <beadweaver>/scripts/survival/sleeper.js {id} [minutes]
 *
 * It sleeps (default 10 minutes), prints nothing, then writes a trivial `blocked` handoff through
 * scripts/dispatch/handoff.js and exits 0. The launcher runs it in the bead's terminal, the
 * same path as a real `claude` session, so what survives a reload is what a real session would. Run from the
 * bead repo or the bead's worktree; it never claims, commits, merges or closes.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { bd, criteriaOf } = require('../dispatch/handoff');

function writeHandoff(id) {
  const bead = JSON.parse(bd(['show', id, '--json']))[0];
  const file = path.join(os.tmpdir(), `sleeper-${id}-${process.pid}.json`);
  fs.writeFileSync(
    file,
    JSON.stringify({
      outcome: 'blocked',
      summary: 'Survival sleeper: slept and exited; no work was done.',
      handoff: 'scripts/survival/sleeper.js stood in for a session (bw-pnct). The handoff proves the process outlived any window reload.',
      tests_touched: [],
      ac_evidence: criteriaOf(bead.acceptance_criteria).map((_, i) => ({ criterion: i + 1, met: false, evidence: 'survival sleeper: no work', attempt: { command: 'sleep', exit: 0, output_tail: '' } })),
    }),
  );
  try {
    const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'dispatch', 'handoff.js'), id, file], { stdio: 'ignore' });
    return r.status ?? 1;
  } finally {
    fs.rmSync(file, { force: true });
  }
}

function main(argv) {
  const id = argv[0];
  const minutes = argv[1] === undefined ? 10 : Number(argv[1]);
  if (!id || !Number.isFinite(minutes) || minutes < 0) {
    process.stderr.write('usage: sleeper.js <bead-id> [minutes]\n');
    return 2;
  }
  setTimeout(() => {
    process.exitCode = writeHandoff(id) === 0 ? 0 : 1;
  }, minutes * 60 * 1000);
  return undefined;
}

if (require.main === module) {
  const code = main(process.argv.slice(2));
  if (code !== undefined) process.exitCode = code;
}
