import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { META_MERGED_COMMIT, META_SLING, META_VERIFY } from '../../../dispatch/conventions';
import { BeadWorkspaces, Launcher, SessionTerminals } from '../../../dispatch/launcher';
import { MergeQueue } from '../../../dispatch/mergeQueue';
import { verifyBead, VerifyWorkspace } from '../../../dispatch/verify';
import { BdWriteCounter } from '../../fakes/bdWriteCounter';
import { FakeRepo } from '../../fakes/fakeRepo';
import { lifecycleBdCalls } from '../../fakes/lifecycleScenario';
import { queuedBead } from '../../fakes/memoryBackend';

/**
 * bw-kmvu: a lifecycle transition is ONE `bd update` (labels, status and every metadata key together), so a reader
 * never sees half of it and a transition costs one Dolt commit, not several. `BdWriteCounter` counts the bd processes
 * a caller would spawn; the rule is in docs/design/conventions.md "One bd write per transition".
 */
suite('one write per transition (bw-kmvu)', () => {
  const stubTerminals = { open() {}, show() {}, focus: () => true, hide: () => true, isLive: () => false, openPlain() {}, stop: async () => ({ stopped: true }) } as unknown as SessionTerminals;
  const stubWorkspaces: BeadWorkspaces = {
    ensure: async (id: string) => ({ branch: `bead/${id}`, path: `C:/repo/.beads/worktrees/${id}`, created: { branch: true, worktree: true } }),
    discard: async () => {},
    push: async () => {},
  } as unknown as BeadWorkspaces;
  const open = (id: string): Issue => ({ id, title: id, status: 'open', priority: 1, issueType: 'task', acceptanceCriteria: 'It works.', labels: [], dependencies: [] });

  test('claim or launch: one update carries the label, status, workspace, session and sling record', async () => {
    const backend = new BdWriteCounter([open('bw-a')]);
    const launcher = new Launcher(backend, stubTerminals, () => 2, () => [], () => undefined, stubWorkspaces, () => 'sid');
    assert.deepStrictEqual(await launcher.launch('bw-a'), { launched: true });
    assert.deepStrictEqual(backend.bdCalls, ['update']);
    const b = backend.all.get('bw-a') as Issue;
    assert.deepStrictEqual(b.labels, ['dispatch-running']);
    assert.strictEqual(b.status, 'in_progress');
    assert.strictEqual(b.metadata?.dispatch_session, 'sid');
    assert.ok(b.metadata?.[META_SLING], 'the sling record is stored by the same write');
  });

  test('a queued launch (the cap holds it) is one update too', async () => {
    const backend = new BdWriteCounter([open('bw-a'), { ...open('bw-b'), status: 'in_progress', labels: ['dispatch-running'] }]);
    const launcher = new Launcher(backend, stubTerminals, () => 1, () => [], () => undefined, stubWorkspaces, () => 'sid');
    const result = await launcher.launch('bw-a');
    assert.strictEqual((result as { queued?: boolean }).queued, true);
    assert.deepStrictEqual(backend.bdCalls, ['update']);
    assert.deepStrictEqual((backend.all.get('bw-a') as Issue).labels, ['dispatch-queued']);
  });

  const verifying = (over: Record<string, unknown> = {}): Issue => ({
    id: 'bw-x',
    title: 'x',
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: 'It works',
    labels: ['dispatch-verifying'],
    dependencies: [],
    metadata: {
      outcome: 'done',
      summary: 's',
      handoff: 'h',
      tests_touched: '[]',
      ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'ran it' }]),
      failure_reason: 'an earlier failure',
      waiting_reason: 'blocked',
      ...over,
    },
  });
  const workspace: VerifyWorkspace = {
    changedFiles: async () => [{ path: 'src/a.ts', status: 'added' }],
    addedLines: async () => [],
    removedLines: async () => [],
    run: async () => ({ exitCode: 0, output: '' }),
  };

  test('verify result: the record, the label and every stale key go in one update', async () => {
    const backend = new BdWriteCounter([verifying()]);
    const result = await verifyBead('bw-x', backend, workspace, { commands: ['npm test'] });
    assert.strictEqual(result.passed, true);
    assert.deepStrictEqual(backend.bdCalls, ['update']);
    const b = backend.all.get('bw-x') as Issue;
    assert.deepStrictEqual(b.labels, ['dispatch-needs-merge']);
    assert.ok(b.metadata?.[META_VERIFY]);
    assert.strictEqual(b.metadata?.failure_reason, undefined, 'the old failure is unset by the same write');
    assert.strictEqual(b.metadata?.waiting_reason, undefined);
  });

  test('a failed verify that waits on the user is one update, reason and failure included', async () => {
    const backend = new BdWriteCounter([verifying({ ac_evidence: '[]' })]);
    const result = await verifyBead('bw-x', backend, workspace, { commands: ['npm test'] });
    assert.strictEqual(result.passed, false);
    assert.deepStrictEqual(backend.bdCalls, ['update']);
    assert.deepStrictEqual((backend.all.get('bw-x') as Issue).labels, ['dispatch-waiting']);
  });

  test('merge: the stamp, push mark and branch stats are one update, then close, then one label update', async () => {
    const repo = new FakeRepo();
    const { dir } = repo.makeBead('bw-m', 'm.txt');
    const backend = new BdWriteCounter([queuedBead('bw-m', dir)]);
    await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: ['pass'] }).process([...backend.all.values()]);
    // The stamp a retried pass heals from (with the stats), the close (its own bd verb), and the label drop after it.
    assert.deepStrictEqual(backend.bdCalls, ['update', 'close', 'update']);
    const b = backend.all.get('bw-m') as Issue;
    assert.ok(b.metadata?.[META_MERGED_COMMIT]);
    assert.strictEqual(b.status, 'closed');
    assert.deepStrictEqual(b.labels, []);
  });

  /**
   * AC2, reproducibly and without waiting for history. `report.js --bd-writes` counts bd write calls per landed bead
   * from latency samples recorded by real runs, so it cannot move until beads run on this code. Here the same counting
   * (scripts/metrics/bdWrites.js, unchanged) runs over a deterministic trace: one bead through the real launch,
   * handoff, verify, Merge and merge-queue code against a counting backend, compared with the baseline fixture, the
   * same scenario recorded on e581d95f, the commit before this bead.
   */
  const metric = require('../../../../scripts/metrics/bdWrites.js') as {
    analyse(samples: unknown[], beads: unknown[]): { n: number; median: number | null; perBead: { writes: number }[] };
  };
  const samplesOf = (calls: Record<string, string[]>) =>
    Object.entries(calls).map(([action, verbs], i) => ({ at: `2026-11-18T00:00:0${i}.000Z`, action, beadId: 'bw-s', phases: verbs.map((v) => ({ name: `bd ${v}` })) }));
  const landedBead = { id: 'bw-s', status: 'closed', closed_at: '2026-11-18T01:00:00.000Z', metadata: { merged_commit: 'abc' } };

  test('one bead through launch, handoff, verify and merge makes fewer bd writes than at e581d95f, by the metric\'s own counting', async () => {
    const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../scripts/metrics/fixtures/bd-writes-lifecycle-baseline.json'), 'utf8')) as { commit: string; calls: Record<string, string[]> };
    const now = await lifecycleBdCalls();
    assert.strictEqual(now.landed, true, now.outcomes);

    assert.deepStrictEqual({ launch: now.launch, handoff: now.handoff, verify: now.verify, merge: now.merge }, {
      launch: ['update'],
      handoff: ['update'],
      verify: ['update'],
      merge: ['update', 'update', 'close', 'update'], // the Merge verb's label, the stamp, bd close, the label drop
    });
    const before = metric.analyse(samplesOf(baseline.calls), [landedBead]);
    const after = metric.analyse(samplesOf({ launch: now.launch, handoff: now.handoff, verify: now.verify, merge: now.merge }), [landedBead]);
    assert.strictEqual(before.n, 1);
    assert.strictEqual(after.n, 1);
    assert.deepStrictEqual([before.median, after.median], [11, 7], `baseline ${baseline.commit}: 11 writes, now 7`);
    assert.ok((after.median as number) < (before.median as number));
  });

  test('handoff: scripts/dispatch/handoff.js sets its metadata and labels in one bd update', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../../scripts/dispatch/handoff.js'), 'utf8');
    assert.strictEqual((src.match(/run\(\['update'/g) ?? []).length, 1);
    // demoArgs: bw-vbsy.1's demo_media key; unset: bw-mnwm's stale ask on a no-change handoff. All in the same single update.
    assert.match(src, /run\(\['update', id, \.\.\.metadataArgs\(handoff\), \.\.\.unset\.flatMap\(\(k\) => \['--unset-metadata', k\]\), \.\.\.demoArgs, \.\.\.labelArgs\(bead\.labels\)\]\)/);
  });
});
