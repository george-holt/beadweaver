'use strict';
// Run: node --test scripts/backup/backup-store.test.js  (bw-fmsy)
//
// backupStore over an injected in-memory file system and a fake bd: no real folder is read or written, no process starts. It
// escaped to main on Linux once (EACCES: mkdir /dest/bead-store) because the version in backup.test.js built a real repo
// and wrote to a real path; this one names /repo and /dest, which exist nowhere. backup.test.js keeps the same check over a
// real repo, which also exercises the real read of .beads/dolt-backup.json.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const lib = require('./lib.js');

const REPO = path.join(path.sep, 'repo');
const DEST = path.join(path.sep, 'dest', 'bead-store');
const CONFIG = path.join(REPO, '.beads', 'dolt-backup.json');

/** A file system of `files` ({path: text}); `readFileSync` throws ENOENT for the rest, as the real one does. */
function memoryFs(files) {
  return {
    reads: [],
    readFileSync(p) {
      this.reads.push(p);
      if (!(p in files)) throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
      return files[p];
    },
  };
}

/** A bd that records its calls; `failOn` is a command line (e.g. "backup sync") that exits 1. */
function recordingBd({ issues = 3, failOn } = {}) {
  const calls = [];
  const bd = (args, opts = {}) => {
    calls.push({ line: args.join(' '), cwd: opts.cwd });
    if (failOn && args.join(' ') === failOn) return { status: 1, stdout: '', stderr: 'boom' };
    if (args[0] === 'list') return { status: 0, stdout: JSON.stringify(Array.from({ length: issues }, (_, i) => ({ id: `bw-${i}` }))), stderr: '' };
    return { status: 0, stdout: '', stderr: '' };
  };
  return { bd, calls };
}

test('backupStore points the store at the destination, syncs, then puts the previous destination back', () => {
  const memory = memoryFs({ [CONFIG]: JSON.stringify({ backup_url: 'file://Z:\\old\\place' }) });
  const { bd, calls } = recordingBd();
  const r = lib.backupStore(REPO, DEST, bd, memory);
  assert.deepEqual(
    calls.map((c) => c.line),
    [`backup init ${DEST}`, 'backup sync', 'backup init Z:\\old\\place', 'list --all --limit 0 --json'],
  );
  assert.ok(calls.every((c) => c.cwd === REPO));
  assert.deepEqual(memory.reads, [CONFIG], 'the only file it reads is the repo store config');
  assert.equal(r.restoredPrevious, true);
  assert.equal(r.previousDestination, 'file://Z:\\old\\place');
  assert.equal(r.issueCount, 3);
  assert.equal(r.path, DEST);
});

test('with no previous destination configured, nothing is put back', () => {
  const { bd, calls } = recordingBd({ issues: 7 });
  const r = lib.backupStore(REPO, DEST, bd, memoryFs({}));
  assert.deepEqual(calls.map((c) => c.line), [`backup init ${DEST}`, 'backup sync', 'list --all --limit 0 --json']);
  assert.equal(r.restoredPrevious, null);
  assert.equal(r.previousDestination, null);
  assert.equal(r.issueCount, 7);
});

test('a failed sync still puts the previous destination back, then throws', () => {
  const memory = memoryFs({ [CONFIG]: JSON.stringify({ backup_url: 'file:///old' }) });
  const { bd, calls } = recordingBd({ failOn: 'backup sync' });
  assert.throws(() => lib.backupStore(REPO, DEST, bd, memory), /bd backup sync failed: boom/);
  assert.deepEqual(calls.map((c) => c.line), [`backup init ${DEST}`, 'backup sync', 'backup init /old'], 'the live store is not left pointing at the backup');
});

test('reproduce: a store that is not put back is reported, not hidden (the put-back itself fails)', () => {
  const memory = memoryFs({ [CONFIG]: JSON.stringify({ backup_url: 'file:///old' }) });
  const bd = (args) => (args.join(' ') === 'backup init /old' ? { status: 1, stdout: '', stderr: 'no' } : { status: 0, stdout: '[]', stderr: '' });
  assert.equal(lib.backupStore(REPO, DEST, bd, memory).restoredPrevious, false);
});
