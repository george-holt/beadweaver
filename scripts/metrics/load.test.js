'use strict';
// Run: node --test scripts/metrics/load.test.js
// bw-ykfx: the load Beadweaver places on the computer, by kind of work.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { attribute, kindOf, parseSample } = require('./host-sample.js');
const load = require('./load.js');

const GB = 1024 ** 3;
const T0 = Date.parse('2026-12-09T18:00:00.000Z'); // a window boundary, so fixtures line up with the 5-minute windows
const row = (pid, ppid, name, { created = 100, cpuMs = 0, io = 0, ws = 0 } = {}) => `${pid};${ppid};${created};${cpuMs * 1e4};${io};${ws};${name}`;
const table = (...rows) => rows.join('\n');

// ---------------------------------------------------------------------------
// Sorting processes into kinds (host-sample.js attribute / kindOf).
// ---------------------------------------------------------------------------

test('AC3: a process is sorted by its nearest Beadweaver ancestor: slot holder = test, claude = session, dolt/bd = store, Code = cockpit', () => {
  const text = table(
    row(1, 0, 'explorer.exe', { created: 1 }),
    row(10, 1, 'Code.exe', { created: 2 }),
    row(11, 10, 'node.exe', { created: 3 }), // extension host: cockpit
    row(12, 11, 'bd.exe', { created: 4 }), // the extension's bd call: store
    row(20, 10, 'claude.exe', { created: 5 }),
    row(21, 20, 'git.exe', { created: 6 }), // a session's own git: session
    row(22, 20, 'node.exe', { created: 7 }), // test-slot.js, holding a slot
    row(23, 22, 'node.exe', { created: 8 }), // the test it runs
    row(24, 23, 'Code.exe', { created: 9 }), // the downloaded test VS Code, under a claude session and Code: still a test
    row(30, 1, 'dolt.exe', { created: 10 }),
    row(40, 1, 'chrome.exe', { created: 11 }),
  );
  const { kinds } = attribute(text, { prev: null, slotPids: [22] });
  assert.deepStrictEqual(Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, v.count])), { test: 3, session: 2, store: 2, cockpit: 2, other: 2 });
});

test('AC3: a pid that was reused is not a parent, and a name is never read from a command line', () => {
  // Process 11 claims parent 10, but 10 was created after it: a reused pid, so 11 is nobody's child.
  const text = table(row(10, 1, 'claude.exe', { created: 50 }), row(11, 10, 'node.exe', { created: 5 }));
  const rows = text.split('\n');
  assert.ok(rows.every((r) => r.split(';').length === 7), 'seven fields: no command line among them');
  const { kinds } = attribute(text, { prev: null, slotPids: [] });
  assert.strictEqual(kinds.session.count, 1);
  assert.strictEqual(kinds.other.count, 1);
  assert.strictEqual(typeof kindOf, 'function');
});

test('AC2: cpu and I/O are what a kind used since the last sample; a new process counts all it has used; idle is not work', () => {
  const before = attribute(table(row(20, 1, 'claude.exe', { created: 5, cpuMs: 1000, io: 100 })), { prev: null }).next;
  const { kinds } = attribute(
    table(row(0, 0, 'System Idle Process', { created: 0, cpuMs: 9_999_999 }), row(20, 1, 'claude.exe', { created: 5, cpuMs: 1600, io: 400, ws: 7 }), row(21, 20, 'git.exe', { created: 6, cpuMs: 50, io: 20 })),
    { prev: before },
  );
  assert.strictEqual(kinds.session.cpuMs, 650, '600 more for claude, 50 for the git that started in between');
  assert.strictEqual(kinds.session.ioBytes, 320);
  assert.strictEqual(kinds.other.cpuMs, 0, 'System Idle Process is left out');
});

test('AC2: parseSample carries kinds only once it has a previous sample to take a delta from, and never the process names', () => {
  const state = { prev: null, atMs: 0 };
  const line = (cpuMs) => JSON.stringify({ cpu: [{ name: '_Total', pct: 10 }, { name: '0', pct: 10 }, { name: '1', pct: 10 }], samplerCpuMs: 300, pt: table(row(20, 1, 'claude.exe', { created: 5, cpuMs })) });
  const first = parseSample(line(1000), { now: new Date('2026-12-09T18:00:00Z'), load: state });
  assert.strictEqual(first.kinds, null);
  assert.strictEqual(first.cores, 2);
  const second = parseSample(line(1500), { now: new Date('2026-12-09T18:00:15Z'), load: state });
  assert.strictEqual(second.intervalMs, 15000);
  assert.strictEqual(second.kinds.session.cpuMs, 500);
  assert.deepStrictEqual(second.sampler, { psCpuMs: 300 });
  assert.doesNotMatch(JSON.stringify(second), /claude\.exe|;5;/);
});

// ---------------------------------------------------------------------------
// The report (load.js).
// ---------------------------------------------------------------------------

/** One sample, 15 s after the last: `kinds` is `{kind: cpuMs}` (and io/ws derived), the rest the machine's. */
function sample(atMs, kindCpu, { cpuTotalPct = 20, availableBytes = 16 * GB, diskQueueLength = 0, claude = 3, slots = [], psCpuMs, nodeCpuMs } = {}) {
  const kinds = Object.fromEntries(['test', 'session', 'store', 'cockpit', 'other'].map((k) => [k, { cpuMs: kindCpu[k] || 0, ioBytes: (kindCpu[k] || 0) * 1000, workingSetBytes: (kindCpu[k] ? 2 : 0) * GB, count: kindCpu[k] ? 4 : 0 }]));
  return {
    at: new Date(atMs).toISOString(),
    availableBytes,
    cpuTotalPct,
    diskQueueLength,
    cores: 10,
    intervalMs: 15000,
    kinds,
    processes: { claude: { count: claude, workingSetBytes: 1 }, Code: { count: 1, workingSetBytes: 1 }, node: { count: 1, workingSetBytes: 1 } },
    testSlots: slots.map((worktree) => ({ pid: 1, at: new Date(atMs).toISOString(), worktree })),
    ...(psCpuMs === undefined ? {} : { sampler: { psCpuMs, nodeCpuMs } }),
    gaps: [],
  };
}

/** An hour with a little of each kind, and a quiet machine. */
function quietHour() {
  const out = [];
  for (let i = 0; i < 240; i++) out.push(sample(T0 + i * 15000, { test: 300, session: 600, store: 90, cockpit: 450, other: 1500 }, { psCpuMs: 400 + i * 20, nodeCpuMs: 50 + i * 5 }));
  return out;
}

test('AC3: the report gives test runs, agent sessions, bead store writes and the cockpit a row each, with their own numbers', () => {
  const text = load.report(quietHour(), { tz: 'UTC', label: 'fixture' });
  const rowOf = (name) => text.split('\n').find((l) => l.trimStart().startsWith(name));
  for (const name of ['test runs', 'agent sessions', 'bead store', 'cockpit (VS Code)', 'everything else']) assert.ok(rowOf(name), `a row for ${name}`);
  const t = load.totals(quietHour());
  assert.deepStrictEqual([t.byKind.test.cpuSeconds, t.byKind.session.cpuSeconds, t.byKind.store.cpuSeconds, t.byKind.cockpit.cpuSeconds].map((v) => Math.round(v * 100) / 100), [72, 144, 21.6, 108]);
  assert.match(rowOf('agent sessions'), /0\.04/, 'avg cores: 144 cpu-seconds over 3600 s');
  assert.match(text, /Beadweaver's own four kinds: \d+% of the machine's processor time/);
});

test('AC4: one overloaded period is named with its time, why, and what was running', () => {
  const samples = quietHour();
  // 18:20-18:30: the machine is flat out; tests dominate, two beads hold slots, 6 claude processes.
  for (const s of samples) {
    const t = Date.parse(s.at);
    if (t >= T0 + 20 * 60000 && t < T0 + 30 * 60000) {
      s.cpuTotalPct = 96;
      s.availableBytes = 1 * GB;
      s.kinds.test.cpuMs = 9000;
      s.kinds.test.count = 40;
      s.processes.claude.count = 6;
      s.testSlots = [{ pid: 1, at: s.at, worktree: 'bw-aaaa' }, { pid: 2, at: s.at, worktree: 'bw-bbbb' }];
    }
  }
  const { overloaded } = load.periods(load.windows(samples));
  assert.strictEqual(overloaded.length, 1, 'two adjacent overloaded windows are one period');
  const p = overloaded[0];
  assert.strictEqual(p.startMs, T0 + 20 * 60000);
  assert.strictEqual(p.endMs, T0 + 30 * 60000);
  assert.deepStrictEqual(p.beads, ['bw-aaaa', 'bw-bbbb']);
  assert.strictEqual(p.claude, 6);
  assert.strictEqual(p.testHosts, 40);
  const text = load.report(samples, { tz: 'UTC', label: 'fixture' });
  assert.match(text, /Overloaded periods/);
  assert.match(text, /Dec 9, 18:20 - Dec 9, 18:30 \(10 min\): cpu 96%, 1\.0 GB memory free/);
  assert.match(text, /processor went to test runs \d+%/);
  assert.match(text, /6 claude process\(es\), 40 test process\(es\), test slots held for bw-aaaa, bw-bbbb/);
});

test('AC4: with no overloaded period the report says so and names the busiest windows instead', () => {
  const samples = quietHour();
  for (const s of samples) if (Date.parse(s.at) >= T0 + 40 * 60000 && Date.parse(s.at) < T0 + 45 * 60000) s.cpuTotalPct = 60;
  const text = load.report(samples, { tz: 'UTC', label: 'fixture' });
  assert.match(text, /No overloaded period\. Busiest windows:/);
  assert.match(text, /Dec 9, 18:40 - Dec 9, 18:45 \(5 min\): mean cpu 60%/);
});

test('AC3: samples with no by-kind figures are counted, not split; an empty range says the collector may be off', () => {
  const old = [{ at: new Date(T0).toISOString(), cpuTotalPct: 5, availableBytes: 1, processes: {}, testSlots: [], gaps: [] }];
  assert.match(load.report(old, { tz: 'UTC' }), /none with by-kind figures/);
  assert.match(load.report([], { tz: 'UTC' }), /no machine samples/);
});

test('AC5: the sampler\'s own cost is reported from the samples (powershell plus collector cpu over the span)', () => {
  const cost = load.samplerCost(quietHour());
  assert.strictEqual(cost.ps, 239 * 20);
  assert.strictEqual(cost.node, 239 * 5);
  const text = load.report(quietHour(), { tz: 'UTC' });
  assert.match(text, /The sampler's own cost: 6\.0 cpu-seconds over 60 min \(PowerShell 4\.8 s, collector 1\.2 s\) = 0\.17% of one core, 0\.017% of the machine/);
});

test('AC2: the command prints the report for a day of recorded samples, and only that day', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-load-'));
  try {
    const dir = path.join(home, 'metrics', 'host');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '2026-12-09.jsonl'), quietHour().map((s) => JSON.stringify(s)).join('\n') + '\n');
    const other = quietHour().map((s) => ({ ...s, at: new Date(Date.parse(s.at) + 3 * 86_400_000).toISOString() }));
    fs.writeFileSync(path.join(dir, '2026-12-12.jsonl'), other.map((s) => JSON.stringify(s)).join('\n') + '\n');
    const r = spawnSync(process.execPath, [path.join(__dirname, 'load.js'), '--day', '2026-12-09', '--home', home, '--tz', 'UTC'], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /Load by kind of work, 2026-12-09/);
    assert.match(r.stdout, /240 sample\(s\) covering 1\.0 h/);
    assert.match(r.stdout, /agent sessions/);
    assert.strictEqual(load.dayStartMs('2026-12-09', 'UTC'), Date.parse('2026-12-09T00:00:00Z'));
    assert.strictEqual(load.dayStartMs('2026-12-09', 'America/Los_Angeles'), Date.parse('2026-12-09T08:00:00Z'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
