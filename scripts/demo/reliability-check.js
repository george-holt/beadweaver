#!/usr/bin/env node
'use strict';

/*
 * The verify command of the dispatcher-reliability demo (run-reliability-demo.js, bw-qygp.2), committed into each
 * isolated bw-demo copy as `node scripts/reliability-check.js` and run by the dispatcher in its temporary verify
 * checkout. The bead is told apart by the scripted session's output file, scripted/<id>.md, which that checkout holds.
 *
 *   BW_CHECK_FAIL_UNTIL_REVISED=id,...   fails until the file carries the "Revised after" note a resumed session adds
 *                                         (a failed verify that the retry then fixes)
 *   BW_CHECK_SLOW=id:seconds,...          the FIRST run for that bead takes that long (a marker in the temp directory
 *                                         makes the rerun instant): a verify there is time to interrupt
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const list = (v) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);

function main(env, cwd) {
  const dir = path.join(cwd, 'scripted');
  const file = fs.existsSync(dir) ? fs.readdirSync(dir).find((f) => f.endsWith('.md')) : undefined;
  if (!file) {
    console.error('reliability-check: no scripted/<id>.md in this checkout');
    return 1;
  }
  const id = file.replace(/\.md$/, '');
  const slow = Number(Object.fromEntries(list(env.BW_CHECK_SLOW).map((p) => p.split(':')))[id]);
  const marker = path.join(os.tmpdir(), `bw-reliability-check-${id}.started`);
  if (slow > 0 && !fs.existsSync(marker)) {
    fs.writeFileSync(marker, new Date().toISOString());
    console.log(`reliability-check: ${id}: first run, taking ${slow}s`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, slow * 1000);
  }
  if (list(env.BW_CHECK_FAIL_UNTIL_REVISED).includes(id) && !fs.readFileSync(path.join(dir, file), 'utf8').includes('Revised after')) {
    console.error(`reliability-check: FAILED: scripted/${id}.md has no Revised after note, so the requested fix is missing`);
    return 1;
  }
  console.log(`reliability-check: ${id}: ok`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.env, process.cwd());

module.exports = { main };
