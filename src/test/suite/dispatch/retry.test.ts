import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { META_DISPATCH_SESSION, META_DISPATCH_STARTED_AT, META_FAILURE_REASON, META_RETRY_COUNT, META_VERIFY } from '../../../dispatch/conventions';
import { retryFailedVerify } from '../../../dispatch/retry';

const SESSION = '11111111-2222-4333-8444-555555555555';

function failedBead(over: { labels?: string[]; meta?: Record<string, unknown> } = {}): Issue {
  return {
    id: 'bw-a',
    title: 'a',
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    labels: over.labels ?? ['dispatch-waiting'],
    dependencies: [],
    metadata: {
      outcome: 'done',
      [META_DISPATCH_SESSION]: SESSION,
      git_worktree_path: 'C:/repo/.beads/worktrees/bw-a',
      [META_VERIFY]: JSON.stringify({ passed: false, label: 'dispatch-waiting', reason: 'rerun: `npm test` exit 1 (3 passing, 2 failing)', checks: [] }),
      waiting_reason: 'checks-failed',
      ...over.meta,
    },
  };
}

function setup(issue: Issue, retries = 1) {
  const log: string[] = [];
  const started: { id: string; command: string; cwd: string }[] = [];
  const deps = {
    backend: {
      async show() {
        return JSON.parse(JSON.stringify(issue)) as Issue;
      },
      async relabel(_id: string, add: string, remove: readonly string[]) {
        log.push(`relabel +${add} -${remove.join(' -')}`);
        issue.labels = [...(issue.labels ?? []).filter((x) => x !== add && !remove.includes(x)), add];
      },
      async setMetadata(_id: string, k: string, v: string) {
        log.push(`meta ${k}=${v}`);
        issue.metadata = { ...issue.metadata, [k]: v };
      },
    },
    startProcess(id: string, command: string, cwd: string) {
      log.push('start');
      started.push({ id, command, cwd });
    },
    retries: () => retries,
    permissionFlags: () => '--PERMS',
  };
  return { issue, log, started, deps };
}

suite('retryFailedVerify in terminal mode (bw-zfkb.4)', () => {
  const withTerminal = () => {
    const { deps, started, issue } = setup(failedBead());
    const opened: { id: string; command: string; cwd: string }[] = [];
    const terminalDeps = {
      ...deps,
      permissionFlags: (id: string, session?: string) => `--PERMS:${id}:${session}`,
      sessionMode: () => 'terminal' as const,
      openTerminal: (id: string, command: string, cwd: string) => void opened.push({ id, command, cwd }),
    };
    return { terminalDeps, opened, started, issue };
  };

  test('opens the bead\'s terminal with an interactive --resume command and starts no background process', async () => {
    const { terminalDeps, opened, started } = withTerminal();
    const r = await retryFailedVerify('bw-a', terminalDeps);
    assert.deepStrictEqual(r, { retried: true, attempt: 1 });
    assert.deepStrictEqual(started, []);
    assert.strictEqual(opened.length, 1);
    assert.strictEqual(opened[0].cwd, 'C:/repo/.beads/worktrees/bw-a');
    assert.match(opened[0].command, new RegExp(`^claude --PERMS:bw-a:undefined --resume ${SESSION} "Verification of this bead failed`));
    assert.doesNotMatch(opened[0].command, /\bclaude -p\b/);
  });

  test('background mode is unchanged even when a terminal opener is supplied', async () => {
    const { terminalDeps, opened, started } = withTerminal();
    await retryFailedVerify('bw-a', { ...terminalDeps, sessionMode: () => 'background' as const });
    assert.deepStrictEqual(opened, []);
    assert.match(started[0].command, new RegExp(`^claude -p --PERMS:bw-a:${SESSION} --resume ${SESSION} "`));
  });

  test('a terminal that cannot open puts the bead back like a process that cannot start', async () => {
    const { terminalDeps, issue } = withTerminal();
    const r = await retryFailedVerify('bw-a', {
      ...terminalDeps,
      openTerminal: () => {
        throw new Error('no shell');
      },
    });
    assert.strictEqual(r.retried, false);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
  });
});

suite('retryFailedVerify (bw-rdcs.5)', () => {
  test('the retry asks for the flags of the bead\'s recorded session (bw-qjxw.1)', async () => {
    const { deps, started } = setup(failedBead());
    await retryFailedVerify('bw-a', { ...deps, permissionFlags: (id: string, session?: string) => `--PERMS:${id}:${session}` });
    assert.match(started[0].command, new RegExp(`^claude -p --PERMS:bw-a:${SESSION} --resume ${SESSION} "`));
  });

  test('AC1: a failed verify resumes the recorded session with the failure details, in its worktree', async () => {
    const { deps, started } = setup(failedBead());
    const r = await retryFailedVerify('bw-a', deps);
    assert.deepStrictEqual(r, { retried: true, attempt: 1 });
    assert.strictEqual(started.length, 1);
    assert.strictEqual(started[0].cwd, 'C:/repo/.beads/worktrees/bw-a');
    assert.match(started[0].command, new RegExp(`^claude -p --PERMS --resume ${SESSION} "`));
    assert.match(started[0].command, /npm test/);
    assert.match(started[0].command, /2 failing/);
  });

  test('bw-fgum: a verify record with a logPath names the log in the prompt', async () => {
    const meta = { [META_VERIFY]: JSON.stringify({ reason: '2 failing', logPath: 'C:/repo/.git/beadweaver/verify-logs/bw-a/2026-10-14T00-00-00-000Z.log' }) };
    const { deps, started } = setup(failedBead({ meta }));
    await retryFailedVerify('bw-a', deps);
    assert.match(started[0].command, /Full output: C:\/repo\/\.git\/beadweaver\/verify-logs\/bw-a\/2026-10-14T00-00-00-000Z\.log\./);
  });

  test('bw-fgum: a verify record with no logPath mentions no "Full output"', async () => {
    const { deps, started } = setup(failedBead());
    await retryFailedVerify('bw-a', deps);
    assert.doesNotMatch(started[0].command, /Full output/);
  });

  test("bw-vwgq.2: a verify record left over from an earlier, passing attempt (a merge-queue land failure, which stamps failure_reason without rewriting verify) falls back to failure_reason", async () => {
    const meta = {
      [META_VERIFY]: JSON.stringify({ passed: true, label: 'dispatch-needs-merge', checks: [] }),
      [META_FAILURE_REASON]: 'merge queue could not land bw-a: push of refs/heads/main failed: stale info (after 3 attempts)',
    };
    const { deps, started } = setup(failedBead({ meta }));
    await retryFailedVerify('bw-a', deps);
    assert.match(started[0].command, /Failure: merge queue could not land bw-a: push of refs\/heads\/main failed: stale info \(after 3 attempts\)/);
  });

  test('AC1: the failure text cannot break out of the quoted shell argument', async () => {
    const reason = 'rerun: `npm test` failed "x" & del /q * | echo %PATH% $(whoami) ^ > out';
    const { deps, started } = setup(failedBead({ meta: { [META_VERIFY]: JSON.stringify({ reason }) } }));
    await retryFailedVerify('bw-a', deps);
    const arg = started[0].command.slice(started[0].command.indexOf('"') + 1, -1);
    assert.ok(started[0].command.endsWith('"') && !arg.includes('"'));
    assert.doesNotMatch(arg, /[&|<>%$`^*]/);
    assert.match(arg, /npm test/);
  });

  test('AC1: the budget is verifyRetries; with none left nothing is started', async () => {
    const zero = setup(failedBead(), 0);
    const r0 = await retryFailedVerify('bw-a', zero.deps);
    assert.strictEqual(r0.retried === false && r0.reason, 'budget-spent');
    assert.deepStrictEqual(zero.started, []);

    const spent = setup(failedBead({ meta: { [META_RETRY_COUNT]: '1' } }), 1);
    const r1 = await retryFailedVerify('bw-a', spent.deps);
    assert.strictEqual(r1.retried === false && r1.reason, 'budget-spent');
    assert.deepStrictEqual(spent.started, []);

    const more = setup(failedBead({ meta: { [META_RETRY_COUNT]: '1' } }), 2);
    assert.deepStrictEqual(await retryFailedVerify('bw-a', more.deps), { retried: true, attempt: 2 });
  });

  test('a retry count bd stored as a JSON number still counts against the budget (bw-rdcs.14)', async () => {
    const spent = setup(failedBead({ meta: { [META_RETRY_COUNT]: 1 } }), 1);
    const r = await retryFailedVerify('bw-a', spent.deps);
    assert.strictEqual(r.retried === false && r.reason, 'budget-spent');
    assert.deepStrictEqual(spent.started, []);
  });

  test('AC2: a refused retry leaves the bead exactly as it was (still dispatch-waiting)', async () => {
    const { deps, log, issue } = setup(failedBead({ meta: { [META_RETRY_COUNT]: '1' } }), 1);
    await retryFailedVerify('bw-a', deps);
    assert.deepStrictEqual(log, []);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
  });

  for (const outcome of ['blocked', 'needs-input']) {
    test(`AC3: a handoff with outcome ${outcome} never retries, even with budget`, async () => {
      const { deps, started, log } = setup(failedBead({ meta: { outcome } }), 5);
      const r = await retryFailedVerify('bw-a', deps);
      assert.strictEqual(r.retried === false && r.reason, outcome === 'blocked' ? 'handoff-blocked' : 'handoff-needs-input');
      assert.deepStrictEqual(started, []);
      assert.deepStrictEqual(log, []);
    });
  }

  test('AC3: a bead labelled dispatch-needs-input is not retried either', async () => {
    const { deps, started } = setup(failedBead({ labels: ['dispatch-needs-input'], meta: { outcome: 'needs-input' } }), 5);
    const r = await retryFailedVerify('bw-a', deps);
    assert.strictEqual(r.retried, false);
    assert.deepStrictEqual(started, []);
  });

  test('only a bead waiting on a failed check is retried', async () => {
    for (const label of ['dispatch-running', 'dispatch-needs-merge', 'dispatch-human', 'dispatch-retrying']) {
      const { deps, started } = setup(failedBead({ labels: [label] }));
      const r = await retryFailedVerify('bw-a', deps);
      assert.strictEqual(r.retried === false && r.reason, 'not-failed', label);
      assert.deepStrictEqual(started, []);
    }
  });

  test('bw-eptd.3: a question is not retried; a bead still on the legacy dispatch-failed label is, and leaves it', async () => {
    const q = setup(failedBead({ meta: { waiting_reason: 'question' } }), 5);
    const rq = await retryFailedVerify('bw-a', q.deps);
    assert.strictEqual(rq.retried === false && rq.reason, 'not-failed');
    const legacy = setup(failedBead({ labels: ['dispatch-failed'], meta: { waiting_reason: undefined } }));
    const rl = await retryFailedVerify('bw-a', legacy.deps);
    assert.strictEqual(rl.retried, true);
    assert.deepStrictEqual(legacy.issue.labels, ['dispatch-retrying']);
  });

  test('no recorded session or worktree: refused, nothing changes', async () => {
    const a = setup(failedBead({ meta: { [META_DISPATCH_SESSION]: '' } }));
    const ra = await retryFailedVerify('bw-a', a.deps);
    assert.strictEqual(ra.retried === false && ra.reason, 'no-session');
    const b = setup(failedBead({ meta: { git_worktree_path: '' } }));
    const rb = await retryFailedVerify('bw-a', b.deps);
    assert.strictEqual(rb.retried === false && rb.reason, 'no-worktree');
    const c = setup(failedBead({ meta: { [META_DISPATCH_SESSION]: 'x; rm -rf /' } }));
    const rc = await retryFailedVerify('bw-a', c.deps);
    assert.strictEqual(rc.retried === false && rc.reason, 'no-session');
    assert.deepStrictEqual([a.started, b.started, c.started, a.log, b.log, c.log], [[], [], [], [], [], []]);
  });

  test('a legacy-slung bead (sling record, no session) is refused with the cause and the next step (bw-buck)', async () => {
    const { deps, started } = setup(failedBead({ meta: { [META_DISPATCH_SESSION]: '', dispatch_sling: '2026-10-06T05:44:00.000Z/r1' } }));
    const r = await retryFailedVerify('bw-a', deps);
    assert.ok(r.retried === false && r.reason === 'no-session' && /slung before session tracking.*Relaunch.*fresh session/.test(r.message), JSON.stringify(r));
    assert.deepStrictEqual(started, []);
  });

  test('AC4: the count is recorded, the bead goes failed -> retrying (one relabel write, bw-yyag), and only then the session starts', async () => {
    const { deps, log, issue } = setup(failedBead());
    await retryFailedVerify('bw-a', deps);
    assert.strictEqual(log.length, 4);
    assert.match(log[1], /^meta dispatch_started_at=\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    log.splice(1, 1);
    assert.deepStrictEqual(log, [`meta ${META_RETRY_COUNT}=1`, 'relabel +dispatch-retrying -dispatch-waiting', 'start']);
    assert.deepStrictEqual(issue.labels, ['dispatch-retrying']);
    assert.strictEqual(issue.metadata?.[META_RETRY_COUNT], '1');
  });

  test('a session that cannot start puts the bead back to failed with the count restored', async () => {
    const { deps, issue } = setup(failedBead());
    deps.startProcess = () => {
      throw new Error('spawn failed');
    };
    const r = await retryFailedVerify('bw-a', deps);
    assert.strictEqual(r.retried === false && r.reason, 'start-failed');
    assert.match(r.retried ? '' : r.message, /spawn failed/);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual(issue.metadata?.[META_RETRY_COUNT], '0');
  });

  test('bw-rdcs.17: a stray second dispatch-* label is cleared too, so the retried bead carries dispatch-retrying alone', async () => {
    const { deps, issue } = setup(failedBead({ labels: ['dispatch-waiting', 'dispatch-needs-merge'] }));
    await retryFailedVerify('bw-a', deps);
    assert.deepStrictEqual(issue.labels, ['dispatch-retrying']);
  });
});

suite('retry start stamp (bw-rzuv.2 AC1)', () => {
  test('a retry that cannot start restores the stamp it replaced', async () => {
    const { deps, issue } = setup(failedBead({ meta: { [META_DISPATCH_STARTED_AT]: '2020-01-01T00:00:00.000Z' } }));
    deps.startProcess = () => {
      throw new Error('spawn failed');
    };
    await retryFailedVerify('bw-a', deps);
    assert.strictEqual(issue.metadata?.[META_DISPATCH_STARTED_AT], '2020-01-01T00:00:00.000Z');
  });
});
