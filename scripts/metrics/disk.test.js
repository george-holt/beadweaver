'use strict';
// Run: node --test scripts/metrics/disk.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  walkBytes,
  sizeOf,
  freeSpace,
  locations,
  measureLocation,
  worktreeBreakdown,
  report,
  alertMetrics,
  fmtBytes,
  render,
} = require('./disk.js');

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
function rm(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}
function writeFile(p, bytes) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, 'x'.repeat(bytes));
}
/** A directory link (Windows junction, POSIX symlink) -- `false` if this sandbox can't make one
 * (some CI/container setups deny symlinks to an unprivileged user even on POSIX), so a test can
 * skip its own assertion rather than fail on an unrelated permission wall. */
function tryLink(target, linkPath) {
  try {
    fs.symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch {
    return false;
  }
}

// --- AC1: a fixture tree -- links are not followed or double-counted. -----------------------------

test('walkBytes: sums real files recursively, skipping a link without following or counting it', () => {
  const root = tmpDir('bw-disk-walk-');
  try {
    writeFile(path.join(root, 'a', 'f1.txt'), 10);
    writeFile(path.join(root, 'a', 'b', 'f2.txt'), 20);
    writeFile(path.join(root, 'other', 'f3.txt'), 999); // link target -- must not be added into `a`'s total
    const linked = tryLink(path.join(root, 'other'), path.join(root, 'a', 'link-to-other'));

    const { bytes, error } = walkBytes(path.join(root, 'a'));
    assert.equal(error, null);
    assert.equal(bytes, 30, 'the link (if this sandbox could make one) contributes nothing to the total');
    if (!linked) return; // nothing more to assert about the link itself
  } finally {
    rm(root);
  }
});

test('sizeOf: the platform-chosen path (robocopy on Windows, the plain walk elsewhere) agrees with walkBytes', () => {
  const root = tmpDir('bw-disk-sizeof-');
  try {
    writeFile(path.join(root, 'keep', 'f.txt'), 11);
    writeFile(path.join(root, 'linked-target', 'g.txt'), 500);
    tryLink(path.join(root, 'linked-target'), path.join(root, 'keep', 'link'));

    const viaWalk = walkBytes(path.join(root, 'keep'));
    const viaSizeOf = sizeOf(path.join(root, 'keep'));
    assert.equal(viaSizeOf.bytes, viaWalk.bytes);
    assert.equal(viaSizeOf.bytes, 11);
  } finally {
    rm(root);
  }
});

test('walkBytes: a missing directory is a gap, not a zero', () => {
  const { bytes, error } = walkBytes(path.join(os.tmpdir(), 'bw-disk-does-not-exist-xyz'));
  assert.equal(bytes, null);
  assert.ok(error);
});

// --- Locations and measureLocation: size, count, definition, gap. ---------------------------------

test('measureLocation (single): size and count for an existing directory, with its definition', () => {
  const root = tmpDir('bw-disk-single-');
  try {
    writeFile(path.join(root, 'venv', 'f.txt'), 42);
    const loc = { key: 'x', label: 'x', kind: 'single', dir: path.join(root, 'venv'), definition: 'a thing' };
    const m = measureLocation(loc);
    assert.equal(m.bytes, 42);
    assert.equal(m.count, 1);
    assert.equal(m.gap, null);
    assert.equal(m.definition, 'a thing');
  } finally {
    rm(root);
  }
});

test('measureLocation (single): a missing directory is a gap, count 0, bytes null', () => {
  const root = tmpDir('bw-disk-single-missing-');
  try {
    const loc = { key: 'x', label: 'x', kind: 'single', dir: path.join(root, 'nope'), definition: 'a thing' };
    const m = measureLocation(loc);
    assert.equal(m.bytes, null);
    assert.equal(m.count, 0);
    assert.ok(m.gap);
  } finally {
    rm(root);
  }
});

test('measureLocation (glob): sums and counts only the matching entries', () => {
  const root = tmpDir('bw-disk-glob-');
  try {
    writeFile(path.join(root, 'bw-aaa', 'f.txt'), 10);
    writeFile(path.join(root, 'bw-bbb', 'f.txt'), 20);
    writeFile(path.join(root, 'notbw', 'f.txt'), 1000); // must not match
    const loc = { key: 'x', label: 'x', kind: 'glob', dir: root, match: (n) => n.startsWith('bw-'), definition: 'a thing' };
    const m = measureLocation(loc);
    assert.equal(m.bytes, 30);
    assert.equal(m.count, 2);
    assert.equal(m.gap, null);
    assert.deepEqual(m.items.map((i) => i.name).sort(), ['bw-aaa', 'bw-bbb']);
  } finally {
    rm(root);
  }
});

test('measureLocation (glob): a missing parent directory is a gap, count null', () => {
  const root = tmpDir('bw-disk-glob-missing-');
  try {
    const loc = { key: 'x', label: 'x', kind: 'glob', dir: path.join(root, 'nope'), match: () => true, definition: 'a thing' };
    const m = measureLocation(loc);
    assert.equal(m.bytes, null);
    assert.equal(m.count, null);
    assert.ok(m.gap);
  } finally {
    rm(root);
  }
});

test('locations(): every location from the description is present, each with a definition', () => {
  const root = tmpDir('bw-disk-locs-');
  try {
    const locs = locations({ repoRoot: path.join(root, 'repo'), home: path.join(root, 'home'), tmp: path.join(root, 'tmp'), demoDir: path.join(root, 'bw-demo'), claudeHome: path.join(root, 'claudehome') });
    const keys = locs.map((l) => l.key).sort();
    assert.deepEqual(keys, ['bw_demo', 'claude_projects', 'docs_demos', 'git', 'node_modules', 'temp_bw', 'temp_claude', 'tts_venv', 'vscode_test', 'vscode_test_cache', 'worktrees'].sort());
    for (const l of locs) assert.ok(l.definition && l.definition.length > 0, `${l.key} needs a definition`);
  } finally {
    rm(root);
  }
});

// --- AC2: worktrees split by bead status, and the 24h leak list. -----------------------------------

test('worktreeBreakdown: groups by bead status, "no bead" for an unmatched worktree', () => {
  const items = [
    { name: 'bw-aaaa', bytes: 10 },
    { name: 'bw-bbbb', bytes: 20 },
    { name: 'bw-cccc', bytes: 30 },
    { name: 'bw-eeee', bytes: 40 }, // no bead
  ];
  const beadsById = new Map([
    ['bw-aaaa', { status: 'in_progress', closed_at: null }],
    ['bw-bbbb', { status: 'open', closed_at: null }],
    ['bw-cccc', { status: 'closed', closed_at: new Date().toISOString() }], // just closed -- not a leak yet
  ]);
  const { byStatus, leaks } = worktreeBreakdown(items, beadsById, Date.now());
  assert.deepEqual(byStatus.in_progress, { count: 1, bytes: 10 });
  assert.deepEqual(byStatus.open, { count: 1, bytes: 20 });
  assert.deepEqual(byStatus.closed, { count: 1, bytes: 30 });
  assert.deepEqual(byStatus['no bead'], { count: 1, bytes: 40 });
  assert.deepEqual(leaks, []);
});

test('worktreeBreakdown: a closed-bead worktree past 24h is a leak; one closed an hour ago is not', () => {
  const now = Date.parse('2026-10-20T12:00:00.000Z');
  const items = [
    { name: 'bw-old', bytes: 1 },
    { name: 'bw-fresh', bytes: 1 },
  ];
  const beadsById = new Map([
    ['bw-old', { status: 'closed', closed_at: '2026-10-19T00:00:00.000Z' }], // 36h ago
    ['bw-fresh', { status: 'closed', closed_at: '2026-10-20T11:00:00.000Z' }], // 1h ago
  ]);
  const { leaks } = worktreeBreakdown(items, beadsById, now);
  assert.deepEqual(leaks, ['bw-old']);
});

test('worktreeBreakdown: deferred and blocked beads are their own status groups', () => {
  const items = [{ name: 'bw-d', bytes: 1 }, { name: 'bw-b', bytes: 1 }];
  const beadsById = new Map([
    ['bw-d', { status: 'deferred', closed_at: null }],
    ['bw-b', { status: 'blocked', closed_at: null }],
  ]);
  const { byStatus } = worktreeBreakdown(items, beadsById, Date.now());
  assert.equal(byStatus.deferred.count, 1);
  assert.equal(byStatus.blocked.count, 1);
});

// --- report(): the whole thing wired together over a fixture tree. ---------------------------------

function buildFixtureRepo(root) {
  const repoRoot = path.join(root, 'repo');
  const home = path.join(root, 'home');
  const tmp = path.join(root, 'tmp');
  const claudeHome = path.join(root, 'claudehome');
  const demoDir = path.join(root, 'bw-demo');

  writeFile(path.join(repoRoot, '.beads', 'worktrees', 'bw-aaaa', 'f.txt'), 100);
  writeFile(path.join(repoRoot, '.beads', 'worktrees', 'bw-closed-old', 'f.txt'), 200);
  writeFile(path.join(repoRoot, 'node_modules', 'pkg', 'f.txt'), 50);
  writeFile(path.join(repoRoot, '.git', 'objects', 'f.txt'), 60);
  writeFile(path.join(tmp, 'bw-leftover1', 'f.txt'), 5);
  writeFile(path.join(tmp, 'bw-leftover2', 'f.txt'), 7);
  writeFile(path.join(home, 'tts-venv', 'f.txt'), 9);
  writeFile(path.join(claudeHome, '.claude', 'projects', 'proj1', 'f.jsonl'), 3);
  return { repoRoot, home, tmp, claudeHome, demoDir };
}

test('report(): wires locations, the worktree breakdown and free space together', () => {
  const root = tmpDir('bw-disk-report-');
  try {
    const ctx = buildFixtureRepo(root);
    const beadsById = new Map([
      ['bw-aaaa', { status: 'in_progress', closed_at: null }],
      ['bw-closed-old', { status: 'closed', closed_at: '2000-01-01T00:00:00.000Z' }],
    ]);
    const data = report({ ...ctx, beadsById, now: Date.now() });

    const byKey = new Map(data.locations.map((l) => [l.key, l]));
    assert.equal(byKey.get('temp_bw').bytes, 12);
    assert.equal(byKey.get('temp_bw').count, 2);
    assert.equal(byKey.get('worktrees').bytes, 300);
    assert.equal(byKey.get('worktrees').count, 2);
    assert.equal(byKey.get('node_modules').bytes, 50);
    assert.equal(byKey.get('git').bytes, 60);
    assert.equal(byKey.get('tts_venv').bytes, 9);
    assert.equal(byKey.get('claude_projects').bytes, 3);
    assert.ok(byKey.get('bw_demo').gap, 'the sibling demo workspace does not exist in this fixture');

    assert.deepEqual(data.worktrees.leaks, ['bw-closed-old']);
    assert.equal(data.worktrees.byStatus.in_progress.count, 1);

    assert.ok(typeof data.free.freePct === 'number' || data.free.error, 'free space is either a number or an explained gap');
  } finally {
    rm(root);
  }
});

test('render(): prints free space, every location with its definition, and a gap line for a missing one', () => {
  const root = tmpDir('bw-disk-render-');
  try {
    const ctx = buildFixtureRepo(root);
    const beadsById = new Map([['bw-aaaa', { status: 'in_progress', closed_at: null }]]);
    const data = report({ ...ctx, beadsById });
    const text = render(data);
    assert.match(text, /free space:/);
    assert.match(text, /bead worktrees:/);
    assert.match(text, /definition: one folder per bead branch/);
    assert.match(text, /bw-demo:/);
    assert.match(text, /gap:.*does not exist/);
    assert.match(text, /in_progress: 1/);
  } finally {
    rm(root);
  }
});

// --- AC3: alert metrics in alerts.js's own shape. ---------------------------------------------------

test('alertMetrics(): disk.free_pct, disk.leaked_worktrees and disk.temp_bw_bytes, in the alerts shape', () => {
  const root = tmpDir('bw-disk-alertmetrics-');
  try {
    const ctx = buildFixtureRepo(root);
    const beadsById = new Map([['bw-closed-old', { status: 'closed', closed_at: '2000-01-01T00:00:00.000Z' }]]);
    const data = report({ ...ctx, beadsById });
    const metrics = alertMetrics(data, new Date('2026-10-20T12:00:00.000Z'));
    const byKey = new Map(metrics.map((m) => [m.key, m]));
    assert.equal(byKey.get('disk.leaked_worktrees').value, 1);
    assert.equal(byKey.get('disk.temp_bw_bytes').value, 12);
    assert.equal(byKey.get('disk.free_pct').window, '2026-10-20');
    for (const m of metrics) assert.ok(m.label, `${m.key} needs a label`);
  } finally {
    rm(root);
  }
});

test('fmtBytes: human-readable, "unknown" for null', () => {
  assert.equal(fmtBytes(null), 'unknown');
  assert.equal(fmtBytes(0), '0 B');
  assert.equal(fmtBytes(1536), '1.5 KB');
});

test('freeSpace: a real path returns either numbers or an explained gap', () => {
  const r = freeSpace(os.tmpdir());
  if (r.error) {
    assert.equal(r.totalBytes, null);
  } else {
    assert.ok(r.totalBytes > 0);
    assert.ok(r.freeBytes >= 0);
    assert.ok(r.freePct >= 0 && r.freePct <= 100);
  }
});
