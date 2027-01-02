import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { parseProjectSettings, validationsOf } from '../../../settings/projectSettings';
import { resolveSettings } from '../../../settings/settingsLayers';
import { gateCommandsOf } from '../../../dispatch/validations';
import { runnerCounts, checkBead, verifyBead, VerifyBackend, VerifyWorkspace, VerifyResult, ChangedFile, CheckResult, checkSummary, blockedInputText, decisionOf, criteriaOf, waitingReasonOfFailedChecks } from '../../../dispatch/verify';
import { Issue } from '../../../backend/types';
import { BeadEvent } from '../../../dispatch/events';
import { retryFailedVerify } from '../../../dispatch/retry';
import { OVERRIDABLE_CHECKS } from '../../../dispatch/conventions';

const GOOD_EVIDENCE = [
  { criterion: 1, met: true, evidence: 'verify.test.ts: fixture per check' },
  { criterion: 2, met: true, evidence: 'verify.test.ts: recorded and read back' },
];

function bead(meta: Record<string, unknown> = {}, over: Partial<Issue> = {}): Issue {
  return {
    id: 'bw-x',
    title: 'x',
    status: 'in_progress',
    priority: 1,
    issueType: 'feature',
    acceptanceCriteria: 'A fixture per check\nResults recorded and read back',
    labels: ['dispatch-running'],
    dependencies: [],
    metadata: {
      outcome: 'done',
      summary: 'built it',
      handoff: 'nothing left',
      tests_touched: '[]',
      ac_evidence: JSON.stringify(GOOD_EVIDENCE),
      ...meta,
    },
    ...over,
  };
}

/** In-memory bd: writes mutate the store, `show` reads it back, calls are logged in order. */
function fakeBackend(issue: Issue, calls: string[] = []): VerifyBackend {
  return {
    async show() {
      return JSON.parse(JSON.stringify(issue));
    },
    async relabel(_id, add, remove) {
      calls.push(`relabel +${add} -${remove.join(' -')}`);
      issue.labels = [...(issue.labels ?? []).filter((l) => l !== add && !remove.includes(l)), add];
    },
    async setMetadata(_id, key, value) {
      calls.push(`meta ${key}`);
      issue.metadata = { ...issue.metadata, [key]: value };
    },
    async unsetMetadata(_id, key) {
      calls.push(`unset ${key}`);
      const rest = { ...issue.metadata };
      delete rest[key];
      issue.metadata = rest;
    },
  };
}

interface WsOpts {
  files?: ChangedFile[];
  added?: { path: string; text: string }[];
  removed?: { path: string; text: string }[];
  /** command -> exit code and output; unlisted commands pass with no output */
  runs?: Record<string, { exitCode: number; output: string }>;
}

function fakeWorkspace(o: WsOpts = {}, ran: string[] = []): VerifyWorkspace {
  return {
    async changedFiles() {
      return o.files ?? [{ path: 'src/dispatch/verify.ts', status: 'added' }];
    },
    async addedLines() {
      return o.added ?? [];
    },
    async removedLines() {
      return o.removed ?? [];
    },
    async run(command) {
      ran.push(command);
      return o.runs?.[command] ?? { exitCode: 0, output: '' };
    },
  };
}

const CMDS = { commands: ['npm run compile', 'npm test'] };

function check(r: VerifyResult, name: string) {
  const c = r.checks.find((x) => x.name === name);
  assert.ok(c, `no check named ${name}; have ${r.checks.map((x) => x.name).join(',')}`);
  return c;
}

suite('changes outside the worktree (bw-dhns.1): found and recorded, never failed', () => {
  const since = '2026-12-22T00:00:00.000Z';
  const outside = (found: () => ReturnType<NonNullable<VerifyWorkspace['outsideChanges']>>): VerifyWorkspace => ({ ...fakeWorkspace(), outsideChanges: found });

  test('the verify record carries the paths and who else was active, and the bead still passes', async () => {
    const issue = bead({}, { labels: ['dispatch-verifying'] });
    const paths = ['/repo/app.js'];
    const r = await verifyBead('bw-x', fakeBackend(issue), outside(async () => ({ since, paths, others: ['bw-y'] })), CMDS);
    assert.strictEqual(r.passed, true);
    const c = check(r, 'outside-changes');
    assert.strictEqual(c.warning, true);
    assert.match(c.detail, /1 path changed outside the worktree \(active meanwhile: the user, bw-y\): \/repo\/app\.js/);
    const recorded = JSON.parse(String(issue.metadata?.verify)) as VerifyResult;
    assert.deepStrictEqual(check(recorded, 'outside-changes').outside, { since, paths, others: ['bw-y'], total: 1 });
  });

  test('nothing changed, no baseline and a failed comparison all pass and read differently', async () => {
    const detail = async (ws: VerifyWorkspace) => {
      const r = await checkBead(bead(), ws, CMDS);
      assert.strictEqual(r.passed, true);
      return check(r, 'outside-changes').detail;
    };
    assert.strictEqual(await detail(outside(async () => ({ since, paths: [], others: [] }))), 'nothing changed outside the worktree');
    assert.match(await detail(outside(async () => undefined)), /no baseline/);
    assert.match(await detail(outside(async () => Promise.reject(new Error('git is gone')))), /could not be checked: git is gone/);
  });

  test('a long list is cut on the record, with the true total', async () => {
    const paths = Array.from({ length: 250 }, (_, i) => `/repo/f${i}`);
    const c = check(await checkBead(bead(), outside(async () => ({ since, paths, others: [] })), CMDS), 'outside-changes');
    assert.strictEqual(c.outside?.paths.length, 200);
    assert.strictEqual(c.outside?.total, 250);
  });
});

suite('changes outside the worktree (bw-dhns.11): the user chooses what happens', () => {
  const since = '2026-12-22T00:00:00.000Z';
  const paths = ['C:\\repo\\app.js', '/home/u/.claude/settings.json'];
  const ws = (reaction?: 'list' | 'sendBack' | 'hold'): VerifyWorkspace => ({
    ...fakeWorkspace(),
    outsideChanges: async () => ({ since, paths, others: [] }),
    ...(reaction ? { outsideReaction: () => reaction } : {}),
  });
  const run = async (reaction?: 'list' | 'sendBack' | 'hold', found = ws(reaction)) => {
    const issue = bead({}, { labels: ['dispatch-verifying'] });
    const asked: VerifyResult[] = [];
    const r = await verifyBead('bw-x', fakeBackend(issue), found, {
      ...CMDS,
      sendBack: async (result) => {
        asked.push(result);
        return true;
      },
    });
    return { issue, asked, r };
  };

  test('list at Merge (and no setting): the check passes with a warning and the bead is ready to merge', async () => {
    for (const reaction of [undefined, 'list'] as const) {
      const { issue, asked, r } = await run(reaction);
      assert.strictEqual(r.passed, true);
      assert.strictEqual(check(r, 'outside-changes').warning, true);
      assert.deepStrictEqual(issue.labels, ['dispatch-needs-merge']);
      assert.strictEqual(asked.length, 0);
    }
  });

  test('send back: the check fails, names the paths and the setting, and the bead goes to its session', async () => {
    const { issue, asked, r } = await run('sendBack');
    assert.strictEqual(r.passed, false);
    assert.strictEqual(asked.length, 1);
    assert.deepStrictEqual(issue.labels, ['dispatch-running']);
    const detail = check(r, 'outside-changes').detail;
    assert.match(detail, /setting onOutsideWrite is sendBack/);
    assert.ok(detail.includes('C:/repo/app.js') && detail.includes('/home/u/.claude/settings.json'), detail);
    assert.match(String(issue.metadata?.failure_reason), /onOutsideWrite is sendBack.*C:\/repo\/app\.js/);
    assert.deepStrictEqual(check(r, 'outside-changes').outside?.paths, paths);
  });

  test('hold: the check fails and the bead waits on the user, never sent to its session', async () => {
    const { issue, asked, r } = await run('hold');
    assert.strictEqual(r.passed, false);
    assert.strictEqual(asked.length, 0);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual(issue.metadata?.waiting_reason, 'checks-failed');
    assert.match(String(issue.metadata?.failure_reason), /onOutsideWrite is hold.*C:\/repo\/app\.js/);
  });

  test('hold: a branch that also conflicts with main still waits on the user', async () => {
    const issue = bead({}, { labels: ['dispatch-verifying'] });
    let sent = 0;
    await verifyBead('bw-x', fakeBackend(issue), { ...ws('hold'), prepare: async () => ({ ok: false, conflicts: ['src/a.ts'] }) }, {
      ...CMDS,
      sendBack: async () => (++sent, true),
      onConflict: async () => (++sent, { sent: true, reason: 'conflict' }),
    });
    assert.strictEqual(sent, 0);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
  });

  test('a long list is cut in the message, with the rest counted', async () => {
    const many = Array.from({ length: 30 }, (_, i) => `/repo/f${String(i).padStart(2, '0')}`);
    const { r } = await run('hold', { ...ws('hold'), outsideChanges: async () => ({ since, paths: many, others: ['bw-y'] }) });
    const detail = check(r, 'outside-changes').detail;
    assert.match(detail, /30 paths .*active meanwhile: the user, bw-y.*\/repo\/f19 and 10 more/);
    assert.ok(!detail.includes('/repo/f20'), detail);
  });

  test('nothing changed passes whatever the setting', async () => {
    for (const reaction of ['sendBack', 'hold'] as const) {
      const { r } = await run(reaction, { ...ws(reaction), outsideChanges: async () => ({ since, paths: [], others: [] }) });
      assert.strictEqual(r.passed, true);
    }
  });

  test('a failed outside check can be overridden at Merge, so the user is never stuck with it', () => {
    assert.ok((OVERRIDABLE_CHECKS as readonly string[]).includes('outside-changes'));
  });
});

suite('verifyBead onConflict (bw-xncg.4): a branch that only conflicts with main goes to its session', () => {
  const conflicting = (): VerifyWorkspace => ({ ...fakeWorkspace(), prepare: async () => ({ ok: false, conflicts: ['src/a.ts'] }) });

  test('sent: the hook relabels it; verify writes no waiting label or reason and returns sentBack', async () => {
    const issue = bead({}, { labels: ['dispatch-verifying'] });
    const calls: string[] = [];
    const backend = fakeBackend(issue, calls);
    const r = await verifyBead('bw-x', backend, conflicting(), {
      ...CMDS,
      onConflict: async (i) => {
        assert.strictEqual(i.id, 'bw-x');
        await backend.relabel('bw-x', 'dispatch-running', ['dispatch-verifying']);
        return { sent: true, reason: 'rebase onto main conflicts in: src/a.ts' };
      },
    });
    assert.strictEqual(r.sentBack, true);
    assert.deepStrictEqual(issue.labels, ['dispatch-running']);
    assert.ok(!calls.includes('meta waiting_reason'), calls.join(', '));
    assert.strictEqual(JSON.parse(String(issue.metadata?.verify)).passed, false, 'the failed check is still recorded');
  });

  test('not sent: failure_reason is the hook\'s reason and the bead waits on the human (conflict)', async () => {
    const issue = bead({}, { labels: ['dispatch-verifying'] });
    const r = await verifyBead('bw-x', fakeBackend(issue), conflicting(), {
      ...CMDS,
      onConflict: async () => ({ sent: false, reason: 'rebase onto main conflicts in: src/a.ts; not sent to its session: budget spent' }),
    });
    assert.strictEqual(r.sentBack, undefined);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual(issue.metadata?.waiting_reason, 'conflict');
    assert.strictEqual(issue.metadata?.failure_reason, 'rebase onto main conflicts in: src/a.ts; not sent to its session: budget spent');
  });

  test('a conflict beside another failed check is not offered to the hook', async () => {
    let called = false;
    const r = await verifyBead('bw-x', fakeBackend(bead({ ac_evidence: '[]' })), conflicting(), {
      ...CMDS,
      onConflict: async () => {
        called = true;
        return { sent: true, reason: '' };
      },
    });
    assert.strictEqual(called, false);
    assert.strictEqual(r.waitingReason, 'conflict');
  });
});

suite('verifyBead read-back (bw-dnqf): a write bd accepts but does not store is an error', () => {
  test('a verify record that is accepted but not stored throws, naming the bead and the expected label', async () => {
    const issue = bead();
    const backend = { ...fakeBackend(issue), setMetadata: async () => {} };
    await assert.rejects(verifyBead('bw-x', backend, fakeWorkspace(), CMDS), /verify result for bw-x did not read back: labels \[dispatch-needs-merge\], expected dispatch-needs-merge/);
    assert.strictEqual(issue.metadata?.verify, undefined);
  });

});

/** bw-tfwx.15: a bead that reaches Ready to merge keeps its validation loop in one line. */
suite('validation summary', () => {
  const event = (at: string, e: Record<string, unknown>) => ({ text: `bw-event ${JSON.stringify({ v: 1, kind: 'validation', at, ...e })}` });
  const journal = [
    event('2026-12-10T10:01:00.000Z', { edge: 'result', validation: 'unit', state: 'failed', commit: 'c1' }),
    event('2026-12-10T10:02:00.000Z', { edge: 'stop', validation: 'unit', stop: 'repeated-cause', detail: 'same' }),
    event('2026-12-10T10:03:00.000Z', { edge: 'result', validation: 'unit', state: 'passed', commit: 'c2' }),
    event('2026-12-10T10:04:00.000Z', { edge: 'result', validation: 'lint', state: 'passed', reused: true }),
    event('2026-12-10T10:05:00.000Z', { edge: 'result', validation: 'e2e', state: 'failed', commit: 'c2' }),
    event('2026-12-10T10:06:00.000Z', { edge: 'result', validation: 'unit', state: 'refused', detail: 'x' }),
  ];

  test('Ready to merge keeps the rounds, the stop reason and which results met the bar', async () => {
    const issue = bead();
    const backend: VerifyBackend = { ...fakeBackend(issue), comments: async () => journal };
    const r = await verifyBead('bw-x', backend, fakeWorkspace(), CMDS);
    assert.strictEqual(r.label, 'dispatch-needs-merge');
    assert.deepStrictEqual(JSON.parse(issue.metadata?.validation_summary as string), { rounds: 4 - 1, failedRounds: 2, reused: 1, stop: 'repeated-cause', met: ['lint', 'unit'], notMet: ['e2e'] });
  });

  test('a bead that never asked for a validation keeps no summary, and a failed verify keeps none', async () => {
    const none = bead();
    await verifyBead('bw-x', { ...fakeBackend(none), comments: async () => [] }, fakeWorkspace(), CMDS);
    assert.strictEqual(none.metadata?.validation_summary, undefined);
    const failed = bead({ outcome: 'blocked' });
    const r = await verifyBead('bw-x', { ...fakeBackend(failed), comments: async () => journal }, fakeWorkspace(), CMDS);
    assert.strictEqual(r.passed, false);
    assert.strictEqual(failed.metadata?.validation_summary, undefined);
  });

  test('a journal that cannot be read leaves the summary out and the verify result stands', async () => {
    const issue = bead();
    const r = await verifyBead('bw-x', { ...fakeBackend(issue), comments: async () => Promise.reject(new Error('no journal')) }, fakeWorkspace(), CMDS);
    assert.strictEqual(r.label, 'dispatch-needs-merge');
    assert.strictEqual(issue.metadata?.validation_summary, undefined);
  });
});

suite('verifyBead', () => {
  test('all four checks pass: dispatch-needs-merge, label swapped without a gap, result recorded and read back', async () => {
    const issue = bead();
    const calls: string[] = [];
    const r = await verifyBead('bw-x', fakeBackend(issue, calls), fakeWorkspace(), CMDS);
    assert.strictEqual(r.label, 'dispatch-needs-merge');
    assert.strictEqual(r.passed, true);
    assert.deepStrictEqual(r.checks.map((c) => c.name), ['handoff', 'acceptance', 'rerun', 'test-integrity', 'media']);
    assert.ok(r.checks.every((c) => c.ok));
    assert.deepStrictEqual(issue.labels, ['dispatch-needs-merge']);
    // one write: the bead is never momentarily outside a held state, nor seen with two labels (bw-yyag)
    assert.ok(calls.includes('relabel +dispatch-needs-merge -dispatch-running'), calls.join(', '));
    const stored = JSON.parse(issue.metadata?.verify as string);
    assert.strictEqual(stored.passed, true);
    assert.strictEqual(stored.label, 'dispatch-needs-merge');
    assert.strictEqual(stored.checks.length, 5);
  });

  test('handoff: missing outcome, malformed JSON and a non-done outcome each fail with dispatch-waiting (checks-failed)', async () => {
    const cases: Record<string, Record<string, unknown>> = {
      missing: { outcome: undefined },
      'bad outcome': { outcome: 'finished' },
      blocked: { outcome: 'blocked' },
      'bad ac json': { ac_evidence: '{not json' },
    };
    for (const [name, meta] of Object.entries(cases)) {
      const ran: string[] = [];
      const r = await verifyBead('bw-x', fakeBackend(bead(meta)), fakeWorkspace({}, ran), CMDS);
      assert.strictEqual(r.label, 'dispatch-waiting', name);
      assert.strictEqual(check(r, 'handoff').ok, false, name);
      assert.deepStrictEqual(ran, [], `${name}: the rerun is not spent on a session that did not finish`);
    }
  });

  test('handoff outcome blocked: dispatch-waiting like any other non-done outcome, but its reason is blocked (bw-fdpq): the cockpit tells it apart from a crash', async () => {
    const issue = bead({ outcome: 'blocked', summary: 'picked an approach, needs a human call on two follow-ups' });
    const r = await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace(), CMDS);
    assert.strictEqual(r.label, 'dispatch-waiting');
    assert.strictEqual(r.blocked, true);
    assert.match(r.reason ?? '', /outcome is blocked: picked an approach, needs a human call on two follow-ups/);
    assert.strictEqual(JSON.parse(issue.metadata?.verify as string).blocked, true);

    for (const meta of [{ outcome: undefined }, { outcome: 'finished' }]) {
      const crash = await verifyBead('bw-x', fakeBackend(bead(meta)), fakeWorkspace(), CMDS);
      assert.strictEqual(crash.label, 'dispatch-waiting');
      assert.strictEqual(crash.blocked, undefined, JSON.stringify(meta));
    }
  });

  test('bw-rqxu: blockedInputText leads with the unmet criteria (text, evidence, attempt), then what the session tried, then the summary', () => {
    const issue = { acceptanceCriteria: 'First criterion\nSecond criterion' } as unknown as Issue;
    const meta = {
      outcome: 'blocked',
      summary: 'picked an approach, needs a human call',
      handoff: 'tried X, then Y; stuck on the second criterion',
      ac_evidence: JSON.stringify([
        { criterion: 1, met: true, evidence: 'fine' },
        { criterion: 2, met: false, evidence: 'could not satisfy it', attempt: { command: 'npm test', exit: 1, output_tail: '1 failing' } },
      ]),
    };
    const text = blockedInputText(issue, meta);
    assert.doesNotMatch(text, /handoff: outcome is blocked/, 'the internal reason prefix never reaches the human');
    const criterion = text.indexOf('Criterion 2: Second criterion');
    const notMet = text.indexOf('Not met: could not satisfy it');
    const attempt = text.indexOf('Attempt: `npm test` — exit 1');
    const outputTail = text.indexOf('1 failing');
    const triedNext = text.indexOf('What the session tried:\ntried X, then Y; stuck on the second criterion');
    const summary = text.indexOf('Summary: picked an approach, needs a human call');
    assert.ok(criterion >= 0 && notMet > criterion && attempt > notMet && outputTail > attempt, text);
    assert.ok(triedNext > outputTail, text);
    assert.ok(summary > triedNext, 'summary comes last');
  });

  test('bw-rqxu: blockedInputText with no ac_evidence or handoff text falls back to the summary alone', () => {
    const issue = { acceptanceCriteria: 'does the thing' } as unknown as Issue;
    assert.strictEqual(blockedInputText(issue, { summary: 'only this much is known' }), 'Summary: only this much is known');
    assert.strictEqual(blockedInputText(issue, {}), '');
  });

  test('handoff: a missing outcome after a recorded session exit names the exit status, that no handoff was written, and the log (bw-rdcs.18)', async () => {
    const meta = { outcome: undefined, dispatch_exit_code: '1', dispatch_session_log: 'C:/store/sessions/bw-x.log' };
    const r = await verifyBead('bw-x', fakeBackend(bead(meta)), fakeWorkspace(), CMDS);
    assert.strictEqual(r.label, 'dispatch-waiting');
    assert.match(r.reason ?? '', /no handoff written/);
    assert.match(r.reason ?? '', /exited with status 1/);
    assert.match(r.reason ?? '', /C:\/store\/sessions\/bw-x\.log/);
    const bare = await verifyBead('bw-x', fakeBackend(bead({ outcome: undefined })), fakeWorkspace(), CMDS);
    assert.match(bare.reason ?? '', /no handoff: metadata `outcome` is missing/, 'without an exit record the old wording stays');
  });

  test('bw-anmf: a dispatched session that wrote no handoff (dispatch_started_at set) still names its exit code and output when recorded', async () => {
    const started = { outcome: undefined, dispatch_started_at: '2026-10-17T11:00:00.000Z' };
    const withExit = await verifyBead('bw-x', fakeBackend(bead({ ...started, dispatch_exit_code: '137', dispatch_session_log: 'C:/s/bw-x.log' })), fakeWorkspace(), CMDS);
    assert.match(withExit.reason ?? '', /wrote none/);
    assert.match(withExit.reason ?? '', /exited with status 137/);
    assert.match(withExit.reason ?? '', /C:\/s\/bw-x\.log/);
    const zero = await verifyBead('bw-x', fakeBackend(bead({ ...started, dispatch_exit_code: '0' })), fakeWorkspace(), CMDS);
    assert.match(zero.reason ?? '', /exited with status 0/, 'code 0 is a recorded code');
    const none = await verifyBead('bw-x', fakeBackend(bead(started)), fakeWorkspace(), CMDS);
    assert.doesNotMatch(none.reason ?? '', /exited with status/, 'no recorded exit, nothing claimed');
  });

  test('bw-krsy: a re-slung bead is verified against the previous attempt\'s handoff: handoff_at not later than dispatch_started_at is treated as no handoff, not the old outcome', async () => {
    const stale = await verifyBead(
      'bw-x',
      fakeBackend(bead({ outcome: 'done', handoff_at: '2026-10-17T10:00:00.000Z', dispatch_started_at: '2026-10-17T11:00:00.000Z' })),
      fakeWorkspace(),
      CMDS,
    );
    assert.strictEqual(stale.label, 'dispatch-waiting');
    assert.strictEqual(check(stale, 'handoff').ok, false);
    assert.match(stale.reason ?? '', /no handoff/);
    assert.match(stale.reason ?? '', /earlier attempt/);

    // No handoff_at at all (an attempt from before handoff_at was tracked, or a stripped record) is just as stale.
    const noHandoffAt = await verifyBead('bw-x', fakeBackend(bead({ outcome: 'done', dispatch_started_at: '2026-10-17T11:00:00.000Z' })), fakeWorkspace(), CMDS);
    assert.strictEqual(noHandoffAt.label, 'dispatch-waiting');
    assert.match(check(noHandoffAt, 'handoff').detail, /earlier attempt/);
  });

  test('bw-krsy: a handoff written after this session started (or no dispatch_started_at to compare against) verifies normally', async () => {
    const fresh = await verifyBead(
      'bw-x',
      fakeBackend(bead({ dispatch_started_at: '2026-10-17T11:00:00.000Z', handoff_at: '2026-10-17T11:05:00.000Z' })),
      fakeWorkspace(),
      CMDS,
    );
    assert.strictEqual(fresh.label, 'dispatch-needs-merge');

    // No dispatch_started_at at all (a manual /bead session, never slung): nothing to compare against, so no staleness check.
    const manual = await verifyBead('bw-x', fakeBackend(bead({ handoff_at: '2026-10-17T11:05:00.000Z' })), fakeWorkspace(), CMDS);
    assert.strictEqual(manual.label, 'dispatch-needs-merge');
  });

  test('handoff outcome needs-input: dispatch-waiting (question), question carried, nothing rerun', async () => {
    const issue = bead({ outcome: 'needs-input', question: 'Which glob syntax?' });
    const ran: string[] = [];
    const r = await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace({}, ran), CMDS);
    assert.strictEqual(r.label, 'dispatch-waiting');
    assert.match(r.reason ?? '', /Which glob syntax\?/);
    assert.deepStrictEqual(ran, []);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
  });

  // bw-jbnb.1: handoff contract 6 (kit/hooks/lib/handoff.js) made the structured `decision` the human's ask and
  // `question` an optional legacy field, so a session following the contract writes needs-input with no `question`.
  test('a needs-input handoff with a decision and no question is dispatch-waiting (question), the ask named (bw-jbnb.1)', async () => {
    const decision = { ask: 'Merge now, or hold for the unrelated red test?', options: [{ label: 'Merge now', consequence: 'ships' }, { label: 'Hold', consequence: 'waits' }], recommendation: { option: 'Merge now', why: 'unrelated' } };
    const issue = bead({ outcome: 'needs-input', decision: JSON.stringify(decision) });
    const ran: string[] = [];
    const r = await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace({}, ran), CMDS);
    assert.strictEqual(r.label, 'dispatch-waiting');
    assert.match(r.reason ?? '', /Merge now, or hold for the unrelated red test\?/);
    assert.deepStrictEqual(ran, []);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
  });

  test('a needs-input handoff with a decision absent and no question still fails with the existing message (bw-jbnb.1)', async () => {
    for (const meta of [{ outcome: 'needs-input' }, { outcome: 'needs-input', decision: JSON.stringify({ ask: '' }) }, { outcome: 'needs-input', decision: 'not json' }]) {
      const issue = bead(meta);
      const r = await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace(), CMDS);
      assert.strictEqual(r.label, 'dispatch-waiting', JSON.stringify(meta));
      assert.strictEqual(r.reason, 'handoff: outcome needs-input but no question was given', JSON.stringify(meta));
      assert.deepStrictEqual(issue.labels, ['dispatch-waiting'], JSON.stringify(meta));
    }
  });

  test('acceptance: a criterion with no ac_evidence entry, and one marked not met, fail', async () => {
    const missing = await verifyBead('bw-x', fakeBackend(bead({ ac_evidence: JSON.stringify([GOOD_EVIDENCE[0]]) })), fakeWorkspace(), CMDS);
    assert.strictEqual(missing.label, 'dispatch-waiting');
    assert.match(check(missing, 'acceptance').detail, /criterion 2/);

    const notMet = [GOOD_EVIDENCE[0], { criterion: 2, met: false, evidence: 'not met: ran out of time' }];
    const r = await verifyBead('bw-x', fakeBackend(bead({ ac_evidence: JSON.stringify(notMet) })), fakeWorkspace(), CMDS);
    assert.strictEqual(r.label, 'dispatch-waiting');
    assert.match(check(r, 'acceptance').detail, /criterion 2.*not met/);
  });

  test('[review] criterion (bw-svkc): a review entry passes, its detail names the criterion, the recorded JSON has awaiting_review; one without review fails', async () => {
    const ac = 'A fixture per check\n[review] the screenshot shows the badge';
    const withReview = [GOOD_EVIDENCE[0], { criterion: 2, met: true, evidence: 'ran the demo', review: 'judge docs/x/badge.png' }];
    const issue = bead({ ac_evidence: JSON.stringify(withReview) }, { acceptanceCriteria: ac });
    const r = await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace(), CMDS);
    assert.strictEqual(r.passed, true);
    assert.strictEqual(r.label, 'dispatch-needs-merge');
    assert.match(check(r, 'acceptance').detail, /awaiting review: 2/);
    assert.deepStrictEqual(r.awaiting_review, [2]);
    assert.deepStrictEqual(JSON.parse(issue.metadata?.verify as string).awaiting_review, [2]);

    const none = await verifyBead('bw-x', fakeBackend(bead({}, { acceptanceCriteria: 'A fixture per check\nResults recorded and read back' })), fakeWorkspace(), CMDS);
    assert.strictEqual(none.awaiting_review, undefined);

    const bare = [GOOD_EVIDENCE[0], { criterion: 2, met: true, evidence: 'ran the demo' }];
    const f = await verifyBead('bw-x', fakeBackend(bead({ ac_evidence: JSON.stringify(bare) }, { acceptanceCriteria: ac })), fakeWorkspace(), CMDS);
    assert.strictEqual(f.label, 'dispatch-waiting');
    assert.match(check(f, 'acceptance').detail, /criterion 2.*review/);

    const extra = [{ ...GOOD_EVIDENCE[0], review: 'x' }, ...withReview.slice(1)];
    const g = await verifyBead('bw-x', fakeBackend(bead({ ac_evidence: JSON.stringify(extra) }, { acceptanceCriteria: ac })), fakeWorkspace(), CMDS);
    assert.strictEqual(g.label, 'dispatch-waiting');
  });

  test('rerun: claimed green but the dispatcher rerun fails -> dispatch-waiting (checks-failed), with the failing command and counts', async () => {
    const issue = bead({ summary: 'all tests pass' });
    const runs = { 'npm test': { exitCode: 1, output: '  41 passing (2s)\n  3 failing\n' } };
    const r = await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace({ runs }), CMDS);
    assert.strictEqual(r.label, 'dispatch-waiting');
    assert.strictEqual(check(r, 'handoff').ok, true);
    assert.strictEqual(check(r, 'acceptance').ok, true);
    const rerun = check(r, 'rerun');
    assert.strictEqual(rerun.ok, false);
    assert.match(rerun.detail, /npm test/);
    assert.match(rerun.detail, /41 passing/);
    assert.match(rerun.detail, /3 failing/);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.match(JSON.parse(issue.metadata?.verify as string).reason, /rerun/);
  });

  // bw-xyyk: the count is the runner's own summary, not every "N failing" the log prints.
  test('a run\'s failing count is the runner\'s own summary: fixture output of the extest reporter\'s tests is not counted', () => {
    const fixtureOutput = [
      '  Graph', '    √ passes', '    1) fails', '',
      '  1 passing (2ms)', '  1 pending', '  1 failing', '',
      '  1) Graph', '       fails:', '     Error: age stamp not amber yet', '',
      '✔ extest-results-reporter writes counts (19.2ms)',
      '  0 passing (1ms)', '  1 failing', '  1) "before all" hook: rootBefore in "{root}":',
      '✔ the focus probe reports the focused control (0.5ms)',
      'ℹ tests 770', 'ℹ suites 0', 'ℹ pass 770', 'ℹ fail 0', 'ℹ cancelled 0', '',
    ].join('\n');
    assert.deepStrictEqual(runnerCounts(fixtureOutput), { passing: 770, failing: 0 });
    // a mocha log: a fixture's summary earlier in the output, the run's own last; its absent failing line means none
    const mocha = '  2 passing (1ms)\n  1 failing\n\nrun the host\n  15 passing (33s)\n';
    assert.deepStrictEqual(runnerCounts(mocha), { passing: 15 });
    assert.deepStrictEqual(runnerCounts('  41 passing (2s)\n  3 failing\n\n  1) x\n'), { passing: 41, failing: 3 }, 'a real mocha failure still counts');
    assert.deepStrictEqual(runnerCounts('no summary here: 4 failing by hand'), {}, 'a stray phrase is not a summary');
  });

  // bw-ubpg: a run with a mocha half and a node:test half reports both, and none of the fixture summaries between them.
  test('a run\'s counts are its own mocha and node:test totals: the bw-vbsy.13 log excerpt with reporter fixtures', () => {
    const excerpt = fs.readFileSync(path.resolve(__dirname, '../../../../src/test/fixtures/verify-log-reporter-fixtures.log'), 'utf8');
    assert.deepStrictEqual(runnerCounts(excerpt), { passing: 4839 + 752, failing: 0 });
    // the run's own mocha failures count beside a clean node half, and each timestamped run in one command adds up
    const failed = '[  24.6s]   40 passing (24s)\n[  24.6s]   3 failing\nℹ pass 752\nℹ fail 0\n';
    assert.deepStrictEqual(runnerCounts(failed), { passing: 792, failing: 3 });
    const twice = '[   2.0s]   10 passing (2s)\n[   2.0s]   1 failing\n[  33.0s]   15 passing (33s)\n';
    assert.deepStrictEqual(runnerCounts(twice), { passing: 25, failing: 1 });
  });

  test('rerun: commands run in order, pass counts recorded; no configured commands fails rather than passing unverified', async () => {
    const ran: string[] = [];
    const runs = { 'npm test': { exitCode: 0, output: '  44 passing (2s)\n' } };
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ runs }, ran), CMDS);
    assert.deepStrictEqual(ran, ['npm run compile', 'npm test']);
    assert.match(check(r, 'rerun').detail, /44 passing/);

    const none = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace(), { commands: [] });
    assert.strictEqual(none.label, 'dispatch-waiting');
    assert.match(check(none, 'rerun').detail, /no build\/test commands configured/);
  });

  test('bw-cxgh AC1: the unconfigured-rerun detail names the per-user project settings file and the cockpit action, not the retired VS Code setting', async () => {
    const none = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace(), { commands: [] });
    const detail = check(none, 'rerun').detail;
    assert.match(detail, /no build\/test commands configured/);
    assert.ok(detail.includes('~/.beadweaver/projects/'), detail);
    assert.ok(detail.includes('Beadweaver: Open Project Settings'), detail);
    assert.ok(!detail.includes('beadweaver.lite.verifyCommands'), detail);
    assert.ok(checkSummary(none.checks).includes('rerun: no verify commands configured'), 'the one-line summary still shows the short hint');
  });

  test('bw-zgdn AC1: a command with paths runs only when the bead changed one of them; a command without paths always runs', async () => {
    const commandPaths = { 'npm run test:kit': ['kit/'] };
    const cmds = { commands: ['npm run compile', 'npm test', 'npm run test:kit'], commandPaths };
    const docs: ChangedFile[] = [{ path: 'docs/design/index.md', status: 'modified' }];
    const ran: string[] = [];
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ files: docs }, ran), cmds);
    assert.deepStrictEqual(ran, ['npm run compile', 'npm test'], 'a docs-only bead runs compile and unit only');
    assert.strictEqual(check(r, 'rerun').ok, true);
    assert.match(check(r, 'rerun').detail, /skipped.*npm run test:kit/, 'the skipped tier is named, not silently absent');

    const kitRan: string[] = [];
    await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ files: [...docs, { path: 'kit/hooks/bd-claim.js', status: 'modified' }] }, kitRan), cmds);
    assert.deepStrictEqual(kitRan, ['npm run compile', 'npm test', 'npm run test:kit'], 'touching kit/ also runs the kit tier');
  });

  test('bw-zgdn: a deletion under the paths selects the tier; a "!" path excludes; an empty commandPaths changes nothing', async () => {
    const del: ChangedFile[] = [{ path: 'kit/old.js', status: 'deleted' }];
    const ran: string[] = [];
    await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ files: del }, ran), { commands: ['a', 'b'], commandPaths: { b: ['kit/'] } });
    assert.deepStrictEqual(ran, ['a', 'b']);

    const excl: string[] = [];
    await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ files: [{ path: 'kit/test/x.js', status: 'added' }] }, excl), { commands: ['a', 'b'], commandPaths: { b: ['kit/', '!kit/test/'] } });
    assert.deepStrictEqual(excl, ['a']);

    const none: string[] = [];
    await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({}, none), { commands: ['a', 'b'], commandPaths: {} });
    assert.deepStrictEqual(none, ['a', 'b']);
  });

  test('bw-zgdn: when every configured command is path-gated and none is selected, rerun passes and says nothing ran', async () => {
    const ran: string[] = [];
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ files: [{ path: 'docs/a.md', status: 'added' }] }, ran), { commands: ['b'], commandPaths: { b: ['kit/'] } });
    assert.deepStrictEqual(ran, []);
    assert.strictEqual(check(r, 'rerun').ok, true);
    assert.match(check(r, 'rerun').detail, /no command selected by the changed paths/);
  });

  test('bw-fgum: a failing command detail includes the tail of its output; a passing one does not', async () => {
    const long = 'x'.repeat(3000) + 'TAIL-MARKER';
    const runs = { 'npm test': { exitCode: 1, output: long } };
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ runs }), CMDS);
    const detail = check(r, 'rerun').detail;
    assert.match(detail, /TAIL-MARKER/);
    assert.ok(!detail.includes('x'.repeat(3000)), 'the full output is not inlined, only its tail');
    assert.ok(!detail.includes('npm run compile\n'), 'a passing command carries no output in the detail');
  });

  test('bw-fgum: ws.logPath() is recorded on the result and in the stored metadata, on a pass and on a failure', async () => {
    const passIssue = bead();
    const passWs: VerifyWorkspace = { ...fakeWorkspace(), async logPath() { return 'C:/repo/.git/beadweaver/verify-logs/bw-x/run.log'; } };
    const pass = await verifyBead('bw-x', fakeBackend(passIssue), passWs, CMDS);
    assert.strictEqual(pass.logPath, 'C:/repo/.git/beadweaver/verify-logs/bw-x/run.log');
    assert.strictEqual(JSON.parse(passIssue.metadata?.verify as string).logPath, 'C:/repo/.git/beadweaver/verify-logs/bw-x/run.log');

    const failIssue = bead();
    const failWs: VerifyWorkspace = { ...fakeWorkspace({ runs: { 'npm test': { exitCode: 1, output: 'boom' } } }), async logPath() { return 'C:/repo/.git/beadweaver/verify-logs/bw-x/run2.log'; } };
    const fail = await verifyBead('bw-x', fakeBackend(failIssue), failWs, CMDS);
    assert.strictEqual(fail.logPath, 'C:/repo/.git/beadweaver/verify-logs/bw-x/run2.log');
    assert.strictEqual(JSON.parse(failIssue.metadata?.verify as string).logPath, 'C:/repo/.git/beadweaver/verify-logs/bw-x/run2.log');
  });

  test('test integrity: a deleted test file fails unless tests_touched names it with a reason', async () => {
    const files: ChangedFile[] = [{ path: 'src/test/suite/dispatch/old.test.ts', status: 'deleted' }];
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ files }), CMDS);
    assert.strictEqual(r.label, 'dispatch-waiting');
    assert.match(check(r, 'test-integrity').detail, /old\.test\.ts.*deleted/);

    const declared = JSON.stringify([{ test: 'src/test/suite/dispatch/old.test.ts', reason: 'superseded by verify.test.ts' }]);
    const ok = await verifyBead('bw-x', fakeBackend(bead({ tests_touched: declared })), fakeWorkspace({ files }), CMDS);
    assert.strictEqual(check(ok, 'test-integrity').ok, true);
  });

  test('test integrity: a new skip/only marker fails; ordinary added lines do not', async () => {
    for (const text of ["  it.skip('x', () => {});", "  suite.only('x', () => {});", "  xit('x', () => {});", "  test.skip('x')"]) {
      const added = [{ path: 'src/test/suite/a.test.ts', text }];
      const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ added }), CMDS);
      assert.strictEqual(r.label, 'dispatch-waiting', text);
      assert.match(check(r, 'test-integrity').detail, /a\.test\.ts.*skip\/only/, text);
    }
    const fine = [{ path: 'src/test/suite/a.test.ts', text: "  test('skips nothing', () => {});" }];
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ added: fine }), CMDS);
    assert.strictEqual(check(r, 'test-integrity').ok, true);
  });

  // bw-veex: a rebase session deleted main's 'every box at one x' test as superseded, unasked, and the rule it encoded broke.
  const RULE = "  test('layoutBeads (Dependencies view): every box at one x, each below the last', async () => {";
  const RULE_FILE = 'src/test/suite/views/dependencyLayout.test.ts';

  test('test integrity: a test removed from a file that stays fails, naming the test, unless tests_touched names it with a reason (bw-veex)', async () => {
    const removed = [{ path: RULE_FILE, text: RULE }];
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ removed }), CMDS);
    assert.strictEqual(r.label, 'dispatch-waiting');
    assert.match(check(r, 'test-integrity').detail, /every box at one x, each below the last.*removed without a tests_touched entry/);

    for (const test of [RULE_FILE, 'every box at one x']) {
      const declared = JSON.stringify([{ test, reason: 'the rule moved to the band layout' }]);
      const ok = await verifyBead('bw-x', fakeBackend(bead({ tests_touched: declared })), fakeWorkspace({ removed }), CMDS);
      assert.strictEqual(check(ok, 'test-integrity').ok, true, test);
    }
  });

  test('test integrity: a test removed and re-added under the same name (an edited body) is not a removal (bw-veex)', async () => {
    const removed = [{ path: RULE_FILE, text: RULE }];
    const added = [{ path: RULE_FILE, text: RULE }];
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ removed, added }), CMDS);
    assert.strictEqual(check(r, 'test-integrity').ok, true);
  });

  test('test integrity: removed lines that are not tests, or are not in a test file, do not fail (bw-veex)', async () => {
    const removed = [
      { path: RULE_FILE, text: '    assert.strictEqual(a, b);' },
      { path: 'src/views/dependencyLayout.ts', text: "  test('not a test file', () => {})" },
    ];
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ removed }), CMDS);
    assert.strictEqual(check(r, 'test-integrity').ok, true);
  });

  test('test integrity: a test removed from a deleted file is one finding, not two (bw-veex)', async () => {
    const files: ChangedFile[] = [{ path: RULE_FILE, status: 'deleted' }];
    const removed = [{ path: RULE_FILE, text: RULE }];
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ files, removed }), CMDS);
    assert.strictEqual(check(r, 'test-integrity').detail.split(';').length, 1, check(r, 'test-integrity').detail);
  });

  // bw-xrxu: a removal no tests_touched entry matches goes to an independent judge; its verdict is recorded either way.
  const JUDGED = { ...CMDS };
  const verdict = (legitimate: boolean) => async () => ({ legitimate, reason: legitimate ? 'AC4 removes the rule' : 'nothing replaces the rule', citation: legitimate ? 'criterion 2: Results recorded' : '' });

  test('removal judge: a legitimate verdict passes test-integrity and is recorded on the check and the verify record with its reason and citation (bw-xrxu)', async () => {
    const removed = [{ path: RULE_FILE, text: RULE }];
    const requests: unknown[] = [];
    const issue = bead();
    const r = await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace({ removed }), { ...JUDGED, judgeRemoval: async (q) => { requests.push(q); return verdict(true)(); } });
    const c = check(r, 'test-integrity');
    assert.strictEqual(c.ok, true);
    assert.strictEqual(c.removals?.[0].legitimate, true);
    assert.match(c.detail, /accepted by the independent check: AC4 removes the rule \(criterion 2: Results recorded\)/);
    const stored = JSON.parse(String(issue.metadata?.verify)).checks.find((x: CheckResult) => x.name === 'test-integrity');
    assert.strictEqual(stored.removals[0].citation, 'criterion 2: Results recorded');
    const q = requests[0] as { name: string; criteria: string; removedLines: string[]; summary: string };
    assert.match(q.name, /every box at one x/);
    assert.strictEqual(q.criteria, 'A fixture per check\nResults recorded and read back');
    assert.deepStrictEqual(q.removedLines, [RULE]);
    assert.strictEqual(q.summary, 'built it');
  });

  test('removal judge: an illegitimate verdict, a judge that throws and no judge at all each fail it as before, naming the test (bw-xrxu)', async () => {
    const removed = [{ path: RULE_FILE, text: RULE }];
    for (const judgeRemoval of [verdict(false), async () => { throw new Error('claude exited 1'); }, undefined]) {
      const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ removed }), { ...JUDGED, ...(judgeRemoval ? { judgeRemoval } : {}) });
      const c = check(r, 'test-integrity');
      assert.strictEqual(r.label, 'dispatch-waiting');
      assert.strictEqual(c.ok, false);
      assert.match(c.detail, /every box at one x, each below the last.*removed without a tests_touched entry/);
      if (judgeRemoval) {
        assert.strictEqual(c.removals?.[0].legitimate, false);
        assert.match(c.detail, /not accepted by the independent check/);
      } else {
        assert.strictEqual(c.removals, undefined);
      }
    }
  });

  test('removal judge: a legitimate verdict without a citation is not a pass (bw-xrxu)', async () => {
    const removed = [{ path: RULE_FILE, text: RULE }];
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ removed }), { ...JUDGED, judgeRemoval: async () => ({ legitimate: true, reason: 'fine', citation: '' }) });
    assert.strictEqual(check(r, 'test-integrity').ok, false);
  });

  test('removal judge: a skip/only marker and a deleted test file never reach the judge and behave as before (bw-xrxu)', async () => {
    let asked = 0;
    const judgeRemoval = async () => { asked++; return verdict(true)(); };
    const skip = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ added: [{ path: 'src/test/suite/a.test.ts', text: `  it${'.'}skip('x', () => {});` }] }), { ...JUDGED, judgeRemoval });
    assert.match(check(skip, 'test-integrity').detail, /a\.test\.ts.*skip\/only/);
    const only = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ added: [{ path: 'src/test/suite/a.test.ts', text: `  suite${'.'}only('x', () => {});` }] }), { ...JUDGED, judgeRemoval });
    assert.strictEqual(check(only, 'test-integrity').ok, false);
    const files: ChangedFile[] = [{ path: RULE_FILE, status: 'deleted' }];
    const del = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ files, removed: [{ path: RULE_FILE, text: RULE }] }), { ...JUDGED, judgeRemoval });
    assert.match(check(del, 'test-integrity').detail, /dependencyLayout\.test\.ts deleted without a tests_touched entry/);
    assert.strictEqual(asked, 0);
  });

  test('removal judge: the bw-peny case, three removals no entry matches and an acceptance criterion requiring them, passes through the judge (bw-xrxu)', async () => {
    const file = 'src/test/suite/views/epicRail.test.ts';
    const removed = ['Hide epics button hides the rail', 'Hide epics button label flips', 'epic rail stays visible'].map((n) => ({ path: file, text: `  test('${n}', () => {` }));
    // The entries use 'file: name' text, which the string rule never matched (the bw-peny failure).
    const touched = JSON.stringify([{ test: `${file}: Hide epics`, reason: 'AC4 removes the button and rail' }]);
    const issue = bead({ tests_touched: touched }, { acceptanceCriteria: 'A fixture per check\nResults recorded and read back' });
    const asked: string[] = [];
    const r = await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace({ removed }), { ...JUDGED, judgeRemoval: async (q) => { asked.push(q.name); return { legitimate: true, reason: 'AC removes the Hide epics button and rail', citation: 'criterion 2' }; } });
    assert.strictEqual(check(r, 'test-integrity').ok, true);
    assert.strictEqual(asked.length, 3);
    assert.strictEqual(check(r, 'test-integrity').removals?.length, 3);
    assert.strictEqual(r.label, 'dispatch-needs-merge');
  });

  test('removal judge: only the removals the judge refuses fail; accepted ones are not named in the failure (bw-xrxu)', async () => {
    const removed = [{ path: RULE_FILE, text: "  test('rule one', () => {" }, { path: RULE_FILE, text: "  test('rule two', () => {" }];
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ removed }), { ...JUDGED, judgeRemoval: async (q) => (q.name === 'rule one' ? verdict(true)() : verdict(false)()) });
    const c = check(r, 'test-integrity');
    assert.strictEqual(c.ok, false);
    assert.match(c.detail, /test "rule two" removed without a tests_touched entry/);
    assert.doesNotMatch(c.detail, /test "rule one" removed without/);
  });

  test('test integrity: a tests_touched entry without a reason fails', async () => {
    const touched = JSON.stringify([{ test: 'src/test/suite/a.test.ts', reason: '  ' }]);
    const r = await verifyBead('bw-x', fakeBackend(bead({ tests_touched: touched })), fakeWorkspace(), CMDS);
    assert.strictEqual(r.label, 'dispatch-waiting');
    assert.match(check(r, 'test-integrity').detail, /a\.test\.ts.*no reason/);
  });

  test('no footprint check: a declared footprint is ignored, files outside it do not warn, and metadata.footprint is never written', async () => {
    const declared = JSON.stringify(['src/dispatch/verify.ts']);
    const issue = bead({ footprint: declared });
    const calls: string[] = [];
    const files: ChangedFile[] = [
      { path: 'src/dispatch/verify.ts', status: 'added' },
      { path: 'package.json', status: 'modified' },
    ];
    const r = await verifyBead('bw-x', fakeBackend(issue, calls), fakeWorkspace({ files }), CMDS);
    assert.strictEqual(r.label, 'dispatch-needs-merge');
    assert.ok(!r.checks.some((c) => c.name === ('footprint' as string)));
    assert.ok(!r.checks.some((c) => c.warning));
    assert.ok(!calls.includes('meta footprint'));
    assert.strictEqual(issue.metadata?.footprint, declared);
  });

  test('failures are all reported, not just the first, once the handoff is acceptable', async () => {
    const files: ChangedFile[] = [{ path: 'src/test/suite/a.test.ts', status: 'deleted' }];
    const runs = { 'npm test': { exitCode: 2, output: '' } };
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ files, runs }), CMDS);
    assert.strictEqual(check(r, 'rerun').ok, false);
    assert.strictEqual(check(r, 'test-integrity').ok, false);
    assert.match(r.reason ?? '', /rerun/);
    assert.match(r.reason ?? '', /test-integrity/);
  });

  test('rebase conflict: dispatch-waiting (conflict) with a distinct rebase check naming the files; nothing rerun; workspace disposed', async () => {
    const ran: string[] = [];
    const log: string[] = [];
    const ws: VerifyWorkspace = {
      ...fakeWorkspace({}, ran),
      async prepare() {
        log.push('prepare');
        return { ok: false, conflicts: ['src/a.ts', 'docs/b.md'] };
      },
      async dispose() {
        log.push('dispose');
      },
    };
    const issue = bead();
    const r = await verifyBead('bw-x', fakeBackend(issue), ws, CMDS);
    assert.strictEqual(r.label, 'dispatch-waiting');
    assert.strictEqual(r.waitingReason, 'conflict');
    assert.strictEqual(issue.metadata?.waiting_reason, 'conflict');
    const c = check(r, 'merge');
    assert.strictEqual(c.ok, false);
    assert.match(c.detail, /src\/a\.ts/);
    assert.match(c.detail, /docs\/b\.md/);
    assert.match(r.reason ?? '', /merge: .*src\/a\.ts/);
    assert.deepStrictEqual(ran, []);
    assert.deepStrictEqual(log, ['prepare', 'dispose']);
  });

  test('prepared workspace: a merge check passes, checks run, and dispose runs after a pass, a failure and a throw', async () => {
    for (const mode of ['pass', 'fail', 'throw']) {
      const log: string[] = [];
      const base = fakeWorkspace({ runs: mode === 'fail' ? { 'npm test': { exitCode: 1, output: '' } } : {} });
      const ws: VerifyWorkspace = {
        ...base,
        async prepare() {
          log.push('prepare');
          return { ok: true };
        },
        async run(command) {
          if (mode === 'throw') {
            throw new Error('boom');
          }
          return base.run(command);
        },
        async dispose() {
          log.push('dispose');
        },
      };
      const r = await verifyBead('bw-x', fakeBackend(bead()), ws, CMDS);
      assert.strictEqual(check(r, 'merge').ok, true, mode);
      assert.strictEqual(r.passed, mode === 'pass', mode);
      assert.deepStrictEqual(log, ['prepare', 'dispose'], mode);
    }
  });

  test('bw-ayun: a dependency install that failed during prepare is its own rerun failure; the configured commands never run', async () => {
    const ran: string[] = [];
    const ws: VerifyWorkspace = {
      ...fakeWorkspace({}, ran),
      async prepare() {
        return { ok: true };
      },
      async dependencyRepair() {
        return { ok: false, detail: 'node_modules did not match package-lock.json; npm ci failed (exit 1): ECONNREFUSED' };
      },
    };
    const r = await verifyBead('bw-x', fakeBackend(bead()), ws, CMDS);
    assert.strictEqual(r.label, 'dispatch-waiting');
    const rerun = check(r, 'rerun');
    assert.strictEqual(rerun.ok, false);
    assert.match(rerun.detail, /^dependency install failed:/);
    assert.match(rerun.detail, /ECONNREFUSED/);
    assert.deepStrictEqual(ran, [], 'the configured commands are not run when dependencies could not be installed');
  });

  test('bw-ayun: a dependency install that succeeded during prepare is noted in the rerun detail; the configured commands still run and can pass', async () => {
    const ran: string[] = [];
    const ws: VerifyWorkspace = {
      ...fakeWorkspace({ runs: { 'npm test': { exitCode: 0, output: '9 passing' } } }, ran),
      async prepare() {
        return { ok: true };
      },
      async dependencyRepair() {
        return { ok: true, detail: 'ran npm ci' };
      },
    };
    const r = await verifyBead('bw-x', fakeBackend(bead()), ws, CMDS);
    assert.strictEqual(r.label, 'dispatch-needs-merge');
    assert.deepStrictEqual(ran, ['npm run compile', 'npm test']);
    assert.match(check(r, 'rerun').detail, /^dependencies repaired \(ran npm ci\)/);
    assert.match(check(r, 'rerun').detail, /9 passing/);
  });
});

suite('criteriaOf (bw-xmqt): inline numbering is several criteria', () => {
  test('splits "1. a 2. b 3. c" into three; a version number or plain paragraph stays one', () => {
    assert.deepStrictEqual(criteriaOf('1. a 2. b 3. c'), ['a', 'b', 'c']);
    assert.deepStrictEqual(criteriaOf('keep version 1.2 working'), ['keep version 1.2 working']);
    assert.deepStrictEqual(criteriaOf('a single unnumbered paragraph'), ['a single unnumbered paragraph']);
  });

  test('bw-cwtp.1: a rewritten criterion (plain claim, " Checked by: <test>", or a [review] yes/no question) stays one line and one criterion', () => {
    const claim = 'A parked merge shows a banner naming the reason. Checked by: decisionHtml.test.ts "parked banner".';
    const review = '[review] Does the banner read as a warning? Yes if it says what happened and what to do. No if it only names an error code.';
    assert.deepStrictEqual(criteriaOf(claim), [claim]);
    assert.deepStrictEqual(criteriaOf(review), [review]);
    assert.deepStrictEqual(criteriaOf(`${claim}\n${review}`), [claim, review]);
  });
});

suite('decisionOf (bw-bmtp.2): one decision for every your-move bead', () => {
  const ISSUE = { id: 'bw-x', acceptanceCriteria: 'First criterion\nSecond criterion' } as unknown as Issue;

  const STORED_DECISION = {
    ask: 'Which approach should the fix take?',
    options: [
      { label: 'Patch here', consequence: 'Fixes it locally but leaves the root cause.' },
      { label: 'Refactor', consequence: 'Fixes the root cause but touches more files.' },
    ],
    recommendation: { option: 'Refactor', why: 'The root cause will recur otherwise.' },
    if_unanswered: 'Nothing changes until you answer.',
  };

  test('bw-bmtp.2 AC1: a handoff carrying its own decision is returned unchanged, whether the bead is blocked or needs-input', () => {
    for (const labels of [['dispatch-failed'], ['dispatch-needs-input']]) {
      const meta = { outcome: labels[0] === 'dispatch-failed' ? 'blocked' : 'needs-input', decision: JSON.stringify(STORED_DECISION) };
      const d = decisionOf({ ...ISSUE, labels }, meta);
      assert.deepStrictEqual(d?.ask, STORED_DECISION.ask);
      assert.deepStrictEqual(d?.options, STORED_DECISION.options);
      assert.deepStrictEqual(d?.recommendation, STORED_DECISION.recommendation);
      assert.strictEqual(d?.if_unanswered, STORED_DECISION.if_unanswered);
    }
  });

  test('bw-beyk (was bw-bmtp.2 AC2): a verify failure with no stored decision gets a system-written one whose options are what a click now does: Fix it, Explain first, Discuss', () => {
    const meta = { outcome: 'done', verify: JSON.stringify({ checks: [{ name: 'rerun', ok: false, detail: '`npm test` exit 1' }] }) };
    const d = decisionOf({ ...ISSUE, labels: ['dispatch-failed'] }, meta);
    assert.deepStrictEqual(d?.options.map((o) => o.label), ['Fix it in this session', 'Explain the failure first', 'Discuss']);
    // bw-eptd.6/.7 removed Retry, Send back and Take over; a click now only types the choice into the session.
    assert.ok(!d?.options.some((o) => /\b(Retry|Send back|Take over)\b/.test(o.label) || /Opens a terminal|automatic retry/.test(o.consequence)), JSON.stringify(d?.options));
  });

  test('bw-beyk (was bw-bmtp.2 AC2): Fix it is recommended only while the system\'s one automatic retry is unused', () => {
    const meta = { outcome: 'done', verify: JSON.stringify({ checks: [{ name: 'rerun', ok: false, detail: '`npm test` exit 1' }] }) };
    const unused = decisionOf({ ...ISSUE, labels: ['dispatch-failed'] }, meta);
    assert.strictEqual(unused?.recommendation.option, 'Fix it in this session');

    const spent = decisionOf({ ...ISSUE, labels: ['dispatch-failed'] }, { ...meta, dispatch_retry_count: '1' });
    assert.strictEqual(spent?.recommendation.option, 'Explain the failure first');
  });

  test('bw-bmtp.2 AC3: a legacy question-only handoff (no decision) yields ask = the question and a single Discuss option', () => {
    const d = decisionOf({ ...ISSUE, labels: ['dispatch-needs-input'] }, { outcome: 'needs-input', question: 'Which port should it bind to?' });
    assert.strictEqual(d?.ask, 'Which port should it bind to?');
    assert.deepStrictEqual(d?.options, [{ label: 'Discuss', consequence: 'Opens the session to talk it through before anything changes.' }]);
    assert.strictEqual(d?.recommendation.option, 'Discuss');
  });

  test('bw-bmtp.2 AC4: evidence, the verify log path and the failing command\'s output tail are in detail, never in ask', () => {
    const meta = {
      outcome: 'done',
      verify: JSON.stringify({ logPath: 'C:/store/sessions/bw-x-verify.log', checks: [{ name: 'rerun', ok: false, detail: '`npm test` exit 1\n1 failing: boom at line 12' }] }),
    };
    const d = decisionOf({ ...ISSUE, labels: ['dispatch-failed'] }, meta);
    assert.doesNotMatch(d?.ask ?? '', /C:\/store\/sessions/);
    assert.doesNotMatch(d?.ask ?? '', /1 failing: boom at line 12/);
    assert.match(d?.detail ?? '', /Full output: C:\/store\/sessions\/bw-x-verify\.log/);
    assert.match(d?.detail ?? '', /1 failing: boom at line 12/);
  });

  test('a bead not in a your-move state (no dispatch-needs-input/dispatch-failed label) has no decision', () => {
    assert.strictEqual(decisionOf({ ...ISSUE, labels: ['dispatch-running'] }, {}), undefined);
  });

  test('a legacy needs-input handoff with no question and no decision has no decision to show', () => {
    assert.strictEqual(decisionOf({ ...ISSUE, labels: ['dispatch-needs-input'] }, { outcome: 'needs-input' }), undefined);
  });

  test('bw-eptd.3: dispatch-waiting reads the same way by its reason: a question is the question, a failure the system decision', () => {
    const q = decisionOf({ ...ISSUE, labels: ['dispatch-waiting'], metadata: { waiting_reason: 'question' } }, { outcome: 'needs-input', question: 'Which port?' });
    assert.strictEqual(q?.ask, 'Which port?');
    const f = decisionOf({ ...ISSUE, labels: ['dispatch-waiting'], metadata: { waiting_reason: 'checks-failed' } }, { outcome: 'done' });
    assert.ok(f?.options.some((o) => o.label === 'Fix it in this session'), JSON.stringify(f));
  });
});

suite('checkSummary (bw-jmqz.2): a one-line summary of which verify checks ran and how they ended', () => {
  const ALL_PASS: CheckResult[] = [
    { name: 'handoff', ok: true, detail: 'outcome done: built it' },
    { name: 'acceptance', ok: true, detail: '2 criteria, all with evidence' },
    { name: 'rerun', ok: true, detail: '`npm test` exit 0 (10 passing)' },
    { name: 'test-integrity', ok: true, detail: 'no deleted tests, no new skip/only markers, every tests_touched entry has a reason' },
  ];

  test('all passed: every check named alone, count is N of N', () => {
    assert.strictEqual(checkSummary(ALL_PASS), 'Verified: handoff, evidence, rerun, integrity (4 of 4)');
  });

  test('one failed: named with its detail; passed ones stay bare; count drops', () => {
    const checks = ALL_PASS.map((c) => (c.name === 'test-integrity' ? { ...c, ok: false, detail: 'a.test.ts deleted without a tests_touched entry' } : c));
    assert.strictEqual(checkSummary(checks), 'Verified: handoff, evidence, rerun, integrity: a.test.ts deleted without a tests_touched entry (3 of 4)');
  });

  test('rerun skipped (batch merge): named as such, with its detail, not treated as a generic failure', () => {
    const checks = ALL_PASS.map((c) => (c.name === 'rerun' ? { ...c, ok: false, detail: 'skipped (batch)' } : c));
    assert.strictEqual(checkSummary(checks), 'Verified: handoff, evidence, rerun: skipped (batch), integrity (3 of 4)');
  });

  test('rerun unconfigured: named as a short configuration hint, not the full detail', () => {
    const checks = ALL_PASS.map((c) =>
      c.name === 'rerun' ? { ...c, ok: false, detail: 'no build/test commands configured: nothing to rerun, so nothing is verified' } : c,
    );
    const summary = checkSummary(checks);
    assert.strictEqual(summary, 'Verified: handoff, evidence, rerun: no verify commands configured, integrity (3 of 4)');
    assert.ok(!summary.includes('beadweaver.lite.verifyCommands'), 'the long configuration detail is not inlined');
  });

  test('a multi-line detail (bw-fgum tail output) stays on one line: only the first line is shown', () => {
    const checks = ALL_PASS.map((c) => (c.name === 'rerun' ? { ...c, ok: false, detail: '`npm test` exit 1 (3 failing)\n  1) a thing\n     AssertionError' } : c));
    const summary = checkSummary(checks);
    assert.ok(summary.includes('rerun: `npm test` exit 1 (3 failing)'));
    assert.ok(!summary.includes('AssertionError'));
    assert.ok(!summary.includes('\n'), 'the summary is one line');
  });

  test('no checks at all: says so rather than an empty parenthesis', () => {
    assert.strictEqual(checkSummary([]), 'Verified: no checks ran');
  });

  test('a real verifyBead run: checkSummary(result.checks) reads back from the all-pass fixture', async () => {
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace(), CMDS);
    assert.strictEqual(checkSummary(r.checks), 'Verified: handoff, evidence, rerun, integrity, media (5 of 5)');
  });
});

suite('bw-ajwn.3: verify check step events and CommandRun.durationMs', () => {
  const steps = (recorded: Array<[string, BeadEvent]>) =>
    recorded.filter(([, e]) => e.kind === 'step').map(([, e]) => `${(e as { step: string }).step} ${(e as { edge: string }).edge}`);

  test('each check (handoff, acceptance, merge, rerun, test-integrity) emits a started/ended step pair, in order', async () => {
    const ws: VerifyWorkspace = {
      ...fakeWorkspace(),
      async prepare() {
        return { ok: true };
      },
    };
    const recorded: Array<[string, BeadEvent]> = [];
    const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
    const r = await checkBead(bead(), ws, { ...CMDS, events });

    assert.strictEqual(r.passed, true);
    assert.deepStrictEqual(steps(recorded), [
      'handoff started',
      'handoff ended',
      'acceptance started',
      'acceptance ended',
      'merge started',
      'merge ended',
      'rerun started',
      'rerun ended',
      'test-integrity started',
      'test-integrity ended',
      'media started',
      'media ended',
    ]);
    assert.deepStrictEqual(
      recorded.filter(([, e]) => e.kind === 'step' && e.edge === 'ended').map(([, e]) => (e as { outcome?: string }).outcome),
      ['passed', 'passed', 'passed', 'passed', 'passed', 'passed'],
    );
  });

  test('a failing check still gets its started/ended pair, with a failed outcome and a detail', async () => {
    const recorded: Array<[string, BeadEvent]> = [];
    const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
    const failing = bead({ ac_evidence: JSON.stringify([GOOD_EVIDENCE[0]]) }); // no ac_evidence for criterion 2
    const r = await checkBead(failing, fakeWorkspace(), { ...CMDS, events });

    assert.strictEqual(r.passed, false);
    const ended = recorded.find(([, e]) => e.kind === 'step' && e.step === 'acceptance' && e.edge === 'ended');
    assert.ok(ended, 'no ended step recorded for acceptance');
    assert.strictEqual((ended![1] as { outcome?: string }).outcome, 'failed');
    assert.match(String((ended![1] as { detail?: string }).detail), /criterion 2 has no ac_evidence/);
  });

  test('only the handoff check runs (and gets its own step pair) when the handoff is not a finished done', async () => {
    const recorded: Array<[string, BeadEvent]> = [];
    const events = { record: async (id: string, event: BeadEvent) => void recorded.push([id, event]) };
    const r = await checkBead(bead({ outcome: 'blocked', summary: 'stuck on X' }), fakeWorkspace(), { ...CMDS, events });

    assert.strictEqual(r.passed, false);
    assert.deepStrictEqual(steps(recorded), ['handoff started', 'handoff ended']);
    const [, ended] = recorded[1];
    assert.strictEqual((ended as { outcome?: string }).outcome, 'failed');
  });

  test('CommandRun.durationMs is set for every configured command', async () => {
    let t = 0;
    const now = () => (t += 10);
    const r = await checkBead(bead(), fakeWorkspace({ runs: { 'npm test': { exitCode: 0, output: '9 passing' } } }), { ...CMDS, now });

    const rerun = check(r, 'rerun');
    assert.strictEqual(rerun.runs?.length, 2);
    for (const run of rerun.runs ?? []) {
      assert.strictEqual(run.durationMs, 10, run.command);
    }
  });
});

suite('one dispatch-* label per bead after any verify outcome (bw-rdcs.17)', () => {
  const dispatchLabels = (i: Issue) => (i.labels ?? []).filter((l) => l.startsWith('dispatch-'));
  const FAIL_RUN = { 'npm test': { exitCode: 1, output: '' } };

  const OUTCOMES: { name: string; meta: Record<string, unknown>; runs?: Record<string, { exitCode: number; output: string }>; label: string }[] = [
    { name: 'pass', meta: {}, label: 'dispatch-needs-merge' },
    { name: 'rerun fails', meta: {}, runs: FAIL_RUN, label: 'dispatch-waiting' },
    { name: 'handoff blocked', meta: { outcome: 'blocked' }, label: 'dispatch-waiting' },
    { name: 'needs-input', meta: { outcome: 'needs-input', question: 'which?' }, label: 'dispatch-waiting' },
  ];
  const STARTS = [['dispatch-running'], ['dispatch-retrying'], ['dispatch-retrying', 'dispatch-waiting'], ['dispatch-running', 'dispatch-human']];

  for (const o of OUTCOMES) {
    for (const start of STARTS) {
      test(`${o.name} from [${start.join(', ')}] leaves exactly ${o.label}`, async () => {
        const issue = bead(o.meta, { labels: [...start] });
        await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace({ runs: o.runs }), CMDS);
        assert.deepStrictEqual(dispatchLabels(issue), [o.label]);
      });
    }
  }

  test('fail, retry, fail again: the bead ends with dispatch-waiting alone', async () => {
    const issue = bead({ dispatch_session: '11111111-2222-4333-8444-555555555555', git_worktree_path: 'C:/wt' }, { labels: ['dispatch-running'] });
    const backend = fakeBackend(issue);
    const failing = fakeWorkspace({ runs: FAIL_RUN });
    await verifyBead('bw-x', backend, failing, CMDS);
    const r = await retryFailedVerify('bw-x', { backend, message: async () => ({ sent: true }), openTerminal() {}, retries: () => 1, permissionFlags: () => '' });
    assert.strictEqual(r.retried, true);
    assert.deepStrictEqual(dispatchLabels(issue), ['dispatch-running']);
    await verifyBead('bw-x', backend, failing, CMDS);
    assert.deepStrictEqual(dispatchLabels(issue), ['dispatch-waiting']);
  });

  test('labels that change while the checks run (an overlapping verify and retry) are not left behind by a stale snapshot', async () => {
    const issue = bead({}, { labels: ['dispatch-running'] });
    const ws = fakeWorkspace({ runs: FAIL_RUN });
    const run = ws.run.bind(ws);
    ws.run = async (c) => {
      // Mid-checks, another verify already failed the bead and its retry relabelled it dispatch-retrying.
      issue.labels = ['dispatch-retrying'];
      return run(c);
    };
    await verifyBead('bw-x', fakeBackend(issue), ws, CMDS);
    assert.deepStrictEqual(dispatchLabels(issue), ['dispatch-waiting']);
  });
});

suite('no stale waiting reason after verify moves a bead off dispatch-waiting (bw-xncg.3)', () => {
  const FAIL_RUN = { 'npm test': { exitCode: 1, output: '' } };

  test('a pass from an earlier wait reaches dispatch-needs-merge with waiting_reason removed, after the label (a reader of dispatch-waiting always sees why)', async () => {
    const issue = bead({ waiting_reason: 'conflict' }, { labels: ['dispatch-verifying'] });
    const calls: string[] = [];
    const r = await verifyBead('bw-x', fakeBackend(issue, calls), fakeWorkspace(), CMDS);
    assert.strictEqual(r.label, 'dispatch-needs-merge');
    assert.deepStrictEqual(issue.labels, ['dispatch-needs-merge']);
    assert.strictEqual(issue.metadata?.waiting_reason, undefined);
    assert.ok(calls.indexOf('relabel +dispatch-needs-merge -dispatch-verifying') < calls.indexOf('unset waiting_reason'), calls.join(', '));
  });

  test('a pass also removes a failure_reason left by an earlier failure, so no old failure outlives it', async () => {
    const issue = bead({ waiting_reason: 'conflict', failure_reason: 'rebase onto main conflicts in: a.ts' }, { labels: ['dispatch-verifying'] });
    await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace(), CMDS);
    assert.strictEqual(issue.metadata?.failure_reason, undefined);
  });

  test('a failure sent back to its session reaches dispatch-running with the earlier waiting_reason removed', async () => {
    const issue = bead({ waiting_reason: 'conflict' }, { labels: ['dispatch-verifying'] });
    const r = await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace({ runs: FAIL_RUN }), { ...CMDS, sendBack: async () => true });
    assert.strictEqual(r.passed, false);
    assert.deepStrictEqual(issue.labels, ['dispatch-running']);
    assert.strictEqual(issue.metadata?.waiting_reason, undefined);
    assert.match(String(issue.metadata?.failure_reason), /rerun/);
  });

  test('a failure kept on the human overwrites the earlier waiting_reason with its own', async () => {
    const issue = bead({ waiting_reason: 'conflict' }, { labels: ['dispatch-verifying'] });
    await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace({ runs: FAIL_RUN }), { ...CMDS, sendBack: async () => false });
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual(issue.metadata?.waiting_reason, 'checks-failed');
  });

  test('a question is never offered to sendBack, and a sendBack that throws still leaves the bead Waiting on you before the error surfaces', async () => {
    let asked = 0;
    const q = bead({ outcome: 'needs-input', question: 'which?' }, { labels: ['dispatch-verifying'] });
    await verifyBead('bw-x', fakeBackend(q), fakeWorkspace(), { ...CMDS, sendBack: async () => (asked++, true) });
    assert.strictEqual(asked, 0);
    assert.deepStrictEqual(q.labels, ['dispatch-waiting']);

    const issue = bead({}, { labels: ['dispatch-verifying'] });
    const boom = async (): Promise<boolean> => {
      throw new Error('store down');
    };
    await assert.rejects(verifyBead('bw-x', fakeBackend(issue), fakeWorkspace({ runs: FAIL_RUN }), { ...CMDS, sendBack: boom }), /store down/);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual(issue.metadata?.waiting_reason, 'checks-failed');
  });
});

suite('bw-kxnt: the committed gate runs the five quick source checks, each selected by gatePaths', () => {
  const settings = parseProjectSettings(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../.beadweaver/settings.json'), 'utf8')));
  const gate = { commands: settings.gateCommands, commandPaths: settings.gatePaths };
  const CASES: { name: string; command: string; breaks: string }[] = [
    { name: 'CSS tokens', command: 'node --test scripts/check-css-tokens.test.js', breaks: 'webview/styles/main.css' },
    { name: 'assertion-free tests', command: 'node --test scripts/check-test-assertions.test.js', breaks: 'src/test/suite/x.test.ts' },
    { name: 'bare mkdtemp', command: 'node --test scripts/temp-workspace.test.js', breaks: 'scripts/run-something.js' },
    { name: 'demo labels', command: 'node --test scripts/check-demo-labels.test.js', breaks: 'src/test/demo/a.demo.ts' },
    { name: 'windowsHide', command: 'node node_modules/mocha/bin/mocha.js --ui tdd out/test/suite/windowsHide.test.js', breaks: 'src/dispatch/spawnThing.ts' },
  ];

  for (const c of CASES) {
    test(`${c.name}: a bead that breaks it waits at verify with that check named`, async () => {
      const ran: string[] = [];
      const runs = { [c.command]: { exitCode: 1, output: `${c.name} violation` } };
      const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ files: [{ path: c.breaks, status: 'modified' }], runs }, ran), gate);
      const rerun = check(r, 'rerun');
      assert.strictEqual(rerun.ok, false);
      assert.ok(rerun.detail.includes(c.command), `the failing check is named: ${rerun.detail}`);
      assert.ok(ran.includes(c.command), 'the check ran because the changed path selects it');
    });
  }

  test('a gate command that runs mocha selects the tdd ui, since the tests use suite() (bw-qcrz)', () => {
    const mocha = settings.gateCommands.filter(c => c.includes('mocha'));
    assert.ok(mocha.length > 0, 'the committed gate runs at least one mocha file');
    for (const c of mocha) {
      assert.ok(/--ui[= ]tdd\b/.test(c), `bare mocha dies with "suite is not defined": ${c}`);
    }
  });

  test('a docs-only bead runs none of the five', async () => {
    const ran: string[] = [];
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ files: [{ path: 'docs/a.md', status: 'modified' }] }, ran), gate);
    assert.strictEqual(check(r, 'rerun').ok, true);
    assert.deepStrictEqual(ran, ['npm run compile', 'npm test']);
  });
});

suite('bw-fwqv: a local check list adds to the committed one, and the check says what ran and what was skipped', () => {
  const HIDE = 'node node_modules/mocha/bin/mocha.js --ui tdd out/test/integration/windowsHide.test.js';
  const ASSERTIONS = 'node --test scripts/check-test-assertions.test.js';
  const CSS = 'node --test scripts/check-css-tokens.test.js';
  // The settings bw-wwvx was verified under: the committed file at e6341c8e3^ (abridged to three path-filtered checks) and
  // the user's local file, which held only the first two commands.
  const repo = {
    gateCommands: ['npm run compile', 'npm test', CSS, ASSERTIONS, HIDE],
    gatePaths: { [CSS]: ['webview/'], [ASSERTIONS]: ['src/test/'], [HIDE]: ['src/'] },
  };
  const local = { gateCommands: ['npm run compile', 'npm test'], gatePaths: {} };
  const changed: ChangedFile[] = ['docs/design/store-restore.md', 'src/dispatch/storeRestore.ts', 'src/extension.ts', 'src/test/integration/storeRestore.test.ts'].map((p) => ({
    path: p,
    status: 'modified',
  }));

  test("replaying bw-wwvx: every committed check its paths match runs, then the selected tests, and each check is named with why", async () => {
    const { settings } = resolveSettings({ local, repo });
    const ran: string[] = [];
    const ws: VerifyWorkspace = {
      ...fakeWorkspace({ files: changed }, ran),
      async selectTests() {
        return { everything: false, everythingBecause: [], selected: [{ file: 'src/test/integration/storeRestore.test.ts', tier: 'integration', reasons: [] }], counts: { host: 0, integration: 1, kit: 0, tooling: 0 } };
      },
    };

    const r = await verifyBead('bw-x', fakeBackend(bead()), ws, { commands: gateCommandsOf(validationsOf(settings)), commandPaths: settings.gatePaths });

    assert.deepStrictEqual(ran, ['npm run compile', 'npm test', ASSERTIONS, HIDE, 'node scripts/run-selected.js integration src/test/integration/storeRestore.test.ts']);
    const detail = check(r, 'rerun').detail;
    assert.ok(detail.includes(`ran \`npm run compile\` (runs for every change), \`npm test\` (runs for every change), \`${ASSERTIONS}\` (changed files under src/test/), \`${HIDE}\` (changed files under src/)`), detail);
    assert.ok(detail.includes(`skipped \`${CSS}\` (no changed file under webview/)`), detail);
  });

  test('a failed run still names the checks that passed and the ones skipped', async () => {
    const r = await checkBead(bead(), fakeWorkspace({ files: changed, runs: { 'npm test': { exitCode: 1, output: '1 failing' } } }), {
      commands: repo.gateCommands,
      commandPaths: repo.gatePaths,
    });
    const detail = check(r, 'rerun').detail;
    assert.ok(detail.includes('ran `npm run compile` (runs for every change)'), detail);
    assert.ok(detail.includes(`skipped \`${CSS}\``), detail);
  });
});

suite('a bead that fails its acceptance criteria is its own kind of failure (bw-derz AC1)', () => {
  const UNMET = JSON.stringify([GOOD_EVIDENCE[0], { criterion: 2, met: false, evidence: 'no recorded result yet' }]);

  test('the classifier: merge outranks acceptance, acceptance outranks every other check', () => {
    const named = (...names: CheckResult['name'][]) => names.map((name) => ({ name }));
    assert.strictEqual(waitingReasonOfFailedChecks(named('acceptance')), 'criteria-unmet');
    assert.strictEqual(waitingReasonOfFailedChecks(named('rerun', 'acceptance')), 'criteria-unmet');
    assert.strictEqual(waitingReasonOfFailedChecks(named('acceptance', 'merge')), 'conflict');
    assert.strictEqual(waitingReasonOfFailedChecks(named('rerun')), 'checks-failed');
    assert.strictEqual(waitingReasonOfFailedChecks(named('test-integrity')), 'checks-failed');
    assert.strictEqual(waitingReasonOfFailedChecks(named('handoff')), 'checks-failed');
  });

  test('checkBead: an unmet criterion is criteria-unmet; a failing command alone stays checks-failed', async () => {
    const r = await checkBead(bead({ ac_evidence: UNMET }), fakeWorkspace(), CMDS);
    assert.strictEqual(r.passed, false);
    assert.strictEqual(r.waitingReason, 'criteria-unmet');
    const failing = await checkBead(bead(), fakeWorkspace({ runs: { 'npm test': { exitCode: 1, output: '1 failing' } } }), CMDS);
    assert.strictEqual(failing.waitingReason, 'checks-failed');
  });

  test("verifyBead records waiting_reason criteria-unmet, and the decision names the unmet criterion with the agent's evidence", async () => {
    const issue = bead({ ac_evidence: UNMET }, { labels: ['dispatch-verifying'] });
    await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace(), CMDS);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual(issue.metadata?.waiting_reason, 'criteria-unmet');
    const d = decisionOf(issue, issue.metadata ?? {});
    assert.ok(d);
    assert.match(d.ask, /acceptance criteria/);
    assert.match(d.detail, /Criterion 2: Results recorded and read back/);
    assert.match(d.detail, /Not met: no recorded result yet/);
  });
});
