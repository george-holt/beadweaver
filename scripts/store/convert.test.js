'use strict';

// bw-akng: the store conversion. A fake `bd` keeps the beads in memory and writes the same files the real one would,
// so the whole pipeline runs against a temp directory without a Dolt server.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const lib = require('./convert-lib');
const { convert, formatReport, Refused } = require('./convert');
const { measurementsOf } = require('../../kit/hooks/lib/journal-reader');

const PLACEMENT = {
  dx_rating: { home: 'journal' },
  dispatch_exit_code: { home: 'journal' },
  merged_commit: { home: 'bead' },
};

function bead(id, extra = {}) {
  return {
    id,
    title: `title ${id}`,
    status: 'closed',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-02-01T00:00:00Z',
    started_at: '2026-01-02T00:00:00Z',
    closed_at: '2026-01-03T00:00:00Z',
    labels: ['b', 'a'],
    dependencies: [{ issue_id: id, depends_on_id: 'bw-aaaa', type: 'blocks' }],
    comments: [{ author: 'George', text: 'hello', created_at: '2026-01-04T00:00:00Z' }],
    ...extra,
  };
}

const sample = () => [
  bead('bw-aaaa', { metadata: { merged_commit: 'abc', dx_rating: '4', dispatch_exit_code: '0' } }),
  bead('bw-bbbb', { metadata: { dispatch_exit_code: '1' } }),
  bead('bw-cccc'),
];

/** A fake bd over a temp repo dir: `.beads/dolt` is the store, the import becomes the new store's contents. */
function fixture(issues, { audit = [{ id: 1 }, { id: 2 }, { id: 3 }] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-convert-test-'));
  fs.mkdirSync(path.join(dir, '.beads', 'dolt'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.beads', 'dolt', 'data'), 'x'.repeat(5000));
  const state = { issues, calls: [], dropFirstComment: false };
  const deps = {
    bd(args) {
      state.calls.push(args[0]);
      if (args[0] === 'export') {
        fs.writeFileSync(args[args.indexOf('-o') + 1], lib.toJsonl(state.issues));
        return '';
      }
      if (args[0] === 'sql') return JSON.stringify(audit);
      if (args[0] === 'init') {
        assert.ok(!fs.existsSync(path.join(dir, '.beads', 'dolt')), 'the old store was archived before the new one was made');
        fs.mkdirSync(path.join(dir, '.beads', 'dolt'));
        fs.writeFileSync(path.join(dir, '.beads', 'dolt', 'data'), 'y'.repeat(100));
        return '';
      }
      if (args[0] === 'import') {
        state.issues = lib.parseJsonl(fs.readFileSync(args[1], 'utf8'));
        if (state.dropFirstComment) state.issues[0] = { ...state.issues[0], comments: [] };
        return '';
      }
      throw new Error(`unexpected bd ${args.join(' ')}`);
    },
    git: () => '',
    now: () => new Date('2026-11-18T00:00:00Z'),
    clock: (() => {
      let t = 0;
      return () => (t += 1500);
    })(),
  };
  return { dir, state, deps };
}

test('AC1: a rehearsal reports zero differences apart from the moved keys', () => {
  const f = fixture(sample());
  const r = convert({ mode: 'rehearse', dir: f.dir, placement: PLACEMENT, deps: f.deps });
  assert.deepEqual(r.differences, []);
  assert.equal(r.beads, 3);
  assert.equal(r.beadsAfter, 3);
  assert.deepEqual(f.state.issues.find((i) => i.id === 'bw-aaaa').metadata, { merged_commit: 'abc' });
  assert.equal(f.state.issues.find((i) => i.id === 'bw-bbbb').metadata, undefined);
});

test('AC1: compareExports finds a lost comment, a changed date, a missing bead and a dropped label', () => {
  const before = sample();
  const after = JSON.parse(JSON.stringify(before));
  after[0].comments = [];
  after[1].closed_at = '2027-01-01T00:00:00Z';
  after[2].labels = ['a'];
  const diffs = lib.compareExports(before, after.slice(0, 3), ['dx_rating', 'dispatch_exit_code']);
  assert.deepEqual(diffs.map((d) => `${d.id}:${d.field}`).sort(), ['bw-aaaa:comments', 'bw-bbbb:closed_at', 'bw-cccc:labels']);
  assert.equal(lib.compareExports(before, after.slice(0, 2), []).some((d) => d.field === 'bead'), true);
});

test('AC1: a rehearsal that loses data reports it', () => {
  const f = fixture(sample());
  f.state.dropFirstComment = true;
  const r = convert({ mode: 'rehearse', dir: f.dir, placement: PLACEMENT, deps: f.deps });
  assert.equal(r.differences.length, 1);
  assert.match(formatReport(r), /DIFFERENCES: 1/);
});

test('AC2: one journal record per moved value and an archive of the audit table, both counted', () => {
  const f = fixture(sample());
  const r = convert({ mode: 'rehearse', dir: f.dir, placement: PLACEMENT, deps: f.deps });
  assert.equal(r.journalRecords, 3); // dx_rating + dispatch_exit_code on aaaa, dispatch_exit_code on bbbb
  assert.equal(r.auditRows, 3);
  const beadsDir = path.join(f.dir, '.beads');
  assert.deepEqual(measurementsOf(beadsDir, 'bw-aaaa'), { dx_rating: '4', dispatch_exit_code: '0' });
  assert.deepEqual(measurementsOf(beadsDir, 'bw-bbbb'), { dispatch_exit_code: '1' });
  assert.equal(fs.readFileSync(r.auditFile, 'utf8').trim().split('\n').length, 3);
  const text = formatReport(r);
  assert.match(text, /journal records written: 3/);
  assert.match(text, /audit table archived: 3 rows/);
});

test('AC2: a non-string metadata value is journaled as its JSON text', () => {
  assert.deepEqual(lib.splitMetadata({ dx_rating: 4, merged_commit: 'a' }, ['dx_rating']), { keep: { merged_commit: 'a' }, moved: [{ key: 'dx_rating', value: '4' }] });
});

test('AC3: refuses while a session is running, and writes nothing', () => {
  const issues = sample();
  issues[1] = { ...issues[1], status: 'in_progress', labels: ['dispatch-running'] };
  const f = fixture(issues);
  assert.throws(() => convert({ mode: 'live', dir: f.dir, placement: PLACEMENT, deps: f.deps }), (e) => e instanceof Refused && /bw-bbbb: a session is running/.test(e.message));
  assert.ok(fs.existsSync(path.join(f.dir, '.beads', 'dolt', 'data')), 'the store is untouched');
  assert.equal(f.state.calls.includes('init'), false);
  assert.equal(fs.existsSync(path.join(f.dir, '.beads', 'bw-events')), false);
});

test('AC3: refuses while the worktree of an open bead is unclean, but not for a closed bead', () => {
  const issues = sample();
  issues[0] = { ...issues[0], status: 'open', metadata: { git_worktree_path: '/wt/aaaa' } };
  issues[1] = { ...issues[1], status: 'closed', metadata: { git_worktree_path: '/wt/bbbb' } };
  const f = fixture(issues);
  f.deps.git = (args, cwd) => (cwd === '/wt/aaaa' || cwd === '/wt/bbbb' ? ' M file.ts' : '');
  assert.throws(() => convert({ mode: 'live', dir: f.dir, placement: PLACEMENT, deps: f.deps }), (e) => e instanceof Refused && /bw-aaaa: worktree \/wt\/aaaa is unclean/.test(e.message) && !/bw-bbbb/.test(e.message));
});

test('AC3: a rehearsal on a copy does not refuse but says what a live run would do', () => {
  const issues = sample();
  issues[1] = { ...issues[1], labels: ['dispatch-running'] };
  const f = fixture(issues);
  const r = convert({ mode: 'rehearse', dir: f.dir, placement: PLACEMENT, deps: f.deps });
  assert.equal(r.liveBlockers.length, 1);
  assert.match(formatReport(r), /a live run would refuse \(1 blocker/);
});

test('AC4: archives the old store before replacing it, and prints how to put it back', () => {
  const f = fixture(sample());
  const r = convert({ mode: 'rehearse', dir: f.dir, placement: PLACEMENT, deps: f.deps });
  assert.equal(fs.readFileSync(path.join(r.storeArchive, 'dolt', 'data'), 'utf8').length, 5000);
  assert.equal(fs.readFileSync(path.join(f.dir, '.beads', 'dolt', 'data'), 'utf8').length, 100);
  assert.equal(r.sizeBefore, 5000);
  assert.equal(r.sizeAfter, 100);
  const text = formatReport(r);
  assert.match(text, /to put the old store back:/);
  assert.ok(text.includes(path.join(r.storeArchive, 'dolt')));
});

test('quiet store: no blockers', () => {
  assert.deepEqual(lib.quiescenceBlockers(sample(), () => ''), []);
});
