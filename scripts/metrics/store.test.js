'use strict';
// bw-wdyn: store.js reads commits, size and integrity-check seconds from a scratch Dolt store it creates, never writes
// to it, and bounds every dolt call by a timeout.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const store = require('./store.js');
const alerts = require('./alerts.js');

const hasDolt = spawnSync('dolt', ['version'], { encoding: 'utf8' }).status === 0;
const COMMITS = 4; // dolt init's own commit + 3 empty ones

/** Digest of every file's path, size and (small files) content, leaving out what even a read-only dolt call refreshes
 * (stats dir, *.idx caches) -- same rule as scripts/filter-bead-store.js. */
function fingerprint(dir) {
  const entries = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      const rel = path.relative(dir, p).split(path.sep).join('/');
      if (rel === '.dolt/stats' || rel.endsWith('.idx')) continue;
      if (e.isDirectory()) walk(p);
      else {
        const size = fs.statSync(p).size;
        entries.push(`${rel}|${size}|${size <= 65536 ? crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex') : ''}`);
      }
    }
  };
  walk(dir);
  return crypto.createHash('sha1').update(entries.join('\n')).digest('hex');
}

/** Windows can hold a just-exited dolt's files for a moment: retry, and never fail a test over cleanup. */
function cleanup(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch {
    /* a leftover temp folder is not a failure of what is under test */
  }
}

function scratchStore() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-store-test-'));
  const home = path.join(root, 'home');
  const repo = path.join(root, 'repo');
  const db = path.join(repo, '.beads', 'dolt', 'scratch');
  fs.mkdirSync(home);
  fs.mkdirSync(db, { recursive: true });
  const env = { ...process.env, DOLT_ROOT_PATH: home, HOME: home, USERPROFILE: home };
  const run = (args) => {
    const r = spawnSync('dolt', args, { cwd: db, env, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `dolt ${args.join(' ')}: ${r.stderr}`);
  };
  run(['config', '--global', '--add', 'user.name', 'T']);
  run(['config', '--global', '--add', 'user.email', 't@example.com']);
  run(['init']);
  for (let i = 1; i < COMMITS; i++) run(['commit', '--allow-empty', '-m', `c${i}`]);
  return { root, repo, db, env };
}

test('storeDir finds the database directory under .beads/dolt', { skip: !hasDolt }, () => {
  const s = scratchStore();
  try {
    assert.strictEqual(store.storeDir(s.repo), s.db);
    assert.strictEqual(store.storeDir(path.join(s.root, 'nowhere')), null);
  } finally {
    cleanup(s.root);
  }
});

test('storeDir prefers the database directory over a server root that also has a .dolt (bw-ejdw: the live layout)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-storedir-'));
  try {
    const base = path.join(root, '.beads', 'dolt');
    fs.mkdirSync(path.join(base, '.dolt'), { recursive: true });
    fs.mkdirSync(path.join(base, 'beadweaver', '.dolt'), { recursive: true });
    assert.strictEqual(store.storeDir(root), path.join(base, 'beadweaver'));
    // Embedded-style single database at the base still works.
    const only = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-storedir-'));
    fs.mkdirSync(path.join(only, '.beads', 'dolt', '.dolt'), { recursive: true });
    assert.strictEqual(store.storeDir(only), path.join(only, '.beads', 'dolt'));
    fs.rmSync(only, { recursive: true, force: true });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('collect reads commit count, size in MB and fsck seconds from a scratch store, and writes nothing', { skip: !hasDolt }, () => {
  const s = scratchStore();
  try {
    const before = fingerprint(s.db);
    const c = store.collect(s.db, { seconds: 60 });
    assert.deepStrictEqual(c.gaps, {});
    assert.strictEqual(c.commits, COMMITS);
    assert.ok(c.sizeMb > 0 && c.sizeMb < 50, `size ${c.sizeMb}`);
    assert.ok(typeof c.fsckSeconds === 'number' && c.fsckSeconds >= 0 && c.fsckSeconds < 60, `fsck ${c.fsckSeconds}`);
    assert.strictEqual(fingerprint(s.db), before, 'the store changed while the figures were collected');
  } finally {
    cleanup(s.root);
  }
});

test('a dolt call that outlives the timeout is cut off and reported as a gap, fsck as a lower bound', { skip: !hasDolt }, () => {
  const s = scratchStore();
  try {
    const t0 = Date.now();
    const c = store.collect(s.db, { seconds: 0.001 });
    assert.ok(Date.now() - t0 < 30000, 'collect was not bounded');
    assert.strictEqual(c.commits, null);
    assert.match(c.gaps[store.KEY_COMMITS], /did not finish within/);
    assert.strictEqual(c.fsckSeconds, 0.001);
    assert.match(c.gaps[store.KEY_FSCK], /lower bound/);
  } finally {
    cleanup(s.root);
  }
});

test('storeReport prints the three figures and flags a breach of a limit', { skip: !hasDolt }, () => {
  const s = scratchStore();
  try {
    const thresholds = { [store.KEY_COMMITS]: { max: COMMITS - 1, reason: 'test' }, [store.KEY_SIZE]: { max: 1000, reason: 'test' }, [store.KEY_FSCK]: { max: 1000, reason: 'test' } };
    const r = store.storeReport(s.db, thresholds, { seconds: 60 });
    assert.match(r.text, new RegExp(`commits: ${COMMITS}\\b`));
    assert.match(r.text, /size on disk: [\d.]+ MB/);
    assert.match(r.text, /integrity-check seconds: [\d.]+/);
    assert.deepStrictEqual(r.breaches.map((b) => b.metric), [store.KEY_COMMITS]);
  } finally {
    cleanup(s.root);
  }
});

test('report.js --store prints the figures for a scratch repo and records a breach in breaches.json', { skip: !hasDolt }, () => {
  const s = scratchStore();
  try {
    const bwHome = path.join(s.root, 'bwhome');
    const r = spawnSync(process.execPath, [path.join(__dirname, 'report.js'), '--store', s.repo], {
      encoding: 'utf8', timeout: 180000, env: { ...process.env, BEADWEAVER_HOME: bwHome, BW_STORE_TIMEOUT_S: '60' },
    });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`commits: ${COMMITS}\\b`));
    assert.match(r.stdout, /size on disk: [\d.]+ MB/);
    assert.match(r.stdout, /integrity-check seconds: [\d.]+/);
    const file = JSON.parse(fs.readFileSync(alerts.breachesPath(bwHome), 'utf8'));
    assert.ok(Array.isArray(file.breaches));
    assert.ok(!file.breaches.some((b) => b.metric === store.KEY_COMMITS), 'a four-commit store must not breach the commit limit');
  } finally {
    cleanup(s.root);
  }
});

test('with no store the report says so and the three metrics are gaps', () => {
  const r = store.storeReport(null, alerts.loadThresholds(), {});
  assert.match(r.text, /no Dolt store found/);
  assert.ok(r.metrics.every((m) => m.value === null && m.gap));
});

test('thresholds.json carries a limit for each figure', () => {
  const t = alerts.loadThresholds();
  for (const k of store.STORE_KEYS) assert.ok(t[k] && typeof t[k].max === 'number' && t[k].reason, k);
});
