'use strict';
// Run: node --test scripts/metrics/host.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const host = require('./host.js');
const alerts = require('./alerts.js');

const FIXTURES = path.join(__dirname, 'fixtures', 'host');
const ISSUES = path.join(FIXTURES, 'issues.jsonl');
const NOW = new Date('2026-10-24T12:00:00.000Z');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bw-host-'));
}

/** A transcript whose first lines carry no timestamp (as Claude Code's do), then timestamped lines. */
function transcript(file, stamps) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lines = [{ type: 'last-prompt' }, { type: 'mode', mode: 'normal' }, ...stamps.map((t) => ({ type: 'user', timestamp: t }))];
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
}

/** A projects dir laid out like ~/.claude/projects for a repo at `repo`. */
function projectsFor(repo) {
  const projects = tmpDir();
  const s = path.resolve(repo).replace(/[^A-Za-z0-9]/g, '-');
  const wt = (id) => path.join(projects, `${s}--beads-worktrees-${id.replace(/[^A-Za-z0-9]/g, '-')}`);
  transcript(path.join(projects, s, 'main.jsonl'), ['2026-10-24T09:00:00.000Z', '2026-10-24T11:00:00.000Z']);
  transcript(path.join(wt('bw-aaaa'), 'a1.jsonl'), ['2026-10-24T10:00:04.000Z', '2026-10-24T10:45:00.000Z']);
  transcript(path.join(wt('bw-aaaa'), 'a2.jsonl'), ['2026-10-24T10:20:00.000Z', '2026-10-24T10:21:00.000Z']); // a resume: no start of its own
  transcript(path.join(wt('bw-bbbb'), 'b1.jsonl'), ['2026-10-24T10:30:10.000Z', '2026-10-24T10:40:00.000Z']);
  transcript(path.join(wt('bw-cccc'), 'c1.jsonl'), ['2026-10-24T10:10:05.000Z']); // manual: never slung
  transcript(path.join(wt('bw-dddd'), 'd1.jsonl'), ['2026-10-24T09:00:00.000Z']); // 2h after its sling: not a launch
  transcript(path.join(wt('bw-dddd.1'), 'd11.jsonl'), ['2026-10-24T07:00:01.000Z']); // bw-dddd's slug is a prefix of this one
  transcript(path.join(projects, 'C--elsewhere', 'x.jsonl'), ['2026-10-24T10:00:00.000Z']); // another repo
  return projects;
}

const SAMPLE = (at, availGb) => ({ at, availableBytes: availGb * 1024 ** 3, committedBytes: 1, commitLimitBytes: 2, cpuMaxCorePct: 90, cpuTotalPct: 40, diskQueueLength: 0, processes: { claude: { count: 2, workingSetBytes: 1 }, Code: { count: 1, workingSetBytes: 1 }, node: { count: 3, workingSetBytes: 1 } }, testSlots: [], gaps: [] });

test('AC3: launch latency runs from the sling (or a later Starting session step) to the first line of the bead transcript', () => {
  const repo = path.join(os.tmpdir(), 'bw-host-repo');
  const projects = projectsFor(repo);
  try {
    const issues = fs.readFileSync(ISSUES, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const ls = host.launches(host.launchStarts(issues), host.readTranscripts(projects, repo, new Set(issues.map((i) => i.id))));
    assert.deepStrictEqual(
      ls.map((l) => [l.beadId, l.session, l.source, l.latencyMs, l.concurrent]),
      [
        ['bw-aaaa', 'a1', 'sling', 4000, 1], // the main checkout's session was open
        ['bw-bbbb', 'b1', 'step', 10_000, 2], // queued at 08:00: its launch is the 10:30 step, not 2.5h of queue wait
      ],
    );
  } finally {
    fs.rmSync(projects, { recursive: true, force: true });
  }
});

test('AC3: each launch joins the machine sample nearest its start, within a minute', () => {
  const samples = [SAMPLE('2026-10-24T09:58:00.000Z', 20), SAMPLE('2026-10-24T10:00:10.000Z', 8), SAMPLE('2026-10-24T10:32:00.000Z', 4)];
  const joined = host.joinSamples(
    [
      { beadId: 'a', startAt: '2026-10-24T10:00:00.000Z', latencyMs: 1 },
      { beadId: 'b', startAt: '2026-10-24T10:30:00.000Z', latencyMs: 1 },
    ],
    samples,
  );
  assert.strictEqual(joined[0].sample.at, '2026-10-24T10:00:10.000Z');
  assert.strictEqual(joined[1].sample, null, 'the nearest sample is 2 minutes off: no join');
});

test('AC3: the summary gives median and p95 latency by concurrent session count', () => {
  const ls = [];
  const add = (concurrent, secs) => secs.forEach((s, i) => ls.push({ beadId: `bw-${concurrent}-${i}`, startAt: `2026-10-24T10:0${i}:00.000Z`, latencyMs: s * 1000, concurrent, sample: null }));
  add(0, [2, 3, 4]);
  add(3, [5, 6, 7, 8, 30]);
  const { text } = host.summary({ samples: [], launches: ls, now: NOW });
  assert.match(text, /launch latency, last 14 days: 8 launch\(es\), 0 joined/);
  assert.match(text, /^ {2}0 +3 +3\.0s +4\.0s/m);
  assert.match(text, /^ {2}3 +5 +7\.0s +30\.0s/m);
  assert.match(text, /^ {2}all +8 +5\.0s +30\.0s/m);
  assert.match(text, /slowest: bw-3-4 30\.0s/);
});

test('AC4: --summary prints 30 lines or fewer, however many samples, launches and buckets', () => {
  const samples = Array.from({ length: 5000 }, (_, i) => SAMPLE(new Date(NOW.getTime() - i * 15_000).toISOString(), 10 + (i % 7)));
  const ls = Array.from({ length: 2000 }, (_, i) => ({ beadId: `bw-${i}`, startAt: new Date(NOW.getTime() - i * 60_000).toISOString(), latencyMs: 1000 + i, concurrent: i % 40, sample: i % 2 ? samples[i] : null }));
  const thresholds = { 'host.available_memory_min_mb': { min: 1 }, 'host.launch_p95_s': { max: 1 }, 'disk.free_pct': { min: 10 } };
  const { text } = host.summary({ samples: samples.reverse(), launches: ls, now: NOW, thresholds });
  const lines = text.trimEnd().split('\n');
  assert.ok(lines.length <= 30, `${lines.length} lines`);
  assert.match(text, /^ {2}15\+ /m);
  assert.match(text, /p95 launch latency \(s\) \(last 14d\): BREACH/);
});

test('AC4: --summary itself (the CLI) prints 30 lines or fewer', () => {
  const { spawnSync } = require('node:child_process');
  const home = tmpDir();
  const repo = path.join(os.tmpdir(), 'bw-host-repo');
  const projects = projectsFor(repo);
  try {
    fs.mkdirSync(path.join(home, 'metrics', 'host'), { recursive: true });
    fs.writeFileSync(path.join(home, 'metrics', 'host', '2026-10-24.jsonl'), [SAMPLE('2026-10-24T10:00:10.000Z', 8), SAMPLE('2026-10-24T10:00:25.000Z', 9)].map((s) => JSON.stringify(s)).join('\n') + '\n');
    const r = spawnSync(process.execPath, [path.join(__dirname, 'host.js'), '--summary', '--home', home, '--repo', repo, '--projects', projects, '--issues', ISSUES, '--now', NOW.toISOString()], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    const lines = r.stdout.trimEnd().split('\n');
    assert.ok(lines.length <= 30, `${lines.length} lines`);
    assert.match(r.stdout, /machine samples: 2/);
    assert.match(r.stdout, /launch latency, last 14 days: 2 launch\(es\), 1 joined/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(projects, { recursive: true, force: true });
  }
});

test('AC4: thresholds.json has a minimum available memory and a maximum p95 launch latency, each with a reason', () => {
  const t = alerts.loadThresholds();
  assert.strictEqual(typeof t['host.available_memory_min_mb'].min, 'number');
  assert.ok(t['host.available_memory_min_mb'].reason.length > 20);
  assert.strictEqual(typeof t['host.launch_p95_s'].max, 'number');
  assert.ok(t['host.launch_p95_s'].reason.length > 20);
  const keys = host.alertMetrics({ samples: [], launches: [], now: NOW }).map((m) => m.key);
  assert.deepStrictEqual(keys, ['host.available_memory_min_mb', 'host.launch_p95_s'], 'the keys the summary evaluates are the ones thresholds.json names');
});

test('AC4: a breach reaches breaches.json, leaving other families\' breaches in place', () => {
  const home = tmpDir();
  try {
    alerts.writeBreaches(home, '2026-10-24T00:00:00.000Z', [{ metric: 'disk.free_pct', value: 5, threshold: { min: 10 } }]);
    const samples = [SAMPLE('2026-10-24T11:00:00.000Z', 1)]; // 1 GB available
    const ls = [{ beadId: 'a', startAt: '2026-10-24T11:00:00.000Z', latencyMs: 90_000, concurrent: 0, sample: null }];
    const thresholds = { 'host.available_memory_min_mb': { min: 2048 }, 'host.launch_p95_s': { max: 30 } };
    const { metrics, breaches } = host.summary({ samples, launches: ls, now: NOW, thresholds });
    host.writeBreaches(home, metrics, breaches);
    const written = JSON.parse(fs.readFileSync(alerts.breachesPath(home), 'utf8'));
    assert.deepStrictEqual(written.breaches.map((b) => [b.metric, b.value]).sort(), [
      ['disk.free_pct', 5],
      ['host.available_memory_min_mb', 1024],
      ['host.launch_p95_s', 90],
    ]);
    // A later clean run clears only the host keys.
    const clean = host.summary({ samples: [SAMPLE('2026-10-24T11:30:00.000Z', 16)], launches: [], now: NOW, thresholds });
    host.writeBreaches(home, clean.metrics, clean.breaches);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(alerts.breachesPath(home), 'utf8')).breaches.map((b) => b.metric), ['disk.free_pct']);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('no samples in the window or no launches is a gap, not a pass', () => {
  const metrics = host.alertMetrics({ samples: [SAMPLE('2026-10-20T00:00:00.000Z', 1)], launches: [], now: NOW });
  assert.deepStrictEqual(metrics.map((m) => m.value), [null, null]);
  assert.ok(metrics.every((m) => m.gap));
});

test('bw-erfe AC2: with no sample written in 24 hours, the session-start alert says so', () => {
  const { spawnSync } = require('node:child_process');
  const home = tmpDir();
  try {
    const alert = () => spawnSync(process.execPath, [path.join(__dirname, 'session-alert.js')], { encoding: 'utf8', env: { ...process.env, BEADWEAVER_HOME: home } });
    const absent = alert();
    assert.strictEqual(absent.status, 0, absent.stderr);
    if (process.platform !== 'win32') return assert.strictEqual(absent.stdout, '', 'no collector off Windows, nothing to report');
    assert.match(absent.stdout, /^NO HOST SAMPLES in the last 24 hours \(none on record\)/);
    const at = new Date().toISOString();
    fs.mkdirSync(path.join(home, 'metrics', 'host'), { recursive: true });
    fs.writeFileSync(path.join(home, 'metrics', 'host', `${at.slice(0, 10)}.jsonl`), JSON.stringify(SAMPLE(at, 8)) + '\n');
    assert.strictEqual(alert().stdout, '');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('readSamples reads every day file in order and skips a torn last line', () => {
  const dir = tmpDir();
  try {
    fs.writeFileSync(path.join(dir, '2026-10-24.jsonl'), JSON.stringify(SAMPLE('2026-10-24T23:59:50.000Z', 1)) + '\n');
    fs.writeFileSync(path.join(dir, '2026-10-25.jsonl'), JSON.stringify(SAMPLE('2026-10-25T00:00:05.000Z', 1)) + '\n{"at":"2026-10-25T00:0');
    fs.writeFileSync(path.join(dir, 'collector.pid'), '{"pid":1}');
    assert.deepStrictEqual(host.readSamples(dir).map((s) => s.at), ['2026-10-24T23:59:50.000Z', '2026-10-25T00:00:05.000Z']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
