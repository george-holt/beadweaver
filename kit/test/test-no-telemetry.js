#!/usr/bin/env node
/*
 * bw-esdf: every bd run a kit test makes has bd's usage metrics off. A bd command spawns a detached `bd send-metrics`
 * that inherits the command's cwd and lives 10-20 s; on Windows a process's cwd locks its directory, so the test's
 * sandbox could not be removed at the end (EBUSY: resource busy or locked, rmdir). bd's off switch is DO_NOT_TRACK
 * (bd reads an empty value as ON), the same one scripts/demo-workspace.js sets for the demo workspace (bw-nrqa).
 */
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { runFile } = require('./run-all.js');

(async () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-no-telemetry-'));
  try {
    fs.writeFileSync(path.join(dir, 'test-probe.js'), "console.log('DNT=' + process.env.DO_NOT_TRACK);\n");
    const saved = process.env.DO_NOT_TRACK;
    process.env.DO_NOT_TRACK = '';
    let r;
    try {
      r = await runFile('test-probe.js', { dir });
    } finally {
      if (saved === undefined) delete process.env.DO_NOT_TRACK;
      else process.env.DO_NOT_TRACK = saved;
    }
    assert.match(r.stdout, /DNT=1/, 'run-all starts each kit test file with DO_NOT_TRACK=1 (even over an empty value)');
    console.log('PASS: run-all starts kit tests with bd usage metrics off');

    // A test file run on its own (node test-x.js) gets it from prepared-store, which the bd-using files require.
    const out = execFileSync(
      process.execPath,
      ['-e', "delete process.env.DO_NOT_TRACK; require(process.argv[1]); console.log('DNT=' + process.env.DO_NOT_TRACK)", path.join(__dirname, 'prepared-store.js')],
      { encoding: 'utf8' },
    );
    assert.match(out, /DNT=1/, 'requiring prepared-store.js turns usage metrics off for the process');
    console.log('PASS: prepared-store turns bd usage metrics off for a file run alone');
  } catch (e) {
    console.log(`FAIL: ${e.message}`);
    process.exitCode = 1;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();
