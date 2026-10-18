'use strict';
// Run: node --test scripts/metrics/guards.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  classify,
  classifyBySignature,
  extractDenials,
  buildSeries,
  appendSnapshot,
  readSnapshotRows,
  rowsFromAuditSeries,
  guardsReport,
} = require('./guards.js');

const fixturesDir = path.join(__dirname, 'fixtures', 'guards');
const attended = path.join(fixturesDir, 'attended.jsonl');
const dispatched = path.join(fixturesDir, 'dispatched.jsonl');

function tmpHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bw-guard-home-'));
}
function rmHome(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

test('classify: a rule-id suffix is attributed exactly, including kit version', () => {
  const c = classify('PreToolUse:Bash hook error: Denied: custom reason [rule:custom-guard/custom-rule kit:abc1234]');
  assert.deepEqual(c, { guard: 'custom-guard', rule: 'custom-rule', kitVersion: 'abc1234', source: 'rule-id' });
});

test('classify: an older denial with no rule id falls back to the message-signature classifier', () => {
  const c = classify('PreToolUse:Bash hook error: Denied: the worktree has uncommitted changes');
  assert.deepEqual(c, { guard: 'close-guard', rule: 'dirty-worktree', kitVersion: null, source: 'signature' });
  assert.deepEqual(classifyBySignature('PostToolUse:Bash hook blocking: Only the merge queue advances main'), { guard: 'merge-gate', rule: 'queue-only' });
});

test('classifyBySignature never echoes the unmatched message text into the rule id', () => {
  const { guard, rule } = classifyBySignature('PreToolUse:Bash hook error: Denied: SECRET-unmatched-reason');
  assert.equal(guard, 'other');
  assert.ok(!/secret/i.test(rule), 'the fallback rule id must not carry message text');
});

test('extraction: attended/dispatched split, rule-id vs legacy attribution, and subagent denials counted under the parent session', () => {
  const home = tmpHome();
  try {
    const { records } = extractDenials([attended, dispatched], { home });
    assert.equal(records.length, 7);

    const byId = Object.fromEntries(records.map((r) => [`${r.sessionId}:${r.guard}:${r.verdict}`, r]));

    // attended session (first prompt /bead)
    assert.ok(records.filter((r) => r.sessionId === 'g-att').every((r) => r.path === 'attended'));
    // dispatched session (first prompt /bw-dispatch)
    assert.ok(records.filter((r) => r.sessionId === 'g-disp').every((r) => r.path === 'dispatched'));

    // legacy signature attribution, no rule id
    const dirty = records.find((r) => r.sessionId === 'g-att' && r.guard === 'close-guard' && r.rule === 'dirty-worktree');
    assert.equal(dirty.source, 'signature');
    assert.equal(dirty.kitVersion, null);
    assert.equal(dirty.verdict, 'catch');

    // rule-id attribution, with kit version
    const ruleId = records.find((r) => r.sessionId === 'g-disp');
    assert.equal(ruleId.guard, 'custom-guard');
    assert.equal(ruleId.rule, 'custom-rule');
    assert.equal(ruleId.source, 'rule-id');
    assert.equal(ruleId.kitVersion, 'abc1234');

    // a denial raised inside a Task-tool subagent (isSidechain:true, same sessionId as the file) is
    // still counted, attributed to that parent session -- not dropped the way the attention report drops it.
    const subagent = records.find((r) => r.sessionId === 'g-att' && r.guard === 'claim-guard-ownership' && r.rule === 'foreign-or-unowned-worktree');
    assert.ok(subagent, 'the sidechain denial must be counted');
    assert.equal(subagent.verdict, 'friction');

    // the full verdict spread exercised by the fixture: known signatures and all three next-action signals
    assert.equal(byId['g-att:close-guard:catch'] && 'catch', 'catch');
    assert.ok(records.some((r) => r.sessionId === 'g-att' && r.verdict === 'catch' && r.guard === 'other'), 'human-confirm next-action signal -> catch');
    assert.ok(records.some((r) => r.sessionId === 'g-att' && r.verdict === 'friction' && r.guard === 'other'), 'redirected-into-worktree next-action signal -> friction');
    assert.ok(records.some((r) => r.sessionId === 'g-att' && r.verdict === 'false' && r.guard === 'other'), 'trivial-rewrite-retry next-action signal -> false');
    assert.ok(records.some((r) => r.sessionId === 'g-att' && r.verdict === 'unclassified'), 'nothing in the labels, known signatures or next-action signals leaves "unclassified"');
    assert.ok(records.some((r) => r.sessionId === 'g-disp' && r.verdict === 'false'), 'the rule-id-attributed denial resolves via the same next-action signal');
  } finally {
    rmHome(home);
  }
});

test('per-1,000 normalisation: each count is scaled by that week+path\'s own tool-call total', () => {
  const home = tmpHome();
  try {
    const { records, calls } = extractDenials([attended, dispatched], { home });
    const series = buildSeries(records, calls);
    const dirtyRow = series.find((r) => r.guard === 'close-guard' && r.verdict === 'catch');
    const ruleIdRow = series.find((r) => r.guard === 'custom-guard' && r.verdict === 'false');
    assert.equal(dirtyRow.count, 1);
    assert.ok(Math.abs(dirtyRow.per1000 - (1000 * 1) / 12) < 1e-9, 'attended fixture has 12 tool calls');
    assert.equal(ruleIdRow.count, 1);
    assert.ok(Math.abs(ruleIdRow.per1000 - (1000 * 1) / 3) < 1e-9, 'dispatched fixture has 3 tool calls');
  } finally {
    rmHome(home);
  }
});

test('verdict priority: an explicit label overrides a known signature', () => {
  const home = tmpHome();
  try {
    fs.mkdirSync(path.join(home, 'metrics'), { recursive: true });
    fs.writeFileSync(path.join(home, 'metrics', 'guard-labels.jsonl'), JSON.stringify({ key: 'close-guard/dirty-worktree', verdict: 'friction' }) + '\n');
    const { records } = extractDenials([attended], { home });
    const dirty = records.find((r) => r.guard === 'close-guard' && r.rule === 'dirty-worktree');
    assert.equal(dirty.verdict, 'friction');
  } finally {
    rmHome(home);
  }
});

test('idempotent weekly snapshot: appending the same input twice produces an identical file, and it carries no fixture command text', () => {
  const home = tmpHome();
  try {
    const { records, calls } = extractDenials([attended, dispatched], { home });
    const series = buildSeries(records, calls);
    const file1 = appendSnapshot(home, series);
    const after1 = fs.readFileSync(file1, 'utf8');
    const file2 = appendSnapshot(home, series);
    const after2 = fs.readFileSync(file2, 'utf8');
    assert.equal(file1, file2);
    assert.equal(after1, after2, 'a second run over the same data must not change the file');
    assert.ok(!/SECRET/.test(after1), 'the snapshot must never carry fixture command/message text');

    const rows = readSnapshotRows(home);
    for (const r of rows) {
      assert.ok(!('input' in r) && !('msg' in r) && !('cls' in r) && !('rule' in r), 'a snapshot row carries only week/guard/verdict/path/kitVersion/count/per1000');
    }
    assert.ok(rows.some((r) => r.week && r.guard === 'close-guard'));
    assert.ok(rows.some((r) => r.week && r.guard === 'custom-guard'));
  } finally {
    rmHome(home);
  }
});

test('idempotent weekly snapshot: a later run touching a different week leaves earlier weeks untouched', () => {
  const home = tmpHome();
  try {
    const { records: r1, calls: c1 } = extractDenials([attended], { home });
    appendSnapshot(home, buildSeries(r1, c1));
    const afterFirst = readSnapshotRows(home);
    const { records: r2, calls: c2 } = extractDenials([dispatched], { home });
    appendSnapshot(home, buildSeries(r2, c2));
    const afterSecond = readSnapshotRows(home);
    const attendedWeek = afterFirst[0].week;
    assert.deepEqual(afterSecond.filter((r) => r.week === attendedWeek), afterFirst.filter((r) => r.week === attendedWeek));
    assert.ok(afterSecond.some((r) => r.guard === 'custom-guard'), 'the new week was appended');
  } finally {
    rmHome(home);
  }
});

test('rowsFromAuditSeries converts the audit\'s series.json shape (count-only, no command text) into snapshot rows', () => {
  const seriesJson = {
    weeks: ['2026-W38', '2026-W39'],
    calls: [1000, 2000],
    out: {
      'close-guard': { ALL: [10, 20], TRUE: [8, 16], FRICTION: [0, 0], FALSE: [2, 4] },
    },
  };
  const rows = rowsFromAuditSeries(seriesJson);
  assert.equal(rows.length, 4); // TRUE and FALSE, for both weeks; ALL is not a verdict
  const catchW38 = rows.find((r) => r.week === '2026-W38' && r.verdict === 'catch');
  assert.equal(catchW38.guard, 'close-guard');
  assert.equal(catchW38.count, 8);
  assert.ok(Math.abs(catchW38.per1000 - 8) < 1e-9);
  const home = tmpHome();
  try {
    appendSnapshot(home, rows);
    const text = fs.readFileSync(path.join(home, 'metrics', 'guard-weekly.jsonl'), 'utf8');
    assert.ok(/close-guard/.test(text) && /2026-W38/.test(text));
  } finally {
    rmHome(home);
  }
});

test('guardsReport: per guard, false/catch and the top false classes, with no fixture command text', () => {
  const home = tmpHome();
  try {
    const { text, summary } = guardsReport([fixturesDir], { home });
    assert.ok(/false\/catch/.test(text));
    const closeGuard = summary.find((g) => g.guard === 'close-guard');
    assert.equal(closeGuard.catch, 1);
    const otherGuard = summary.find((g) => g.guard === 'other');
    assert.equal(otherGuard.false, 1);
    assert.ok(otherGuard.topFalseClasses.length >= 1);
    assert.ok(/top false classes/.test(text));
    assert.ok(!/SECRET/.test(text), 'the printed report must never carry fixture command/message text');
  } finally {
    rmHome(home);
  }
});

test('npm run metrics -- --guards on a fixture dir prints, per guard, false-per-catch and the top 5 false classes', () => {
  const home = tmpHome();
  try {
    const r = spawnSync(process.execPath, [path.join(__dirname, 'report.js'), '--guards', fixturesDir, '--home', home], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(/false\/catch/.test(r.stdout));
    assert.ok(/top false classes/.test(r.stdout));
    assert.ok(/custom-guard/.test(r.stdout));
    assert.ok(!/SECRET/.test(r.stdout));
  } finally {
    rmHome(home);
  }
});
