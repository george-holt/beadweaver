import { Issue } from '../../backend/types';
import { Launcher, SessionTerminals } from '../../dispatch/launcher';
import { transition } from '../../dispatch/lifecycle';
import { MergeQueue } from '../../dispatch/mergeQueue';
import { verifyBead } from '../../dispatch/verify';
import { BdWriteCounter } from './bdWriteCounter';
import { FakeRepo } from './fakeRepo';

/**
 * One bead through the real launch, handoff, verify and merge code against a counting backend, so the number of bd
 * calls the extension makes per landed bead can be measured without waiting for history (bw-kmvu). The result is the bd
 * verbs in call order, the same names `scripts/metrics/bdWrites.js` counts from latency samples.
 *
 * Written to run unchanged on older commits: the baseline in scripts/metrics/fixtures/bd-writes-lifecycle-baseline.json
 * is this function's output on e581d95f, the commit before bw-kmvu.
 */
export async function lifecycleBdCalls(): Promise<{ launch: string[]; handoff: string[]; verify: string[]; merge: string[]; landed: boolean; outcomes: string }> {
  const repo = new FakeRepo();
  const { dir } = repo.makeBead('bw-s', 's.txt');
  const bead: Issue = { id: 'bw-s', title: 'bw-s', status: 'open', priority: 1, issueType: 'task', acceptanceCriteria: 'It works.', labels: [], dependencies: [] };
  const backend = new BdWriteCounter([bead]);
  const terminals = { open() {}, show() {}, focus: () => true, hide: () => true, isLive: () => false, openPlain() {}, stop: async () => ({ stopped: true }) } as unknown as SessionTerminals;
  const workspaces = {
    ensure: async (id: string) => ({ branch: `bead/${id}`, path: dir, created: { branch: true, worktree: true } }),
    discard: async () => {},
    push: async () => {},
  } as never;
  const take = (): string[] => backend.bdCalls.splice(0);

  await new Launcher(backend, terminals, () => 2, () => [], () => undefined, workspaces, () => 'sid').launch('bw-s');
  const launch = take();

  // The session's handoff is scripts/dispatch/handoff.js: one `bd update` of metadata and labels (asserted by its own
  // test). Applied here directly, and counted as that one call.
  await backend.update('bw-s', {
    addLabels: ['dispatch-verifying'],
    removeLabels: ['dispatch-running'],
    metadata: { handoff_at: new Date(Date.now() + 1000).toISOString(), outcome: 'done', summary: 's', handoff: 'h', tests_touched: '[]', ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'ran it' }]) },
  });
  take();
  const handoff = ['update'];

  const workspace = {
    changedFiles: async () => [{ path: 'src/a.ts', status: 'added' as const }],
    addedLines: async () => [],
    removedLines: async () => [],
    run: async () => ({ exitCode: 0, output: '' }),
  };
  await verifyBead('bw-s', backend, workspace, { commands: ['npm test'] });
  const verify = take();

  // The user presses Merge on the Ready to merge bead: the verb's write (DispatchActions.enqueue, no review criteria or
  // rating here) is one transition, then the queue lands it. The queue's input is the bead as the store holds it.
  await transition(backend, 'bw-s', { from: 'dispatch-needs-merge', to: 'dispatch-merging' });
  const queued = backend.all.get('bw-s') as Issue;
  const outcomes = await new MergeQueue({ backend, git: repo.git, workspaceFor: repo.workspaceFor, commands: ['pass'] }).process([
    { ...queued, metadata: { ...queued.metadata, git_branch: 'bead/bw-s', git_worktree_path: dir } },
  ]);
  const merge = take();
  const end = backend.all.get('bw-s') as Issue;
  return { launch, handoff, verify, merge, landed: end.status === 'closed' && end.metadata?.merged_commit !== undefined, outcomes: JSON.stringify(outcomes) };
}
