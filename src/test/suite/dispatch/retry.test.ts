import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { Issue, MessageResult } from '../../../backend/types';
import { META_DISPATCH_SESSION, META_DISPATCH_STARTED_AT, META_FAILURE_REASON, META_MERGE_FIX_COUNT, META_MERGE_FIX_TARGET, META_MERGE_FIX_TOTAL, META_RETRY_COUNT, META_VERIFY, META_WAITING_REASON } from '../../../dispatch/conventions';
import { MAX_TYPED, retryFailedVerify, sendFailedVerifyBack, sendMergeFix } from '../../../dispatch/retry';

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

/**
 * `live`: whether the bead's session is live and interactive, so `message` types into it (bw-eptd.4). Not live, the
 * registry's own `message` refuses with `no-session`, and the retry opens a hidden terminal resuming the session.
 */
function setup(issue: Issue, retries = 1, live = false) {
  const log: string[] = [];
  const opened: { id: string; command: string; cwd: string }[] = [];
  const messages: { id: string; text: string }[] = [];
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
      async unsetMetadata(_id: string, k: string) {
        log.push(`unset ${k}`);
        const rest = { ...issue.metadata };
        delete rest[k];
        issue.metadata = rest;
      },
    },
    async message(id: string, text: string): Promise<MessageResult> {
      if (!live) {
        return { sent: false, reason: 'no-session', message: `${id} has no live session to message` };
      }
      log.push('message');
      messages.push({ id, text });
      return { sent: true };
    },
    openTerminal(id: string, command: string, cwd: string) {
      log.push('open');
      opened.push({ id, command, cwd });
    },
    retries: () => retries,
    permissionFlags: () => '--PERMS',
  };
  return { issue, log, opened, messages, deps };
}

suite('retryFailedVerify: a live session is resumed with the failure as its argument, never typed into (bw-eptd.4 AC1, bw-dvgg)', () => {
  test('no message; one hidden terminal resuming the session with the failure reason; the bead is dispatch-running again', async () => {
    const { deps, opened, messages, issue } = setup(failedBead(), 1, true);
    const r = await retryFailedVerify('bw-a', deps);
    assert.deepStrictEqual(r, { retried: true, attempt: 1, via: 'resume' });
    assert.deepStrictEqual(messages, []);
    assert.strictEqual(opened.length, 1);
    assert.match(opened[0].command, new RegExp(`^claude --PERMS --name "bead bw-a" --resume ${SESSION} "Verification of this bead failed`));
    assert.match(opened[0].command, /npm test/);
    assert.match(opened[0].command, /2 failing/);
    assert.deepStrictEqual(issue.labels, ['dispatch-running']);
  });

  test('the count and a fresh start stamp are written, and the bead relabelled, before the session is resumed', async () => {
    const { deps, log } = setup(failedBead(), 1, true);
    await retryFailedVerify('bw-a', deps);
    assert.strictEqual(log.length, 5);
    assert.match(log[1], /^meta dispatch_started_at=\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    log.splice(1, 1);
    assert.deepStrictEqual(log, [`meta ${META_RETRY_COUNT}=1`, 'relabel +dispatch-running -dispatch-waiting', `unset ${META_WAITING_REASON}`, 'open']);
  });

  test('a live session that cannot take a message (a background process) is resumed in a hidden terminal instead', async () => {
    const { deps, opened } = setup(failedBead());
    const r = await retryFailedVerify('bw-a', {
      ...deps,
      message: async (id: string): Promise<MessageResult> => ({ sent: false, reason: 'not-interactive', message: `${id} runs in the background` }),
    });
    assert.deepStrictEqual(r, { retried: true, attempt: 1, via: 'resume' });
    assert.strictEqual(opened.length, 1);
  });
});

suite('a retry never types more than MAX_TYPED characters into a live session; it resumes with the prompt as an argument (bw-dvgg AC2)', () => {
  // A long reason, so every prompt below is well past the limit, as every real retry prompt is.
  const long = failedBead({ meta: { [META_VERIFY]: JSON.stringify({ reason: `rerun: npm test exit 1 ${'x'.repeat(200)}` }) } });
  const merging = () => failedBead({ labels: ['dispatch-merging'], meta: { waiting_reason: undefined } });
  const verifying = () => failedBead({ labels: ['dispatch-verifying'], meta: { waiting_reason: undefined } });
  const cases: { name: string; run: (deps: ReturnType<typeof setup>['deps']) => Promise<unknown>; issue: () => Issue }[] = [
    { name: 'retryFailedVerify', run: (d) => retryFailedVerify('bw-a', d), issue: () => JSON.parse(JSON.stringify(long)) as Issue },
    { name: 'sendFailedVerifyBack', run: (d) => sendFailedVerifyBack('bw-a', d), issue: () => verifying() },
    { name: 'sendMergeFix, a conflict at Merge', run: (d) => sendMergeFix('bw-a', { kind: 'conflict', files: ['src/a.ts'] }, d), issue: merging },
    { name: 'sendMergeFix, a conflict at verify', run: (d) => sendMergeFix('bw-a', { kind: 'conflict', files: ['src/a.ts'], at: 'verify' }, d), issue: verifying },
    { name: 'sendMergeFix, tests failing after the merge', run: (d) => sendMergeFix('bw-a', { kind: 'tests', tests: ['suite > t'], detail: '' }, d), issue: merging },
  ];

  test('MAX_TYPED is 80', () => {
    assert.strictEqual(MAX_TYPED, 80);
  });

  for (const c of cases) {
    test(`${c.name}: a live session gets no message over ${MAX_TYPED} characters, and a hidden terminal resumes it with the whole prompt as the argument`, async () => {
      const { deps, opened, messages } = setup(c.issue(), 2, true);
      const out = (await c.run(deps)) as { via?: string };
      assert.deepStrictEqual(messages.filter((m) => m.text.length > MAX_TYPED), []);
      assert.strictEqual(out.via, 'resume');
      assert.strictEqual(opened.length, 1);
      const m = new RegExp(`^claude --PERMS --name "bead bw-a" --resume ${SESSION} "([^"]+)"$`).exec(opened[0].command);
      assert.ok(m && m[1].length > MAX_TYPED, opened[0].command);
    });
  }
});

suite('retryFailedVerify: no live session (bw-eptd.4 AC2)', () => {
  test('opens a hidden terminal resuming dispatch_session interactively, in the worktree', async () => {
    const { deps, opened, messages, issue } = setup(failedBead());
    const r = await retryFailedVerify('bw-a', deps);
    assert.deepStrictEqual(r, { retried: true, attempt: 1, via: 'resume' });
    assert.deepStrictEqual(messages, []);
    assert.strictEqual(opened.length, 1);
    assert.strictEqual(opened[0].id, 'bw-a');
    assert.strictEqual(opened[0].cwd, 'C:/repo/.beads/worktrees/bw-a');
    assert.match(opened[0].command, new RegExp(`^claude --PERMS --name "bead bw-a" --resume ${SESSION} "Verification of this bead failed`));
    assert.doesNotMatch(opened[0].command, /\bclaude -p\b/);
    assert.deepStrictEqual(issue.labels, ['dispatch-running']);
  });

  test('the flags are the bead\'s own launch-scoped ones (bw-qjxw.1)', async () => {
    const { deps, opened } = setup(failedBead());
    await retryFailedVerify('bw-a', { ...deps, permissionFlags: (id: string) => `--PERMS:${id}` });
    assert.match(opened[0].command, new RegExp(`^claude --PERMS:bw-a --name "bead bw-a" --resume ${SESSION} "`));
  });

  test('with the budget spent nothing is started and the bead stays dispatch-waiting, waiting_reason checks-failed', async () => {
    const { deps, opened, messages, log, issue } = setup(failedBead({ meta: { [META_RETRY_COUNT]: '1' } }), 1, true);
    const r = await retryFailedVerify('bw-a', deps);
    assert.strictEqual(r.retried === false && r.reason, 'budget-spent');
    assert.deepStrictEqual([opened, messages, log], [[], [], []]);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual(issue.metadata?.[META_WAITING_REASON], 'checks-failed');
  });

  test('a terminal that cannot open puts the bead back to dispatch-waiting with the count restored', async () => {
    const { deps, issue } = setup(failedBead());
    const r = await retryFailedVerify('bw-a', {
      ...deps,
      openTerminal: () => {
        throw new Error('no shell');
      },
    });
    assert.strictEqual(r.retried === false && r.reason, 'start-failed');
    assert.match(r.retried ? '' : r.message, /no shell/);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual(issue.metadata?.[META_RETRY_COUNT], '0');
  });
});

suite('retryFailedVerify (bw-rdcs.5)', () => {
  test('bw-fgum: a verify record with a logPath names the log in the prompt', async () => {
    const meta = { [META_VERIFY]: JSON.stringify({ reason: '2 failing', logPath: 'C:/repo/.git/beadweaver/verify-logs/bw-a/2026-10-14T00-00-00-000Z.log' }) };
    const { deps, opened } = setup(failedBead({ meta }));
    await retryFailedVerify('bw-a', deps);
    assert.match(opened[0].command, /Full output: C:\/repo\/\.git\/beadweaver\/verify-logs\/bw-a\/2026-10-14T00-00-00-000Z\.log\./);
  });

  test('bw-fgum: a verify record with no logPath mentions no "Full output"', async () => {
    const { deps, opened } = setup(failedBead());
    await retryFailedVerify('bw-a', deps);
    assert.doesNotMatch(opened[0].command, /Full output/);
  });

  test("bw-vwgq.2: a verify record left over from an earlier, passing attempt (a merge-queue land failure, which stamps failure_reason without rewriting verify) falls back to failure_reason", async () => {
    const meta = {
      [META_VERIFY]: JSON.stringify({ passed: true, label: 'dispatch-needs-merge', checks: [] }),
      [META_FAILURE_REASON]: 'merge queue could not land bw-a: push of refs/heads/main failed: stale info (after 3 attempts)',
    };
    const { deps, opened } = setup(failedBead({ meta }));
    await retryFailedVerify('bw-a', deps);
    assert.match(opened[0].command, /Failure: merge queue could not land bw-a: push of refs\/heads\/main failed: stale info \(after 3 attempts\)/);
  });

  test('the failure text cannot break out of the quoted shell argument, nor across lines', async () => {
    const reason = 'rerun: `npm test` failed "x" & del /q * | echo %PATH% $(whoami) ^ > out';
    const { deps, opened } = setup(failedBead({ meta: { [META_VERIFY]: JSON.stringify({ reason }) } }));
    await retryFailedVerify('bw-a', deps);
    // After `--resume <session> "`: the --name flag's own quotes come before it.
    const arg = opened[0].command.slice(opened[0].command.indexOf(`${SESSION} "`) + SESSION.length + 2, -1);
    assert.ok(opened[0].command.endsWith('"') && !arg.includes('"'));
    assert.doesNotMatch(arg, /[&|<>%$`^*]/);
    assert.match(arg, /npm test/);
    const live = setup(failedBead({ meta: { [META_VERIFY]: JSON.stringify({ reason: 'line one\nline two "q"' }) } }), 1, true);
    await retryFailedVerify('bw-a', live.deps);
    const liveArg = live.opened[0].command.slice(live.opened[0].command.indexOf(`${SESSION} "`) + SESSION.length + 2, -1);
    assert.doesNotMatch(liveArg, /[\r\n"]/);
  });

  test('the budget is verifyRetries', async () => {
    const zero = setup(failedBead(), 0);
    const r0 = await retryFailedVerify('bw-a', zero.deps);
    assert.strictEqual(r0.retried === false && r0.reason, 'budget-spent');
    assert.deepStrictEqual(zero.opened, []);

    const more = setup(failedBead({ meta: { [META_RETRY_COUNT]: '1' } }), 2);
    assert.deepStrictEqual(await retryFailedVerify('bw-a', more.deps), { retried: true, attempt: 2, via: 'resume' });
  });

  test('a retry count bd stored as a JSON number still counts against the budget (bw-rdcs.14)', async () => {
    const spent = setup(failedBead({ meta: { [META_RETRY_COUNT]: 1 } }), 1);
    const r = await retryFailedVerify('bw-a', spent.deps);
    assert.strictEqual(r.retried === false && r.reason, 'budget-spent');
    assert.deepStrictEqual(spent.opened, []);
  });

  for (const outcome of ['blocked', 'needs-input']) {
    test(`a handoff with outcome ${outcome} never retries, even with budget`, async () => {
      const { deps, opened, log } = setup(failedBead({ meta: { outcome } }), 5, true);
      const r = await retryFailedVerify('bw-a', deps);
      assert.strictEqual(r.retried === false && r.reason, outcome === 'blocked' ? 'handoff-blocked' : 'handoff-needs-input');
      assert.deepStrictEqual(opened, []);
      assert.deepStrictEqual(log, []);
    });
  }

  test('a bead labelled dispatch-needs-input is not retried either', async () => {
    const { deps, opened } = setup(failedBead({ labels: ['dispatch-needs-input'], meta: { outcome: 'needs-input' } }), 5);
    const r = await retryFailedVerify('bw-a', deps);
    assert.strictEqual(r.retried, false);
    assert.deepStrictEqual(opened, []);
  });

  test('only a bead waiting on a failed check is retried', async () => {
    for (const label of ['dispatch-running', 'dispatch-needs-merge', 'dispatch-human', 'dispatch-retrying']) {
      const { deps, opened } = setup(failedBead({ labels: [label] }));
      const r = await retryFailedVerify('bw-a', deps);
      assert.strictEqual(r.retried === false && r.reason, 'not-failed', label);
      assert.deepStrictEqual(opened, []);
    }
  });

  test('bw-eptd.3: a question is not retried; a bead still on the legacy dispatch-failed label is, and leaves it', async () => {
    const q = setup(failedBead({ meta: { waiting_reason: 'question' } }), 5);
    const rq = await retryFailedVerify('bw-a', q.deps);
    assert.strictEqual(rq.retried === false && rq.reason, 'not-failed');
    const legacy = setup(failedBead({ labels: ['dispatch-failed'], meta: { waiting_reason: undefined } }));
    const rl = await retryFailedVerify('bw-a', legacy.deps);
    assert.strictEqual(rl.retried, true);
    assert.deepStrictEqual(legacy.issue.labels, ['dispatch-running']);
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
    assert.deepStrictEqual([a.opened, b.opened, c.opened, a.log, b.log, c.log], [[], [], [], [], [], []]);
  });

  test('a legacy-slung bead (sling record, no session) is refused with the cause and the next step (bw-buck)', async () => {
    const { deps, opened } = setup(failedBead({ meta: { [META_DISPATCH_SESSION]: '', dispatch_sling: '2026-10-06T05:44:00.000Z/r1' } }));
    const r = await retryFailedVerify('bw-a', deps);
    assert.ok(r.retried === false && r.reason === 'no-session' && /started before session tracking.*Relaunch.*fresh session/.test(r.message), JSON.stringify(r));
    assert.deepStrictEqual(opened, []);
  });

  test('bw-rdcs.17: a stray second dispatch-* label is cleared too, so the retried bead carries dispatch-running alone', async () => {
    const { deps, issue } = setup(failedBead({ labels: ['dispatch-waiting', 'dispatch-needs-merge'] }));
    await retryFailedVerify('bw-a', deps);
    assert.deepStrictEqual(issue.labels, ['dispatch-running']);
  });
});

suite('nothing writes dispatch-retrying (bw-eptd.4 AC3)', () => {
  const root = path.resolve(__dirname, '../../../..');
  /** Where the label is defined, read-only since bw-eptd.4. */
  const ALLOWED = new Set(['src/dispatch/conventions.ts']);
  /** A quoted label literal, a `--add-label` of one, or the constant as what a relabel/addLabel/proposal adds. */
  const WRITES = [/['"]dispatch-retrying['"]/, /add-label[ =]dispatch-retrying\b/, /addLabel\([^)]*LABEL_RETRYING/, /relabel\([^,]+,\s*LABEL_RETRYING\b/, /\bto:\s*LABEL_RETRYING\b/];

  function sources(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'test' && entry.name !== 'node_modules') {
          sources(full, out);
        }
      } else if (/\.(ts|js)$/.test(entry.name) && !/\.test\.(ts|js)$/.test(entry.name)) {
        out.push(full);
      }
    }
    return out;
  }

  test('no source file under src/ or scripts/ (tests aside) writes dispatch-retrying', () => {
    const offenders: string[] = [];
    for (const file of [...sources(path.join(root, 'src')), ...sources(path.join(root, 'scripts'))]) {
      const rel = path.relative(root, file).replace(/\\/g, '/');
      if (ALLOWED.has(rel)) {
        continue;
      }
      fs.readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, n) => {
          if (WRITES.some((re) => re.test(line))) {
            offenders.push(`${rel}:${n + 1}: ${line.trim()}`);
          }
        });
    }
    assert.deepStrictEqual(offenders, []);
  });

  test('the scan does catch the write retry.ts used to make', () => {
    assert.ok(WRITES.some((re) => re.test("await deps.backend.relabel(id, LABEL_RETRYING, (issue.labels ?? []).filter((l) => isDispatchLabel(l)));")));
  });
});

suite('no human-typed text passes through inert() (bw-gevr, bw-utte AC3)', () => {
  const root = path.resolve(__dirname, '../../../..');
  /**
   * Every argument retry.ts's inert() may be called with, by file: the dispatcher's own text, never a human's reply.
   * retry.ts: verify's failure reason, its log path, the merge-fix prompt. launcher.ts (bw-eptd.11): Verify now's
   * `prompt`, which actions.ts takes from verifyNowDecision (verifyNow.ts resumeOf, built from the bead's own metadata).
   * A new call site fails this until someone checks where its text comes from and adds it here.
   */
  const ALLOWED: Record<string, string[]> = {
    'src/dispatch/retry.ts': ['failureReason(meta[META_VERIFY], meta[META_FAILURE_REASON])', 'log', 'mergeFixPrompt(failure)'],
    'src/dispatch/launcher.ts': ['opts.prompt'],
  };
  const IMPORTS_INERT = /import\s*\{[^}]*\binert\b[^}]*\}\s*from\s*'[^']*\/retry'/;
  /** A call's argument, one level of nested parentheses deep; the definition's own `inert(reason: string)` is not a call. */
  const CALL = /\binert\((?!reason: string)((?:[^()]|\([^()]*\))*)\)/g;

  test('every inert() call site in src/ passes only dispatcher text', () => {
    const found: Record<string, string[]> = {};
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== 'test') {
            walk(full);
          }
          continue;
        }
        const rel = path.relative(root, full).replace(/\\/g, '/');
        const src = /\.ts$/.test(entry.name) ? fs.readFileSync(full, 'utf8') : '';
        if (rel === 'src/dispatch/retry.ts' || IMPORTS_INERT.test(src)) {
          const outside = [...new Set([...src.matchAll(CALL)].map((m) => m[1]))].filter((a) => !(ALLOWED[rel] ?? []).includes(a));
          if (outside.length > 0) {
            found[rel] = outside;
          }
        }
      }
    };
    walk(path.join(root, 'src'));
    assert.deepStrictEqual(found, {});
  });

  test('the scan does catch a new call site and the import that brings it in', () => {
    const src = "import { inert, SESSION_ID } from './retry';\nconst said = inert(humanReply);";
    assert.ok(IMPORTS_INERT.test(src));
    assert.deepStrictEqual([...src.matchAll(CALL)].map((m) => m[1]), ['humanReply']);
  });
});

suite('retryFailedVerify leaves no stale waiting reason (bw-xncg.3)', () => {
  test('the bead back on dispatch-running carries no waiting_reason', async () => {
    const { deps, issue } = setup(failedBead({ meta: { waiting_reason: 'conflict' } }));
    await retryFailedVerify('bw-a', deps);
    assert.deepStrictEqual(issue.labels, ['dispatch-running']);
    assert.strictEqual(issue.metadata?.[META_WAITING_REASON], undefined);
  });

  test('a retry that cannot start puts the reason back before the label, so dispatch-waiting is never read without it', async () => {
    const { deps, issue, log } = setup(failedBead({ meta: { waiting_reason: 'conflict' } }));
    await retryFailedVerify('bw-a', {
      ...deps,
      openTerminal: () => {
        throw new Error('no shell');
      },
    });
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.strictEqual(issue.metadata?.[META_WAITING_REASON], 'conflict');
    assert.ok(log.indexOf(`meta ${META_WAITING_REASON}=conflict`) < log.indexOf('relabel +dispatch-waiting -dispatch-running'), log.join(', '));
  });
});

suite('retry start stamp (bw-rzuv.2 AC1)', () => {
  test('a retry that cannot start restores the stamp it replaced', async () => {
    const { deps, issue } = setup(failedBead({ meta: { [META_DISPATCH_STARTED_AT]: '2020-01-01T00:00:00.000Z' } }));
    await retryFailedVerify('bw-a', {
      ...deps,
      openTerminal: () => {
        throw new Error('no shell');
      },
    });
    assert.strictEqual(issue.metadata?.[META_DISPATCH_STARTED_AT], '2020-01-01T00:00:00.000Z');
  });
});

suite('sendMergeFix: a merge-queue integration failure goes to the bead\'s session (bw-eptd.8)', () => {
  const merging = (meta: Record<string, unknown> = {}) => failedBead({ labels: ['dispatch-merging'], meta: { waiting_reason: undefined, ...meta } });
  const conflict = { kind: 'conflict' as const, files: ['src/a.ts', 'src/b.ts'] };

  test('a live session is resumed with the fix naming the files as its argument, not typed into (bw-dvgg); dispatch-merging becomes dispatch-running, count and fresh start stamp written first', async () => {
    const { deps, issue, log, messages, opened } = setup(merging(), 2, true);
    const out = await sendMergeFix('bw-a', conflict, deps);
    assert.deepStrictEqual(out, { sent: true, attempt: 1, via: 'resume' });
    assert.deepStrictEqual(messages, []);
    assert.strictEqual(opened.length, 1);
    assert.match(opened[0].command, new RegExp(`^claude --PERMS --name "bead bw-a" --resume ${SESSION} "`));
    assert.match(opened[0].command, /conflicts in: src\/a\.ts, src\/b\.ts/);
    assert.match(opened[0].command, /git -c core\.editor=true merge --continue/);
    assert.deepStrictEqual(issue.labels, ['dispatch-running']);
    assert.strictEqual(issue.metadata?.[META_MERGE_FIX_COUNT], '1');
    assert.strictEqual(issue.metadata?.[META_RETRY_COUNT], undefined, 'its own budget, not verifyRetries');
    assert.deepStrictEqual(log.map((l) => l.replace(/=.*/, '')), [`meta ${META_MERGE_FIX_COUNT}`, `meta ${META_DISPATCH_STARTED_AT}`, `meta ${META_MERGE_FIX_TOTAL}`, 'relabel +dispatch-running -dispatch-merging', 'open']);
  });

  suite('bw-xgua: a conflict after the merge target moved does not spend the limit', () => {
    const withTip = (deps: ReturnType<typeof setup>['deps'], tip: string) => ({ ...deps, targetTip: async () => tip });

    test('AC1: the target moved since the last fix: the fix is sent as attempt 1 and the count restarts', async () => {
      const { deps, issue } = setup(merging({ [META_MERGE_FIX_COUNT]: '2', [META_MERGE_FIX_TOTAL]: '2', [META_MERGE_FIX_TARGET]: 'aaa' }), 2, true);
      const out = await sendMergeFix('bw-a', conflict, withTip(deps, 'bbb'));
      assert.deepStrictEqual(out, { sent: true, attempt: 1, via: 'resume' });
      assert.strictEqual(issue.metadata?.[META_MERGE_FIX_COUNT], '1');
      assert.strictEqual(issue.metadata?.[META_MERGE_FIX_TOTAL], '3');
      assert.strictEqual(issue.metadata?.[META_MERGE_FIX_TARGET], 'bbb');
    });

    test('AC2: the target has not moved and the conflict comes back: the limit is charged as before', async () => {
      const { deps, issue, log } = setup(merging({ [META_MERGE_FIX_COUNT]: '2', [META_MERGE_FIX_TARGET]: 'aaa' }), 2, true);
      const out = await sendMergeFix('bw-a', conflict, withTip(deps, 'aaa'));
      assert.strictEqual((out as { reason: string }).reason, 'budget-spent');
      assert.deepStrictEqual(log, []);
      assert.strictEqual(issue.metadata?.[META_MERGE_FIX_COUNT], '2');
    });

    test('AC2: a tip that cannot be read, or none recorded yet, charges the limit as before', async () => {
      const unread = setup(merging({ [META_MERGE_FIX_COUNT]: '2', [META_MERGE_FIX_TARGET]: 'aaa' }), 2, true);
      assert.strictEqual(((await sendMergeFix('bw-a', conflict, { ...unread.deps, targetTip: async () => undefined })) as { reason: string }).reason, 'budget-spent');
      const unrecorded = setup(merging({ [META_MERGE_FIX_COUNT]: '2' }), 2, true);
      assert.strictEqual(((await sendMergeFix('bw-a', conflict, withTip(unrecorded.deps, 'bbb'))) as { reason: string }).reason, 'budget-spent');
    });

    test('AC1: the first fix records the tip it was sent against', async () => {
      const { deps, issue } = setup(merging(), 2, true);
      await sendMergeFix('bw-a', conflict, withTip(deps, 'aaa'));
      assert.strictEqual(issue.metadata?.[META_MERGE_FIX_TARGET], 'aaa');
    });

    test('AC3: the total cap (3 times the limit) ends an endless loop, and the message says the cap was reached', async () => {
      const { deps, log, issue } = setup(merging({ [META_MERGE_FIX_COUNT]: '1', [META_MERGE_FIX_TOTAL]: '6', [META_MERGE_FIX_TARGET]: 'aaa' }), 2, true);
      const out = await sendMergeFix('bw-a', conflict, withTip(deps, 'bbb'));
      assert.strictEqual(out.sent, false);
      assert.strictEqual((out as { reason: string }).reason, 'total-cap');
      assert.match((out as { message: string }).message, /cap of 6 .*reached/);
      assert.deepStrictEqual(log, []);
      assert.deepStrictEqual(issue.labels, ['dispatch-merging']);
    });

    test('a terminal that cannot open restores the count, the total and the recorded tip', async () => {
      const { deps, issue } = setup(merging({ [META_MERGE_FIX_COUNT]: '2', [META_MERGE_FIX_TOTAL]: '2', [META_MERGE_FIX_TARGET]: 'aaa' }), 2, false);
      const out = await sendMergeFix('bw-a', conflict, {
        ...withTip(deps, 'bbb'),
        openTerminal: () => {
          throw new Error('no shell');
        },
      });
      assert.strictEqual((out as { reason: string }).reason, 'start-failed');
      assert.strictEqual(issue.metadata?.[META_MERGE_FIX_COUNT], '2');
      assert.strictEqual(issue.metadata?.[META_MERGE_FIX_TOTAL], '2');
      assert.strictEqual(issue.metadata?.[META_MERGE_FIX_TARGET], 'aaa');
    });
  });

  test('a test failure names the tests; with no live session it resumes dispatch_session in a hidden terminal', async () => {
    const { deps, opened } = setup(merging(), 2, false);
    const out = await sendMergeFix('bw-a', { kind: 'tests', tests: ['suite > breaks on main'], detail: 'rerun failed' }, deps);
    assert.deepStrictEqual(out, { sent: true, attempt: 1, via: 'resume' });
    assert.match(opened[0].command, new RegExp(`^claude --PERMS --name "bead bw-a" --resume ${SESSION} ".*tests now fail: suite breaks on main`));
  });

  test('a spent budget sends nothing and leaves the bead dispatch-merging, count unchanged', async () => {
    const { deps, issue, log } = setup(merging({ [META_MERGE_FIX_COUNT]: '2' }), 2, true);
    const out = await sendMergeFix('bw-a', conflict, deps);
    assert.strictEqual(out.sent, false);
    assert.strictEqual((out as { reason: string }).reason, 'budget-spent');
    assert.match((out as { message: string }).message, /2 of 2 merge fixes \(beadweaver\.lite\.mergeFixRetries\)/);
    assert.deepStrictEqual(log, []);
    assert.deepStrictEqual(issue.labels, ['dispatch-merging']);
  });

  test('no recorded session: refused, nothing changes', async () => {
    const { deps, log } = setup(merging({ [META_DISPATCH_SESSION]: undefined }), 2, true);
    assert.strictEqual(((await sendMergeFix('bw-a', conflict, deps)) as { reason: string }).reason, 'no-session');
    assert.deepStrictEqual(log, []);
  });

  test('a terminal that cannot open puts the bead back to dispatch-merging with the count restored', async () => {
    const { deps, issue } = setup(merging({ [META_MERGE_FIX_COUNT]: '1' }), 2, false);
    const out = await sendMergeFix('bw-a', conflict, {
      ...deps,
      openTerminal: () => {
        throw new Error('no shell');
      },
    });
    assert.strictEqual((out as { reason: string }).reason, 'start-failed');
    assert.deepStrictEqual(issue.labels, ['dispatch-merging']);
    assert.strictEqual(issue.metadata?.[META_MERGE_FIX_COUNT], '1');
  });

  test('bw-xncg.4: a conflict found at verify says so, and a terminal that cannot open puts the bead back to dispatch-verifying, not dispatch-merging', async () => {
    const { deps, issue, opened } = setup(failedBead({ labels: ['dispatch-verifying'], meta: { waiting_reason: undefined } }), 2, true);
    await sendMergeFix('bw-a', { ...conflict, at: 'verify' }, deps);
    assert.match(opened[0].command, /--resume \S+ "Verification found that the current integration ref does not merge into this bead cleanly: merging the ref into it conflicts in: src\/a\.ts, src\/b\.ts\. That merge is paused/);
    assert.deepStrictEqual(issue.labels, ['dispatch-running']);

    const failing = setup(failedBead({ labels: ['dispatch-verifying'], meta: { waiting_reason: undefined } }), 2, false);
    const out = await sendMergeFix('bw-a', { ...conflict, at: 'verify' }, {
      ...failing.deps,
      openTerminal: () => {
        throw new Error('no shell');
      },
    });
    assert.strictEqual((out as { reason: string }).reason, 'start-failed');
    assert.deepStrictEqual(failing.issue.labels, ['dispatch-verifying']);
  });
});

suite('a session with no transcript is never resumed by a retry (bw-jrmm AC4)', () => {
  const sent = { dispatch_sling: '2026-11-17T23:43:46Z' };
  const seen: string[] = [];
  const noTranscript = (worktree: string, session: string): boolean => (seen.push(`${worktree} ${session}`), false);

  test('retryFailedVerify refuses without spending dispatch_retry_count, writing a label or opening a terminal', async () => {
    const { deps, issue, log, opened, messages } = setup(failedBead({ meta: sent }), 1, true);
    const r = await retryFailedVerify('bw-a', { ...deps, hasTranscript: noTranscript });
    assert.strictEqual((r as { reason?: string }).reason, 'never-started');
    assert.match((r as { message: string }).message, /never started.*Relaunch/);
    assert.deepStrictEqual([log, opened, messages], [[], [], []]);
    assert.strictEqual(issue.metadata?.[META_RETRY_COUNT], undefined);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
    assert.ok(seen.includes(`C:/repo/.beads/worktrees/bw-a ${SESSION}`), 'asked about the recorded session in the recorded worktree');
  });

  test('sendFailedVerifyBack (the session-end verify) refuses the same way, spending nothing', async () => {
    const { deps, issue, log, opened } = setup(failedBead({ labels: ['dispatch-verifying'], meta: sent }));
    const r = await sendFailedVerifyBack('bw-a', { ...deps, hasTranscript: noTranscript });
    assert.strictEqual((r as { reason?: string }).reason, 'never-started');
    assert.deepStrictEqual([log, opened], [[], []]);
    assert.strictEqual(issue.metadata?.[META_RETRY_COUNT], undefined);
  });

  test('sendMergeFix refuses the same way, spending no merge fix and leaving the label', async () => {
    const { deps, issue, log, opened } = setup(failedBead({ labels: ['dispatch-merging'], meta: sent }));
    const r = await sendMergeFix('bw-a', { kind: 'conflict', files: ['a.ts'] }, { ...deps, hasTranscript: noTranscript });
    assert.strictEqual((r as { reason?: string }).reason, 'never-started');
    assert.deepStrictEqual([log, opened], [[], []]);
    assert.strictEqual(issue.metadata?.[META_MERGE_FIX_COUNT], undefined);
    assert.deepStrictEqual(issue.labels, ['dispatch-merging']);
  });

  test('a session that wrote its transcript, and a manual claim whose transcript is elsewhere, still resume', async () => {
    const present = setup(failedBead({ meta: sent }), 1, true);
    assert.strictEqual(((await retryFailedVerify('bw-a', { ...present.deps, hasTranscript: () => true })) as { retried?: boolean }).retried, true);
    const manual = setup(failedBead(), 1, true); // no dispatch_sling
    assert.strictEqual(((await retryFailedVerify('bw-a', { ...manual.deps, hasTranscript: () => false })) as { retried?: boolean }).retried, true);
  });
});
