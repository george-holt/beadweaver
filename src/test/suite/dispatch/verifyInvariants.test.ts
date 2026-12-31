import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { WAITING_REASONS } from '../../../dispatch/conventions';
import { CheckResult, VerifyBackend, VerifyWorkspace, checkSummary, decisionOf, onlyConflicts, verifyBead } from '../../../dispatch/verify';

/**
 * Verify-verdict invariants (bw-jztx.9, the bw-yyqq technique): the verdict is a function of the checks alone, so
 * enumerate the inputs that decide each check and assert the verdict, its label, its reason and its summary agree.
 */

const NAMES: CheckResult['name'][] = ['handoff', 'acceptance', 'merge', 'rerun', 'test-integrity'];

suite('checkSummary (bw-jztx.9)', () => {
  test('for every pass/fail combination of up to 5 checks, "N of M" counts exactly the passed checks, N = M iff all passed', () => {
    for (let m = 1; m <= NAMES.length; m++) {
      for (let mask = 0; mask < 1 << m; mask++) {
        const checks: CheckResult[] = NAMES.slice(0, m).map((name, i) => ({ name, ok: (mask & (1 << i)) !== 0, detail: `why ${name}\nsecond line` }));
        const passed = checks.filter((c) => c.ok).length;
        const summary = checkSummary(checks);
        assert.ok(summary.endsWith(`(${passed} of ${m})`), summary);
        assert.strictEqual(/\((\d+) of \1\)$/.test(summary), checks.every((c) => c.ok), summary);
        assert.ok(!summary.includes('second line'), `only a failed check's first line is shown: ${summary}`);
        for (const c of checks.filter((x) => !x.ok)) {
          assert.ok(summary.includes(`why ${c.name}`), `a failed check is named with its detail: ${summary}`);
        }
      }
    }
  });
});

const GOOD_EVIDENCE = [{ criterion: 1, met: true, evidence: 'a test' }];

function issueWith(evidence: unknown): Issue {
  return {
    id: 'bw-x',
    title: 'x',
    status: 'in_progress',
    priority: 1,
    issueType: 'feature',
    acceptanceCriteria: 'One criterion',
    labels: ['dispatch-verifying'],
    dependencies: [],
    metadata: { outcome: 'done', summary: 's', handoff: 'h', tests_touched: '[]', ac_evidence: JSON.stringify(evidence) },
  };
}

function backend(issue: Issue): VerifyBackend {
  return {
    async show() {
      return JSON.parse(JSON.stringify(issue));
    },
    async relabel(_id, add, remove) {
      issue.labels = [...(issue.labels ?? []).filter((l) => l !== add && !remove.includes(l)), add];
    },
    async setMetadata(_id, key, value) {
      issue.metadata = { ...issue.metadata, [key]: value };
    },
    async unsetMetadata(_id, key) {
      const rest = { ...issue.metadata };
      delete rest[key];
      issue.metadata = rest;
    },
  };
}

const COMMANDS = ['npm run compile', 'npm test'];

function workspace(exits: Record<string, number>, rebases: boolean): VerifyWorkspace {
  return {
    async changedFiles() {
      return [{ path: 'src/dispatch/verify.ts', status: 'added' as const }];
    },
    async addedLines() {
      return [];
    },
    async run(command) {
      return { exitCode: exits[command] ?? 0, output: exits[command] ? 'boom' : '' };
    },
    ...(rebases ? {} : { prepare: async () => ({ ok: false as const, conflicts: ['src/a.ts'] }) }),
  };
}

suite('verifyBead verdict (bw-jztx.9)', () => {
  test('passed is true iff every check passed, and label, reason and summary follow, over every input that decides a check', async () => {
    let cases = 0;
    for (const evidence of [GOOD_EVIDENCE, []]) {
      for (const compile of [0, 1]) {
        for (const test of [0, 2]) {
          for (const rebases of [true, false]) {
            const issue = issueWith(evidence);
            const r = await verifyBead('bw-x', backend(issue), workspace({ 'npm run compile': compile, 'npm test': test }, rebases), { commands: COMMANDS });
            const ctx = JSON.stringify({ evidence: evidence.length, compile, test, rebases, checks: r.checks.map((c) => `${c.name}:${c.ok}`) });
            const allOk = r.checks.every((c) => c.ok);
            assert.strictEqual(r.passed, allOk, ctx);
            assert.strictEqual(r.label, allOk ? 'dispatch-needs-merge' : 'dispatch-waiting', ctx);
            assert.deepStrictEqual(issue.labels, [r.label], `the bead carries exactly the verdict's label: ${ctx}`);
            assert.strictEqual(r.waitingReason !== undefined, !allOk, `waitingReason is set exactly on a failure: ${ctx}`);
            assert.strictEqual(r.reason !== undefined, !allOk, `reason is set exactly on a failure: ${ctx}`);
            assert.ok(/\((\d+) of \1\)$/.test(checkSummary(r.checks)) === allOk, ctx);
            if (!allOk) {
              for (const c of r.checks.filter((x) => !x.ok)) {
                assert.ok(r.reason!.includes(`${c.name}:`), `every failed check is in the reason: ${ctx}`);
              }
              const failedNames = r.checks.filter((c) => !c.ok).map((c) => c.name);
              // bw-derz: a merge failure is a conflict, else a failed acceptance check is criteria-unmet, else checks-failed.
              assert.strictEqual(r.waitingReason, failedNames.includes('merge') ? 'conflict' : failedNames.includes('acceptance') ? 'criteria-unmet' : 'checks-failed', ctx);
              assert.strictEqual(onlyConflicts(r), r.checks.filter((c) => !c.ok).every((c) => c.name === 'merge'), ctx);
            } else {
              assert.strictEqual(onlyConflicts(r), false, ctx);
            }
            cases++;
          }
        }
      }
    }
    assert.strictEqual(cases, 16);
  });
});

suite('decisionOf (bw-jztx.9)', () => {
  const waiting = (reason: string, meta: Record<string, unknown> = {}): Issue => ({
    ...issueWith(GOOD_EVIDENCE),
    labels: ['dispatch-waiting'],
    metadata: { waiting_reason: reason, ...meta },
  });

  test('every waiting reason that is a failure gets a decision whose recommendation is one of its options', () => {
    for (const reason of WAITING_REASONS.filter((x) => x !== 'question' && x !== 'permission')) {
      for (const retries of [undefined, '0', '1', '2']) {
        const d = decisionOf(waiting(reason), retries === undefined ? {} : { dispatch_retry_count: retries });
        assert.ok(d, `${reason}/${retries}`);
        assert.ok(d.options.some((o) => o.label === d.recommendation.option), `${reason}/${retries}: recommendation is not an option`);
        assert.ok(d.ask.trim().length > 0);
      }
    }
  });

  test('a bead that is not waiting on the human has no decision', () => {
    for (const labels of [[], ['dispatch-running'], ['dispatch-needs-merge'], ['dispatch-verifying'], ['dispatch-queued']]) {
      assert.strictEqual(decisionOf({ ...issueWith(GOOD_EVIDENCE), labels }, {}), undefined, labels.join(','));
    }
  });
});
