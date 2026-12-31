import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { DispatchActions, ActionsBackend, ActionsDeps } from '../../dispatch/actions';
import { planRerun, priorFailureOf, RerunAdvisor, RerunAdviceRequest, RerunChoice, RerunPlan } from '../../dispatch/rerunFailed';
import { gitVerifyWorkspace, recheckBead } from '../../dispatch/verifyWorkspace';
import { verifyBead, VerifyResult } from '../../dispatch/verify';

// bw-xbtm: after a failed verify, only what failed runs again, on a real git repo and branch through the real verify workspace.

/** Appends what each run did to `ran.log`, and passes unless `flag` is absent. */
const PASSING = "require('fs').appendFileSync(process.env.BW_RERUN_RAN, 'compile\\n');";
/**
 * A test runner that accepts a test list: BW_TEST_GREP narrows its three tests, it logs its run like this repo's runners,
 * and test `beta` fails while the flag file is absent.
 */
const RUNNER = `
const fs = require('fs');
const { execFileSync } = require('child_process');
const grep = process.env.BW_TEST_GREP;
const all = ['suite alpha', 'suite beta (x)', 'suite gamma'];
const run = grep ? all.filter((t) => new RegExp(grep).test(t)) : all;
const failing = run.filter((t) => t === 'suite beta (x)' && !fs.existsSync(process.env.BW_RERUN_FIXED));
fs.appendFileSync(process.env.BW_RERUN_RAN, 'test ' + run.join(',') + '\\n');
fs.appendFileSync(process.env.BW_RUN_LOG_FILE, JSON.stringify({ at: new Date().toISOString(), command: 'npm test', commit: execFileSync('git', ['rev-parse', 'HEAD']).toString().trim(), passed: run.length - failing.length, failed: failing.length, failingTests: failing, scope: grep ? 'narrowed' : 'full', ...(grep ? { filter: { grep } } : {}) }) + '\\n');
process.exit(failing.length ? 1 : 0);
`;
const COMMANDS = ['node compile.js', 'node test.js'];

interface Fixture {
  dir: string;
  issue: () => Issue;
  backend: ActionsBackend;
  workspaceFor: () => ReturnType<typeof gitVerifyWorkspace>;
  git: (...args: string[]) => string;
  /** The lines the commands appended since the last call. */
  ran: () => string[];
  fix: () => void;
  verify: () => Promise<VerifyResult>;
  actions: (advisor: RerunAdvisor, choose: (plan: RerunPlan) => RerunChoice | undefined) => DispatchActions;
}

async function withFixture(body: (f: Fixture) => Promise<void>): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-rerun-'));
  const dir = path.join(root, 'repo');
  const tmp = path.join(root, 'tmp');
  fs.mkdirSync(dir);
  fs.mkdirSync(tmp);
  const saved = { ...process.env };
  process.env.BW_RERUN_RAN = path.join(root, 'ran.log');
  process.env.BW_RERUN_FIXED = path.join(root, 'fixed');
  process.env.BW_RUN_LOG_FILE = path.join(root, 'runs.jsonl');
  delete process.env.BW_TEST_GREP;
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  try {
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(dir, 'compile.js'), PASSING);
    fs.writeFileSync(path.join(dir, 'test.js'), RUNNER);
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    git('checkout', '-q', '-b', 'bead/x');
    fs.writeFileSync(path.join(dir, 'work.txt'), '1');
    git('add', '.');
    git('commit', '-q', '-m', 'work');
    const issue: Issue = {
      id: 'bw-xbtm',
      title: 'x',
      status: 'in_progress',
      priority: 1,
      issueType: 'task',
      acceptanceCriteria: 'It works',
      labels: ['dispatch-verifying'],
      dependencies: [],
      metadata: { outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]', git_worktree_path: dir },
    };
    const meta = issue.metadata as Record<string, unknown>;
    const backend = {
      show: async () => ({ ...issue, labels: [...(issue.labels ?? [])], metadata: { ...meta } }),
      addLabel: async (_id: string, l: string) => void (issue.labels = [...new Set([...(issue.labels ?? []), l])]),
      removeLabel: async (_id: string, l: string) => void (issue.labels = (issue.labels ?? []).filter((x) => x !== l)),
      relabel: async (_id: string, add: string, remove: string[]) => void (issue.labels = [...new Set([...(issue.labels ?? []).filter((x) => !remove.includes(x)), add])]),
      setMetadata: async (_id: string, k: string, v: string) => void (meta[k] = v),
      unsetMetadata: async (_id: string, k: string) => void delete meta[k],
    } as unknown as ActionsBackend;
    const workspaceFor = () => gitVerifyWorkspace(dir, { tmpDir: tmp, beadId: issue.id });
    let seen = 0;
    const fixture: Fixture = {
      dir,
      issue: () => issue,
      backend,
      workspaceFor,
      git,
      ran: () => {
        const lines = fs.existsSync(process.env.BW_RERUN_RAN!) ? fs.readFileSync(process.env.BW_RERUN_RAN!, 'utf8').split('\n').filter(Boolean) : [];
        const out = lines.slice(seen);
        seen = lines.length;
        return out;
      },
      fix: () => fs.writeFileSync(process.env.BW_RERUN_FIXED!, ''),
      verify: () => verifyBead(issue.id, backend, workspaceFor(), { commands: COMMANDS }),
      actions: (advisor, choose) =>
        new DispatchActions({
          backend,
          launcher: {} as ActionsDeps['launcher'],
          ui: { chooseSetAside: async () => undefined, chooseRerun: async (_id: string, plan: RerunPlan) => choose(plan) },
          model: () => undefined,
          verify: async () => assert.fail('a waiting bead is re-checked, not verified'),
          recheck: async (id, rerun) => void (await recheckBead(id, backend, workspaceFor, COMMANDS, undefined, undefined, undefined, undefined, undefined, undefined, undefined, rerun)),
          planRerun: async () => {
            const prior = priorFailureOf(meta.verify);
            return prior ? planRerun(prior, workspaceFor(), advisor, { beadId: issue.id, cwd: dir }) : undefined;
          },
          refresh: () => undefined,
          epicBaseline: () => new Map(),
        }),
    };
    await body(fixture);
  } finally {
    for (const k of ['BW_RERUN_RAN', 'BW_RERUN_FIXED', 'BW_RUN_LOG_FILE', 'BW_TEST_GREP']) {
      if (saved[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = saved[k];
      }
    }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

const rerunCheck = (issue: Issue) => (JSON.parse(String(issue.metadata?.verify)) as VerifyResult).checks.find((c) => c.name === 'rerun')!;
const noAgent: RerunAdvisor = async () => assert.fail('nothing moved, so no agent is asked');

suite('re-run only what failed (real git)', () => {
  test('earlier passes are reused with their logs, only the failed test runs, and a pass is Ready to merge', async () => {
    await withFixture(async (f) => {
      const first = await f.verify();
      assert.strictEqual(first.passed, false);
      assert.deepStrictEqual(f.ran(), ['compile', 'test suite alpha,suite beta (x),suite gamma']);

      f.fix();
      let shown: RerunPlan | undefined;
      const r = await f.actions(noAgent, (plan) => {
        shown = plan;
        return { runAgain: [], onlyFailedTests: true };
      }).verifyNow('bw-xbtm');

      assert.strictEqual(r.verified, true);
      assert.strictEqual(shown?.moved, false);
      assert.deepStrictEqual(shown?.passes.map((p) => [p.command, p.runAgain]), [['node compile.js', false]]);
      assert.deepStrictEqual(shown?.failed, ['node test.js']);
      assert.deepStrictEqual(f.ran(), ['test suite beta (x)'], 'neither the passed command nor the passed tests ran again');
      assert.ok(f.issue().labels?.includes('dispatch-needs-merge'), String(f.issue().labels));
      const runs = rerunCheck(f.issue()).runs!;
      assert.strictEqual(runs[0].reused, true);
      assert.ok(fs.existsSync(runs[0].reusedFrom!.logPath!), 'the reused pass names a log that exists');
      assert.match(rerunCheck(f.issue()).detail, /reused/);
      assert.ok(rerunCheck(f.issue()).detail.includes(runs[0].reusedFrom!.logPath!));
      assert.strictEqual((JSON.parse(String(f.issue().metadata?.verify)) as VerifyResult).verifiedTree, undefined, 'a narrowed run never lets the merge queue skip its re-check');
    });
  });

  test('a re-run that fails again waits on the user with the new failure', async () => {
    await withFixture(async (f) => {
      await f.verify();
      f.ran();
      await f.actions(noAgent, () => ({ runAgain: [], onlyFailedTests: true })).verifyNow('bw-xbtm');
      assert.deepStrictEqual(f.ran(), ['test suite beta (x)']);
      assert.ok(f.issue().labels?.includes('dispatch-waiting'), String(f.issue().labels));
      assert.strictEqual(f.issue().metadata?.waiting_reason, 'checks-failed');
      assert.match(String(f.issue().metadata?.failure_reason), /node test\.js.*exit 1/);
    });
  });

  test('when the target moved, the agent suggests what else to run, and it runs', async () => {
    await withFixture(async (f) => {
      await f.verify();
      f.ran();
      f.git('checkout', '-q', 'main');
      fs.writeFileSync(path.join(f.dir, 'moved.txt'), '1');
      f.git('add', '.');
      f.git('commit', '-q', '-m', 'main moved');
      f.git('update-ref', 'refs/beadweaver/main', 'main'); // the target verify merges onto
      f.git('checkout', '-q', 'bead/x');
      f.fix();
      let asked: RerunAdviceRequest | undefined;
      let shown: RerunPlan | undefined;
      const advisor: RerunAdvisor = async (req) => {
        asked = req;
        return { rerun: ['node compile.js'], reason: 'moved.txt is compiled' };
      };
      await f.actions(advisor, (plan) => {
        shown = plan;
        return { runAgain: plan.passes.filter((p) => p.runAgain).map((p) => p.command), onlyFailedTests: true };
      }).verifyNow('bw-xbtm');

      assert.deepStrictEqual(asked?.changed, ['moved.txt']);
      assert.strictEqual(shown?.moved, true);
      assert.strictEqual(shown?.reason, 'moved.txt is compiled');
      assert.deepStrictEqual(shown?.passes.map((p) => [p.command, p.runAgain]), [['node compile.js', true]]);
      assert.deepStrictEqual(f.ran(), ['compile', 'test suite beta (x)']);
      assert.ok(f.issue().labels?.includes('dispatch-needs-merge'));
    });
  });

  test('the user can change the suggestion before the re-run starts, or cancel it', async () => {
    await withFixture(async (f) => {
      await f.verify();
      f.ran();
      fs.writeFileSync(path.join(f.dir, 'more.txt'), '1');
      f.git('add', '.');
      f.git('commit', '-q', '-m', 'the branch moved');
      f.fix();
      const advisor: RerunAdvisor = async () => ({ rerun: ['node compile.js'], reason: 'r' });

      const cancelled = await f.actions(advisor, () => undefined).verifyNow('bw-xbtm');
      assert.strictEqual(cancelled.verified, false);
      assert.deepStrictEqual(f.ran(), [], 'nothing runs when the user cancels');
      assert.ok(f.issue().labels?.includes('dispatch-waiting'));

      // Overrides both: keeps the suggested pass, and runs the whole failed command rather than only its failed tests.
      await f.actions(advisor, () => ({ runAgain: [], onlyFailedTests: false })).verifyNow('bw-xbtm');
      assert.deepStrictEqual(f.ran(), ['test suite alpha,suite beta (x),suite gamma']);
      assert.strictEqual((JSON.parse(String(f.issue().metadata?.verify)) as VerifyResult).verifiedTree, undefined, 'a pass reused from another tree never lets the merge queue skip its re-check');
    });
  });

  test('an agent that cannot answer suggests running every earlier pass again', async () => {
    await withFixture(async (f) => {
      await f.verify();
      fs.writeFileSync(path.join(f.dir, 'more.txt'), '1');
      f.git('add', '.');
      f.git('commit', '-q', '-m', 'the branch moved');
      const plan = await planRerun(priorFailureOf(f.issue().metadata?.verify)!, f.workspaceFor(), async () => assert.fail('claude is not installed'), { beadId: 'bw-xbtm', cwd: f.dir });
      assert.deepStrictEqual(plan.passes.map((p) => p.runAgain), [true]);
      assert.match(plan.reason, /claude is not installed/);
    });
  });
});
