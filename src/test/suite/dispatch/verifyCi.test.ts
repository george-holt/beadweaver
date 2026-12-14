import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Issue } from '../../../backend/types';
import type { CiHost, CiReading, CiRun } from '../../../dispatch/githubCi';
import { runOnGithubCi, type CiValidatePorts } from '../../../dispatch/validateGithubCi';
import type { Validation } from '../../../dispatch/validations';
import { verifyBead, type VerifyBackend, type VerifyWorkspace } from '../../../dispatch/verify';
import { requiredCi as requiredCiOf, type RequiredCiDeps } from '../../../dispatch/verifyCi';
import { memoryBackend, queuedBead } from '../../fakes/memoryBackend';

/** bw-tfwx.11: a required GitHub CI wait ends, and cancels the run, when the bead leaves Verifying; and it reads GitHub only while it waits. */

const SHA = 'c0ffee1234567890';
const CI: Validation = { name: 'ci', commands: [], trigger: 'event', on: 'bead.merge-gate', runsOn: 'githubCi', workflow: 'ci.yml' };
const runningRun: CiRun = { id: 9, name: 'CI', state: 'running', url: 'https://github.test/run/9', branch: 'bead/bw-x', sha: SHA, createdAt: 'x', jobs: [{ id: 1, name: 'linux', state: 'running' }] };
const finished = (state: 'passed' | 'failed'): CiRun => ({ ...runningRun, state, jobs: [{ id: 1, name: 'linux', state }] });

const ws: VerifyWorkspace = {
  async changedFiles() {
    return [{ path: 'src/a.ts', status: 'added' }];
  },
  async addedLines() {
    return [];
  },
  async run() {
    return { exitCode: 0, output: '' };
  },
};

interface Fixture {
  host: CiHost & { reads: number; cancelled: number[] };
  ports: CiValidatePorts;
  sleeps: number;
}

function fixture(readings: CiReading[], leaving?: () => Promise<boolean>): Fixture {
  const host: Fixture['host'] = {
    reads: 0,
    cancelled: [],
    async runs() {
      return readings[Math.min(host.reads++, readings.length - 1)];
    },
    async failedLog() {
      return { ok: true, text: '' };
    },
    async cancel(runId) {
      host.cancelled.push(runId);
      return true;
    },
  };
  const f: Fixture = { host, sleeps: 0, ports: undefined as unknown as CiValidatePorts };
  let clock = 0;
  f.ports = {
    host,
    push: async () => SHA,
    logsDir: async () => path.join(os.tmpdir(), 'bw-verify-ci-unit-logs'),
    progress: () => undefined,
    sleep: async () => void f.sleeps++,
    now: () => (clock += 1000),
    ...(leaving ? { leaving } : {}),
  };
  return f;
}

suite('verify: ci cancel on leaving (bw-tfwx.11)', () => {
  test('verify: ci cancel on leaving: when the bead leaves while the run is going, the run is cancelled and the wait ends as left', async () => {
    let polls = 0;
    const f = fixture([{ ok: true, runs: [] }, { ok: true, runs: [runningRun] }], async () => ++polls > 2);
    const out = await runOnGithubCi(f.ports, CI, '/wt', 'bead/bw-x', SHA);
    assert.strictEqual(out.kind, 'left');
    assert.deepStrictEqual(f.host.cancelled, [9], 'the running GitHub run was cancelled');
  });

  test('verify: ci cancel on leaving: a bead that is still Verifying is waited on, and nothing is cancelled when the run finishes', async () => {
    const f = fixture([{ ok: true, runs: [] }, { ok: true, runs: [runningRun] }, { ok: true, runs: [finished('passed')] }], async () => false);
    const out = await runOnGithubCi(f.ports, CI, '/wt', 'bead/bw-x', SHA);
    assert.strictEqual(out.kind, 'finished');
    assert.deepStrictEqual(f.host.cancelled, []);
  });

  test('verify: ci cancel on leaving: a run that has already finished is not cancelled', async () => {
    let polls = 0;
    const f = fixture([{ ok: true, runs: [] }, { ok: true, runs: [finished('passed')] }], async () => ++polls > 1);
    const out = await runOnGithubCi(f.ports, CI, '/wt', 'bead/bw-x', SHA);
    assert.deepStrictEqual(f.host.cancelled, []);
    assert.ok(out.kind === 'left' || out.kind === 'finished');
  });

  suite('through verify', () => {
    const required = (f: Fixture, record: unknown[] = []) =>
      requiredCiOf({
        table: () => [CI],
        lookup: async () => undefined,
        record: async (i) => void record.push(i),
        ports: () => f.ports,
        head: async () => ({ commit: SHA, tree: 'tree1' }),
      } satisfies RequiredCiDeps);

    test('verify: ci cancel on leaving: a bead the user rejected, set aside or closed meanwhile is not relabelled by the verify that was waiting', async () => {
      for (const meanwhile of [{ labels: ['dispatch-waiting'] }, { labels: ['dispatch-verifying', 'hold'] }, { status: 'closed' as const, labels: ['dispatch-verifying'] }]) {
        const base = queuedBead('bw-x', '/wt');
        const backend = memoryBackend([{ ...base, labels: ['dispatch-verifying'], metadata: { ...base.metadata, handoff_at: new Date().toISOString() } }]);
        const f = fixture([{ ok: true, runs: [] }, { ok: true, runs: [runningRun] }], async () => {
          const now = backend.all.get('bw-x') as Issue;
          return now.status === 'closed' || (now.labels ?? []).includes('hold') || !(now.labels ?? []).includes('dispatch-verifying');
        });
        // The user acts while the run is going: the first read of GitHub is where the bead is changed.
        const origRuns = f.host.runs.bind(f.host);
        let acted = false;
        f.host.runs = async () => {
          if (f.host.reads === 1 && !acted) {
            acted = true;
            if (meanwhile.status) {
              await backend.update?.('bw-x', { status: meanwhile.status } as never);
            }
            const cur = backend.all.get('bw-x') as Issue;
            for (const l of cur.labels ?? []) {
              await backend.removeLabel('bw-x', l);
            }
            for (const l of meanwhile.labels) {
              await backend.addLabel('bw-x', l);
            }
          }
          return origRuns();
        };
        const result = await verifyBead('bw-x', backend as unknown as VerifyBackend, ws, { commands: ['npm test'], requiredCi: required(f) });
        const after = backend.all.get('bw-x') as Issue;
        assert.strictEqual(result.leftWhileWaiting, true, JSON.stringify(meanwhile));
        assert.deepStrictEqual(after.labels?.slice().sort(), meanwhile.labels.slice().sort(), 'verify wrote no label over the user\'s');
        assert.deepStrictEqual(f.host.cancelled, [9]);
      }
    });
  });
});

suite('github ci idle (bw-tfwx.11)', () => {
  test('github ci idle: a verify with no required GitHub CI validation never reads GitHub', async () => {
    const f = fixture([{ ok: true, runs: [] }]);
    const base = queuedBead('bw-x', '/wt');
    const backend = memoryBackend([{ ...base, labels: ['dispatch-verifying'], metadata: { ...base.metadata, handoff_at: new Date().toISOString() } }]);
    const manual = requiredCiOf({ table: () => [{ ...CI, trigger: 'manual', on: undefined }], lookup: async () => undefined, record: async () => undefined, ports: () => f.ports, head: async () => ({ commit: SHA, tree: 't' }) });
    const result = await verifyBead('bw-x', backend as unknown as VerifyBackend, ws, { commands: ['npm test'], requiredCi: manual });
    assert.strictEqual(result.passed, true, JSON.stringify(result.checks));
    assert.strictEqual(f.host.reads, 0);
  });

  test('github ci idle: once the run has finished, the wait reads nothing more and sleeps no more', async () => {
    const f = fixture([{ ok: true, runs: [] }, { ok: true, runs: [finished('passed')] }]);
    await runOnGithubCi(f.ports, CI, '/wt', 'bead/bw-x', SHA);
    const reads = f.host.reads;
    const sleeps = f.sleeps;
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(f.host.reads, reads);
    assert.strictEqual(f.sleeps, sleeps);
  });

  test('github ci idle: a wait that ended because the bead left reads nothing more either', async () => {
    let polls = 0;
    const f = fixture([{ ok: true, runs: [] }, { ok: true, runs: [runningRun] }], async () => ++polls > 2);
    await runOnGithubCi(f.ports, CI, '/wt', 'bead/bw-x', SHA);
    const reads = f.host.reads;
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(f.host.reads, reads);
  });

  test('github ci idle: one wait reads once per poll, not once per bead or per second', async () => {
    const f = fixture([{ ok: true, runs: [] }, { ok: true, runs: [runningRun] }, { ok: true, runs: [runningRun] }, { ok: true, runs: [finished('passed')] }]);
    await runOnGithubCi(f.ports, CI, '/wt', 'bead/bw-x', SHA);
    assert.strictEqual(f.host.reads, 4, 'one read before the push and one per poll after it');
    assert.ok(fs.existsSync(os.tmpdir()));
  });
});
