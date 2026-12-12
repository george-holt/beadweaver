const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { quietWanted, quoteArg, commandLine, childCommandLine, CHILD_FLAG } = require('./quiet-launch.js');

const SCRIPT = path.join(__dirname, 'quiet-launch.js');

test('quietWanted: Windows by default, never elsewhere, and BW_TEST_FOREGROUND=1 opts out', () => {
  assert.strictEqual(quietWanted({ env: {}, platform: 'win32' }), true);
  assert.strictEqual(quietWanted({ env: { BW_TEST_FOREGROUND: '1' }, platform: 'win32' }), false);
  assert.strictEqual(quietWanted({ env: {}, platform: 'linux' }), false);
});

test('quoteArg leaves plain words alone and quotes anything cmd.exe would split or interpret', () => {
  assert.strictEqual(quoteArg('./out/test/runTest.js'), './out/test/runTest.js');
  assert.strictEqual(quoteArg('--tier=unit'), '"--tier=unit"');
  assert.strictEqual(quoteArg('a b'), '"a b"');
  assert.strictEqual(quoteArg(''), '""');
  assert.strictEqual(quoteArg('say "hi"'), '"say \\"hi\\""');
  assert.strictEqual(commandLine('c8', ['node', 'x.js']), 'c8 node x.js');
});

test('childCommandLine re-runs this script in child mode on the request directory', () => {
  assert.strictEqual(childCommandLine('C:\\t\\d', { node: 'C:\\n\\node.exe', script: 'C:\\s\\q.js' }), `"C:\\n\\node.exe" "C:\\s\\q.js" "${CHILD_FLAG}" "C:\\t\\d"`);
});

for (const mode of ['quiet', 'foreground']) {
  test(`${mode} mode: the command gets this environment, its output streams back and its exit code is ours`, () => {
    const env = { ...process.env, QL_PROBE: 'probe-value', ...(mode === 'foreground' ? { BW_TEST_FOREGROUND: '1' } : {}) };
    const r = spawnSync(process.execPath, [SCRIPT, 'node', '-e', 'console.log("env=" + process.env.QL_PROBE); console.error("to stderr"); process.exit(3)'], { env, encoding: 'utf8', timeout: 60_000 });
    assert.strictEqual(r.status, 3, `stdout: ${r.stdout}\nstderr: ${r.stderr}`);
    assert.match(r.stdout + r.stderr, /env=probe-value/);
    assert.match(r.stdout + r.stderr, /to stderr/);
  });
}

test('quiet mode: a launcher that dies takes the launched tree with it', { skip: process.platform !== 'win32' && 'WMI launch is Windows-only' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-launch-test-'));
  try {
    const pidFile = path.join(dir, 'pid');
    const sleeper = path.join(dir, 'sleeper.js');
    fs.writeFileSync(sleeper, `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);\n`);
    const launcher = spawn(process.execPath, [SCRIPT, 'node', sleeper], { stdio: 'ignore' });
    // The WMI launch took over 30 s on a loaded hosted Windows runner (bw-fuyk), so CI waits up to 120 s.
    const deadline = Date.now() + (process.env.CI ? 120_000 : 30_000);
    while (!fs.existsSync(pidFile) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    launcher.kill(); // TerminateProcess on Windows: no handler runs, like a closed terminal
    const gone = Date.now() + 10_000;
    const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
    while (alive() && Date.now() < gone) await new Promise((r) => setTimeout(r, 200));
    assert.strictEqual(alive(), false, `launched process ${pid} outlived its launcher`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
