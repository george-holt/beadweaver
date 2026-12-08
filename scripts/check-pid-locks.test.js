'use strict';
// Run: node --test scripts/check-pid-locks.test.js  (bw-scfe, epic bw-rgfh)
// Fails when a file takes a lock between processes by creating a process-id file only if none exists (flag 'wx',
// 'ax' or O_EXCL, in a file that also handles a pid): the shape that grew four times before bw-rgfh replaced it with
// scripts/os-lock.js, which the OS frees when the holder exits. Allowed: a 'wx' file that holds no lock (no pid in
// the file, e.g. src/settings/openProjectSettings.ts creating settings only if missing), and a file that already
// takes its lock through os-lock.js (scripts/test-slot.js keeps a display copy beside the OS lock).
// Test files are not scanned: they hold the fixtures and the old-style takers they simulate.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const REPO = path.resolve(__dirname, '..');
const SHARED = 'scripts/os-lock.js';
const SOURCE = /\.(?:[cm]?js|ts)$/;
const TEST_FILE = /(?:\.test\.[cm]?[jt]s|[\\/]test[\\/])/;
const EXCLUSIVE = /\bflag\s*:\s*['"][wa]x\+?['"]|\bopenSync\([^)]*['"][wa]x\+?['"]|\bO_EXCL\b/;
const PID = /\bpid\b/i;
const USES_SHARED = /require\(\s*['"][^'"]*os-lock(?:\.js)?['"]\s*\)|from\s+['"][^'"]*os-lock(?:\.js)?['"]/;

/** The problems in one file's text: `[{ file, line, message }]`. */
function scanText(file, text) {
  if (!SOURCE.test(file) || TEST_FILE.test(file) || file === SHARED) return [];
  if (!PID.test(text) || USES_SHARED.test(text)) return [];
  const problems = [];
  text.split('\n').forEach((line, i) => {
    if (!EXCLUSIVE.test(line)) return;
    problems.push({
      file,
      line: i + 1,
      message: `${file}:${i + 1} takes a lock by creating a process-id file only if none exists; take it through ${SHARED} instead (require it and use take(name, record); the OS frees it when the holder exits)`,
    });
  });
  return problems;
}

function trackedFiles() {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.split('\0').filter((f) => f && SOURCE.test(f));
}

test('a pid file created with wx fails, naming the file and the shared lock', () => {
  const text = "const fs = require('fs');\nfs.writeFileSync(lockFile, String(process.pid), { flag: 'wx' });\n";
  const [p] = scanText('scripts/new-thing.js', text);
  assert.ok(p, 'expected a finding');
  assert.strictEqual(p.line, 2);
  assert.match(p.message, /scripts\/new-thing\.js:2/);
  assert.match(p.message, /scripts\/os-lock\.js/);
});

test('openSync with wx and O_EXCL forms fail too', () => {
  assert.strictEqual(scanText('a.js', "const fd = fs.openSync(f, 'wx'); fs.writeSync(fd, String(pid));\n").length, 1);
  assert.strictEqual(scanText('b.ts', 'fs.openSync(f, fs.constants.O_CREAT | fs.constants.O_EXCL); const pid = 1;\n').length, 1);
});

test('a wx file that holds no lock (no pid) is allowed', () => {
  assert.deepStrictEqual(scanText('src/x.ts', "fs.writeFileSync(file, '{}\\n', { flag: 'wx' });\n"), []);
});

test('a file that takes its lock through os-lock.js is allowed', () => {
  const text = "const osLock = require('./os-lock.js');\nfs.writeFileSync(f, body, { flag: 'wx' }); // pid display copy\n";
  assert.deepStrictEqual(scanText('scripts/slot.js', text), []);
});

test('test files and the shared lock itself are not scanned', () => {
  const text = "fs.writeFileSync(f, String(process.pid), { flag: 'wx' });\n";
  assert.deepStrictEqual(scanText('scripts/x.test.js', text), []);
  assert.deepStrictEqual(scanText(SHARED, text), []);
});

test('this repo has no pid-file lock outside the shared lock', () => {
  const problems = [];
  for (const f of trackedFiles()) {
    if (!fs.existsSync(path.join(REPO, f))) continue;
    problems.push(...scanText(f.replace(/\\/g, '/'), fs.readFileSync(path.join(REPO, f), 'utf8')));
  }
  assert.deepStrictEqual(problems.map((p) => p.message), []);
});
