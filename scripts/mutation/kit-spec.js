'use strict';
/**
 * Mocha spec for stryker.kit.conf.json (bw-ckzb). The kit's guard tests are standalone scripts (kit/test/test-*.js)
 * or node:test files (scripts/dispatch/*.test.js), not mocha tests, and they drive the guards as child processes.
 * Stryker's mocha runner cannot load them, so each file becomes one mocha test here: spawn `node <file>` (or
 * `node --test <file>`) and fail on a non-zero exit. The mutant is passed to the child through
 * __STRYKER_ACTIVE_MUTANT__ explicitly, since the instrumented guard in the sandbox reads it at load time.
 *
 * Which files run is BW_KIT_SPECS, a comma-separated list of paths relative to the sandbox root (the default is the
 * merge-gate set). Run with coverageAnalysis "off": a child process's coverage never reaches this process, so every
 * mutant runs every listed file. Keep the list to the files that can kill the file being mutated.
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const specs = (process.env.BW_KIT_SPECS || 'scripts/dispatch/merge-gate.test.js,scripts/dispatch/merge-gate.invariants.test.js')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

suite('kit guards', function () {
  for (const spec of specs) {
    test(spec, function () {
      const active = global.__stryker__ && global.__stryker__.activeMutant;
      const env = { ...process.env };
      if (active !== undefined && active !== null) env.__STRYKER_ACTIVE_MUTANT__ = String(active);
      const args = spec.endsWith('.test.js') ? ['--test', spec] : [spec];
      const r = spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8', timeout: 600000 });
      if (r.status !== 0) {
        throw new Error(`${spec} exited ${r.status}${r.error ? ` (${r.error.message})` : ''}\n${(r.stdout || '').slice(-800)}${(r.stderr || '').slice(-400)}`);
      }
    });
  }
});
