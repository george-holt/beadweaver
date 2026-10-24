'use strict';
// Run: node --test scripts/demo/promo/bd-timing.test.js
// bd-timing.js (bw-tvbc): a `bd` first on PATH that times every call it passes through to the real one.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, execFile } = require('node:child_process');
const { timingShimDir, readCalls, summarize, shotTiming } = require('./bd-timing.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bw-tvbc-timing-'));

// A stand-in "real bd": prints its argv as JSON and exits with the code named by its first argument.
function fakeBd(dir) {
  const js = path.join(dir, 'fake-bd.js');
  fs.writeFileSync(js, "process.stdout.write(JSON.stringify(process.argv.slice(2))); process.exit(Number(process.argv[2]) || 0);\n");
  return { cmd: process.execPath, pre: [js] };
}

test('the shim passes arguments and the exit code through, the way the extension spawns bd (by name, through a shell), and logs the call', async () => {
  const dir = tmp();
  try {
    const log = path.join(dir, 'calls.jsonl');
    const shim = timingShimDir(log, fakeBd(dir));
    const env = { ...process.env, PATH: shim + path.delimiter + process.env.PATH };
    const quoted = process.platform === 'win32' ? '"a b"' : "'a b'";
    const out = await new Promise((resolve) =>
      execFile('bd', ['0', 'list', '--json', quoted], { env, shell: true, encoding: 'utf8' }, (err, stdout) => resolve({ err, stdout })),
    );
    assert.ifError(out.err);
    assert.deepStrictEqual(JSON.parse(out.stdout), ['0', 'list', '--json', 'a b']);
    assert.throws(() => execFileSync('bd', ['3'], { env, shell: true, stdio: 'ignore' }), (e) => e.status === 3);
    const calls = readCalls(log);
    assert.strictEqual(calls.length, 2);
    assert.deepStrictEqual(calls.map((c) => [c.args[0], c.exit]), [['0', 0], ['3', 3]]);
    for (const c of calls) assert.ok(typeof c.start === 'number' && c.ms >= 0, JSON.stringify(c));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('summarize: count, mean, median, p90 and peak concurrency of the logged calls', () => {
  const calls = [
    { start: 0, ms: 1000 },
    { start: 500, ms: 3000 },
    { start: 600, ms: 200 },
    { start: 5000, ms: 400 },
  ];
  // Nearest-rank percentiles: of 200, 400, 1000, 3000 the median is the 2nd, the p90 the 4th.
  assert.deepStrictEqual(summarize(calls), { calls: 4, meanMs: 1150, medianMs: 400, p90Ms: 3000, maxInFlight: 3 });
  assert.deepStrictEqual(summarize([]), { calls: 0, meanMs: 0, medianMs: 0, p90Ms: 0, maxInFlight: 0 });
});

test('shotTiming: first dispatched to last merged from the shot\'s own events, beside the bd summary', () => {
  const events = [
    { t: 4, kind: 'dispatched', beadId: 'a' },
    { t: 4, kind: 'running', beadId: 'a' },
    { t: 9, kind: 'dispatched', beadId: 'b' },
    { t: 60, kind: 'merged', beadId: 'a' },
    { t: 95.5, kind: 'merged', beadId: 'b' },
  ];
  const t = shotTiming(events, [{ start: 0, ms: 100 }, { start: 10, ms: 300 }]);
  assert.strictEqual(t.firstDispatchedToLastMergedS, 91.5);
  assert.strictEqual(t.merged, 2);
  assert.strictEqual(t.bd.meanMs, 200);
});
