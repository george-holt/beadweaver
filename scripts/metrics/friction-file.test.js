'use strict';
// Run: node --test scripts/metrics/friction-file.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isValidId } = require('../../kit/hooks/lib/bead-id.js');
const { frictionFile, falseClasses, installedGuardVersion, parseArgs } = require('./friction-file.js');

const DAY = 86400000;
const NOW = Date.parse('2026-10-20T12:00:00Z');
const SECRET_CMD = 'cat C:/Users/someone/SECRET-CMD-token.txt';
const SECRET_MSG = 'PreToolUse:Bash hook error: Denied: SECRET-MSG-text [rule:store-guard/store-path-write kit:abc1234]';

/** A synthetic false-verdict denial record shaped like guards.js extractDenials() output, carrying command and message text that must never reach a bead. */
function rec(guard, rule, sessionId, daysAgo, extra = {}) {
  return {
    ts: NOW - daysAgo * DAY,
    sessionId,
    path: 'attended',
    guard,
    rule,
    kitVersion: 'abc1234',
    source: 'rule-id',
    toolName: 'Bash',
    input: SECRET_CMD,
    msg: SECRET_MSG,
    after: [{ use: { name: 'Bash', input: SECRET_CMD } }],
    verdict: 'false',
    cls: `${guard}/${rule}`,
    ...extra,
  };
}

/** Five denials, one session: over the denial threshold. */
const overByCount = Array.from({ length: 5 }, (_, i) => rec('store-guard', 'store-path-write', 's1', i + 1));
/** Three sessions, one denial each: over the session threshold. */
const overBySessions = ['s1', 's2', 's3'].map((s, i) => rec('claim-guard-kit-protection', 'shell-kit-write', s, i + 1));
/** Four denials, two sessions: below both thresholds. */
const below = [rec('merge-gate', 'queue-only', 's1', 1), rec('merge-gate', 'queue-only', 's1', 2), rec('merge-gate', 'queue-only', 's2', 3), rec('merge-gate', 'queue-only', 's2', 4)];
/** Over threshold, but only by counting denials older than the 14-day window. */
const stale = Array.from({ length: 6 }, (_, i) => rec('create-guard', 'missing-id', 's9', 15 + i));
/** Catches never count toward a false class. */
const catches = Array.from({ length: 9 }, (_, i) => rec('close-guard', 'dirty-worktree', `c${i}`, 1, { verdict: 'catch' }));

/**
 * A stub bd over an in-memory store: records every argv; answers `list --has-metadata-key
 * friction_class`, `show <id>` (exists or throws), `create` and `update --append-notes` against
 * the store, so a second run sees what the first one wrote.
 */
function stubBd(initial = []) {
  const store = initial.map((b) => ({ ...b, metadata: { ...b.metadata } }));
  const calls = [];
  const writes = [];
  function flag(argv, name) {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  }
  function bd(argv) {
    calls.push(argv);
    const [cmd] = argv;
    if (cmd === 'list') {
      const key = flag(argv, '--has-metadata-key');
      return JSON.stringify(store.filter((b) => b.metadata && b.metadata[key] !== undefined));
    }
    if (cmd === 'show') {
      const b = store.find((x) => x.id === argv[1]);
      if (!b) throw new Error(`no issue ${argv[1]}`);
      return JSON.stringify([b]);
    }
    if (cmd === 'create') {
      writes.push(argv);
      const b = { id: flag(argv, '--id'), title: flag(argv, '--title'), description: flag(argv, '--description'), status: 'open', notes: '', metadata: JSON.parse(flag(argv, '--metadata') || '{}') };
      store.push(b);
      return JSON.stringify(b);
    }
    if (cmd === 'update') {
      writes.push(argv);
      const b = store.find((x) => x.id === argv[1]);
      const note = flag(argv, '--append-notes');
      if (b && note) b.notes = b.notes ? `${b.notes}\n${note}` : note;
      return JSON.stringify(b);
    }
    throw new Error(`stub bd: unexpected ${argv.join(' ')}`);
  }
  return { bd, calls, writes, store };
}

/** A git ancestry stub: `ancestors` is the set of commits the installed version contains. */
function stubGit(ancestors) {
  return { isAncestor: (commit, version) => version === 'kit-installed' && ancestors.has(commit) };
}

const installed = (daysAgo) => ({ version: 'kit-installed', installedAt: NOW - daysAgo * DAY });

function run(records, s, opts = {}) {
  return frictionFile({ records, now: NOW, bd: s.bd, git: opts.git || stubGit(new Set()), installed: opts.installed || installed(30), apply: opts.apply !== false });
}

test('falseClasses: counts only false-verdict denials inside the window, by guard/rule, with distinct sessions', () => {
  const classes = falseClasses([...overByCount, ...overBySessions, ...below, ...stale, ...catches], { now: NOW, days: 14 });
  const byKey = Object.fromEntries(classes.map((c) => [c.key, c]));
  assert.equal(byKey['store-guard/store-path-write'].denials, 5);
  assert.equal(byKey['store-guard/store-path-write'].sessions, 1);
  assert.equal(byKey['claim-guard-kit-protection/shell-kit-write'].sessions, 3);
  assert.equal(byKey['merge-gate/queue-only'].denials, 4);
  assert.equal(byKey['create-guard/missing-id'], undefined, 'denials older than the window do not count');
  assert.equal(byKey['close-guard/dirty-worktree'], undefined, 'catches never count');
});

test('AC1: exactly one bead per qualifying class; none below threshold or with an open linked bead; a second run is a no-op', () => {
  const openLinked = { id: 'bw-xxxx', status: 'open', notes: '', metadata: { friction_class: 'claim-guard-kit-protection/shell-kit-write' } };
  const s = stubBd([openLinked]);
  const records = [...overByCount, ...overBySessions, ...below, ...stale, ...catches];
  const first = run(records, s);
  const creates = s.writes.filter((a) => a[0] === 'create');
  assert.equal(creates.length, 1, 'only the store-guard class qualifies with no open linked bead');
  assert.deepEqual(JSON.parse(creates[0][creates[0].indexOf('--metadata') + 1]), { friction_class: 'store-guard/store-path-write' });
  assert.ok(creates[0].includes('bug'), 'filed as a bug');
  const skipped = first.classes.find((c) => c.key === 'claim-guard-kit-protection/shell-kit-write');
  assert.equal(skipped.action, 'open-bead');
  assert.equal(skipped.bead, 'bw-xxxx');
  assert.ok(!first.classes.some((c) => c.key === 'merge-gate/queue-only' && c.action === 'file'), 'below threshold is not filed');

  const writesBefore = s.writes.length;
  const second = run(records, s);
  assert.equal(s.writes.length, writesBefore, 'second run writes nothing');
  assert.equal(second.classes.find((c) => c.key === 'store-guard/store-path-write').action, 'open-bead');
});

test('AC2: every create argv carries a conformant --id', () => {
  const s = stubBd();
  run([...overByCount, ...overBySessions], s);
  const creates = s.writes.filter((a) => a[0] === 'create');
  assert.equal(creates.length, 2);
  for (const argv of creates) {
    const i = argv.indexOf('--id');
    assert.ok(i >= 0, 'create carries --id');
    assert.ok(isValidId(argv[i + 1]), `--id ${argv[i + 1]} is conformant`);
  }
  assert.notEqual(creates[0][creates[0].indexOf('--id') + 1], creates[1][creates[1].indexOf('--id') + 1]);
});

test('AC2: a minted id that already exists is not reused', () => {
  const taken = { id: 'bw-aaaa', status: 'closed', notes: '', metadata: {} };
  const s = stubBd([taken]);
  const seq = [[0, 0, 0, 0], [1, 1, 1, 1]];
  frictionFile({ records: overByCount, now: NOW, bd: s.bd, git: stubGit(new Set()), installed: installed(30), apply: true, randomIndexes: () => seq.shift() });
  const create = s.writes.find((a) => a[0] === 'create');
  assert.equal(create[create.indexOf('--id') + 1], 'bw-bbbb');
});

test('AC3: a closed bead whose merged_commit the installed version contains, and a class still firing 7+ days after install, gets a note and is reported regressed', () => {
  const fixed = { id: 'bw-fxed', status: 'closed', notes: '', metadata: { friction_class: 'store-guard/store-path-write', merged_commit: 'c0ffee' } };
  const s = stubBd([fixed]);
  // installed 10 days ago; two of the class's denials land after that.
  const records = [rec('store-guard', 'store-path-write', 's1', 12), rec('store-guard', 'store-path-write', 's2', 3), rec('store-guard', 'store-path-write', 's3', 2)];
  const out = run(records, s, { git: stubGit(new Set(['c0ffee'])), installed: installed(10) });
  const c = out.classes.find((x) => x.key === 'store-guard/store-path-write');
  assert.equal(c.action, 'regressed');
  assert.equal(c.sinceInstall, 2);
  const notes = s.writes.filter((a) => a[0] === 'update');
  assert.equal(notes.length, 1);
  assert.equal(notes[0][1], 'bw-fxed');
  assert.ok(notes[0].includes('--append-notes'));
  assert.equal(s.writes.filter((a) => a[0] === 'create').length, 0, 'a regressed class is noted, not re-filed');
  assert.match(out.text, /regressed/);

  // the note is appended once per installed version
  run(records, s, { git: stubGit(new Set(['c0ffee'])), installed: installed(10) });
  assert.equal(s.writes.filter((a) => a[0] === 'update').length, 1);
});

test('AC3: a silent class whose fix is installed reports "fixed, verified" and writes nothing', () => {
  const fixed = { id: 'bw-fxed', status: 'closed', notes: '', metadata: { friction_class: 'store-guard/store-path-write', merged_commit: 'c0ffee' } };
  const s = stubBd([fixed]);
  const records = [rec('store-guard', 'store-path-write', 's1', 12)]; // only before the install, 8 days ago
  const out = run(records, s, { git: stubGit(new Set(['c0ffee'])), installed: installed(8) });
  const c = out.classes.find((x) => x.key === 'store-guard/store-path-write');
  assert.equal(c.status, 'fixed, verified');
  assert.equal(s.writes.length, 0);
  assert.match(out.text, /fixed, verified/);
});

test('AC3: an installed fix under 7 days old is still verifying; a fix not yet installed is pending, and neither is re-filed', () => {
  const fixed = { id: 'bw-fxed', status: 'closed', notes: '', metadata: { friction_class: 'store-guard/store-path-write', merged_commit: 'c0ffee' } };
  const recent = run(overByCount, stubBd([fixed]), { git: stubGit(new Set(['c0ffee'])), installed: installed(2) });
  assert.equal(recent.classes.find((x) => x.key === 'store-guard/store-path-write').action, 'verifying');

  const s = stubBd([fixed]);
  const pending = run(overByCount, s, { git: stubGit(new Set()), installed: installed(30) });
  assert.equal(pending.classes.find((x) => x.key === 'store-guard/store-path-write').action, 'fix-not-installed');
  assert.equal(s.writes.length, 0);
});

test('AC4: a dry run makes zero writes', () => {
  const fixed = { id: 'bw-fxed', status: 'closed', notes: '', metadata: { friction_class: 'merge-gate/queue-only', merged_commit: 'c0ffee' } };
  const s = stubBd([fixed]);
  const records = [...overByCount, ...overBySessions, ...below];
  const out = run(records, s, { apply: false, git: stubGit(new Set(['c0ffee'])), installed: installed(10) });
  assert.equal(s.writes.length, 0);
  assert.ok(s.calls.every((a) => ['list', 'show'].includes(a[0])), 'only reads reach bd');
  assert.ok(out.classes.some((c) => c.action === 'file'), 'the dry run still reports what it would file');
  assert.ok(out.classes.some((c) => c.action === 'regressed'), 'and what it would note');
  assert.match(out.text, /dry run/);
});

test('AC5: no fixture command or message text reaches any bead body or note', () => {
  const fixed = { id: 'bw-fxed', status: 'closed', notes: '', metadata: { friction_class: 'merge-gate/queue-only', merged_commit: 'c0ffee' } };
  const s = stubBd([fixed]);
  run([...overByCount, ...overBySessions, ...below], s, { git: stubGit(new Set(['c0ffee'])), installed: installed(10) });
  assert.ok(s.writes.some((a) => a[0] === 'create') && s.writes.some((a) => a[0] === 'update'), 'both a create and a note were written');
  const written = s.writes.map((a) => a.join('\u0000')).join('\n');
  for (const needle of ['SECRET', 'someone', 'cat C:', 'Denied:']) assert.ok(!written.includes(needle), `${needle} must not reach bd`);
});

test('AC5: a rule id or kit version that is not a plain token is anonymised rather than echoed', () => {
  const odd = Array.from({ length: 5 }, (_, i) => rec('weird guard SECRET', 'rule with SECRET text', 's1', i + 1, { kitVersion: 'SECRET kit' }));
  const s = stubBd();
  run(odd, s);
  const written = s.writes.map((a) => a.join('\u0000')).join('\n');
  assert.ok(s.writes.length === 1);
  assert.ok(!written.includes('SECRET'));
});

test('installedGuardVersion reads .claude/kit/VERSION and its install time; null when missing', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-friction-root-'));
  try {
    assert.equal(installedGuardVersion({ root }), null);
    fs.mkdirSync(path.join(root, '.claude', 'kit'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'kit', 'VERSION'), 'deadbeef\n');
    const v = installedGuardVersion({ root });
    assert.equal(v.version, 'deadbeef');
    assert.ok(Number.isFinite(v.installedAt));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parseArgs: dry run by default; --apply and thresholds parsed', () => {
  assert.equal(parseArgs([]).apply, false);
  const a = parseArgs(['--apply', '--min-denials', '7', '--min-sessions', '2', '--days', '10', 'dirA']);
  assert.deepEqual([a.apply, a.minDenials, a.minSessions, a.days, a.dirs], [true, 7, 2, 10, ['dirA']]);
});
