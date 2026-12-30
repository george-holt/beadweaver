'use strict';
// Run: node --test scripts/metrics/host-collector.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { INTERVAL_SECONDS, hostDir, prune, record, takeLock, runningCollector, collect, keepCollecting } = require('./host-collector.js');

const FAKE_PS = fs.readFileSync(path.join(__dirname, 'fixtures', 'host', 'ps-sample.txt'), 'utf8').trim();

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bw-host-collector-'));
}

/** A stand-in PowerShell child: prints `lines` (each its own chunk) and records the script it was given. */
function fakeSpawn(lines, scripts, children = []) {
  return (script) => {
    scripts.push(script);
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.killed = false;
    child.kill = () => {
      child.killed = true;
      child.stdout.end();
    };
    children.push(child);
    setImmediate(() => {
      for (const l of lines) child.stdout.write(l + '\r\n');
    });
    return child;
  };
}

async function until(cond) {
  for (let i = 0; i < 500; i++) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail('condition never held');
}

test('AC2: the collector samples every 15 s into <home>/metrics/host/YYYY-MM-DD.jsonl', async () => {
  const home = tmpDir();
  try {
    assert.strictEqual(INTERVAL_SECONDS, 15);
    const dir = hostDir(home);
    assert.strictEqual(dir, path.join(home, 'metrics', 'host'));
    const scripts = [];
    const times = [new Date('2026-10-24T23:59:50.000Z'), new Date('2026-10-25T00:00:05.000Z')];
    const written = await collect({ dir, durationSeconds: 0.2, spawnPs: fakeSpawn([FAKE_PS, 'not a sample', FAKE_PS], scripts), now: () => times.shift() });
    assert.strictEqual(written, 2);
    assert.strictEqual(scripts.length, 1);
    assert.match(scripts[0], /Start-Sleep -Seconds 15 \}/, 'one PowerShell loop at the 15 s interval');
    const day1 = fs.readFileSync(path.join(dir, '2026-10-24.jsonl'), 'utf8').trim().split('\n');
    const day2 = fs.readFileSync(path.join(dir, '2026-10-25.jsonl'), 'utf8').trim().split('\n');
    assert.strictEqual(day1.length, 1);
    assert.strictEqual(day2.length, 1);
    assert.strictEqual(JSON.parse(day2[0]).at, '2026-10-25T00:00:05.000Z');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('AC2: day files older than 14 days are deleted; today, the 14 days before it and other files are kept', () => {
  const dir = tmpDir();
  try {
    for (const n of ['2026-10-10.jsonl', '2026-10-11.jsonl', '2026-10-24.jsonl', 'collector.pid', 'notes.txt']) fs.writeFileSync(path.join(dir, n), '');
    assert.deepStrictEqual(prune(dir, new Date('2026-10-25T06:00:00Z')), ['2026-10-10.jsonl']);
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['2026-10-11.jsonl', '2026-10-24.jsonl', 'collector.pid', 'notes.txt']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AC2: recording the first sample of a new day prunes', () => {
  const dir = tmpDir();
  try {
    fs.writeFileSync(path.join(dir, '2026-09-01.jsonl'), '');
    const state = {};
    record(dir, { at: '2026-10-25T00:00:00.000Z' }, state);
    assert.ok(!fs.existsSync(path.join(dir, '2026-09-01.jsonl')));
    assert.strictEqual(state.day, '2026-10-25');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** A real second process that takes the collector lock for `dir` and holds it until killed. */
function spawnHolder(dir) {
  const code = `const { takeLock } = require(${JSON.stringify(path.join(__dirname, 'host-collector.js'))});
takeLock(process.argv[1]).then((l) => { console.log(l.taken ? 'ready ' + process.pid : 'busy'); setInterval(() => {}, 1000); });`;
  const child = spawn(process.execPath, ['-e', code, dir], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.stdout.setEncoding('utf8');
    child.stdout.once('data', (line) => (line.startsWith('ready') ? resolve(child) : reject(new Error(`holder said: ${line}`))));
  });
}

test('starting the collector while another is running names the running one and starts nothing', async () => {
  const dir = tmpDir();
  const holder = await spawnHolder(dir);
  try {
    const second = await takeLock(dir);
    assert.strictEqual(second.taken, false);
    assert.strictEqual(second.heldBy, holder.pid);
    assert.strictEqual(second.release, undefined, 'nothing was taken');
    assert.strictEqual(await runningCollector(dir), holder.pid);
  } finally {
    holder.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('killed collector: the next start takes the lock at once', async () => {
  const dir = tmpDir();
  const holder = await spawnHolder(dir);
  try {
    assert.strictEqual((await takeLock(dir)).taken, false);
    const exited = new Promise((resolve) => holder.once('exit', resolve));
    holder.kill('SIGKILL');
    await exited;
    const next = await takeLock(dir);
    assert.strictEqual(next.taken, true);
    assert.strictEqual(next.heldBy, null);
    assert.strictEqual(await runningCollector(dir), process.pid);
    await next.release();
    assert.strictEqual(await runningCollector(dir), null);
  } finally {
    holder.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('keepCollecting waits while another window collects, takes over when it goes, and stops on abort', async () => {
  const dir = tmpDir();
  const holder = await spawnHolder(dir);
  const scripts = [];
  const children = [];
  const abort = new AbortController();
  try {
    const done = keepCollecting({ dir, signal: abort.signal, retryMs: 20, spawnPs: fakeSpawn([FAKE_PS], scripts, children) });
    await new Promise((r) => setTimeout(r, 100));
    assert.strictEqual(scripts.length, 0, 'nothing is sampled while another process holds the lock');
    holder.kill();
    await until(() => fs.readdirSync(dir).some((n) => n.endsWith('.jsonl')));
    assert.strictEqual(scripts.length, 1);
    assert.strictEqual(await runningCollector(dir), process.pid);
    abort.abort();
    await done;
    assert.strictEqual(children[0].killed, true, 'PowerShell is stopped with the collector');
    assert.strictEqual(await runningCollector(dir), null, 'the lock is released');
  } finally {
    abort.abort();
    holder.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the collector's own cpu is what it spent on samples, not the whole host process's", async () => {
  const dir = tmpDir();
  try {
    const line = JSON.stringify({ ...JSON.parse(FAKE_PS), samplerCpuMs: 100 });
    const until_ = Date.now() + 600;
    while (Date.now() < until_) {
      /* cpu the host process spends on other work */
    }
    await collect({ dir, durationSeconds: 0.2, spawnPs: fakeSpawn([line], []), now: () => new Date('2026-10-24T10:00:00.000Z') });
    const sample = JSON.parse(fs.readFileSync(path.join(dir, '2026-10-24.jsonl'), 'utf8'));
    assert.ok(sample.sampler.nodeCpuMs < 400, `nodeCpuMs ${sample.sampler.nodeCpuMs}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
