import * as assert from 'assert';
import Mocha from 'mocha';
import { IssueBackend } from '../../backend/types';

/**
 * The backend contract (bw-auda.2): what dispatch and the views are entitled to expect of
 * `IssueBackend`, run against the shared fake (`backend.fake.test.ts`, unit tier) and against real
 * bd through `BdBackend` (`backend.real.test.ts`, integration tier), so a fake that drifts from bd
 * fails here instead of letting a logic suite pass against behaviour bd does not have. Modelled on
 * the QueueGit contract (bw-qhru.5, `queueGit.contract.ts`).
 */
export interface ContractWorld {
  readonly backend: IssueBackend;
  dispose(): Promise<void> | void;
}

export interface ContractScenario {
  title: string;
  run(backend: IssueBackend): Promise<void>;
}

/**
 * `setup` may skip the suite (real bd missing) via the mocha context it is called with. One world
 * is shared across every scenario in the suite -- each scenario creates its own, uniquely titled
 * issues, so sharing is safe and avoids paying for a fresh scratch bd workspace per scenario.
 */
export function backendContract(label: string, setup: (ctx: Mocha.Context) => Promise<ContractWorld> | ContractWorld): void {
  suite(`Backend contract: ${label}`, function () {
    this.timeout(300000); // the real adapter shells out to bd, once per scenario's creates/writes
    let world: ContractWorld | undefined;

    suiteSetup(async function () {
      world = await setup(this);
    });

    suiteTeardown(async () => {
      await world?.dispose();
    });

    for (const scenario of backendScenarios) {
      test(scenario.title, async () => {
        // asserts: does not throw -- each scenario's `run` carries its own assertions
        await scenario.run((world as ContractWorld).backend);
      });
    }
  });
}

/** The scenarios as data, so a test can also run them against a deliberately broken fake (backendDrift.fake.test.ts). */
export const backendScenarios: ContractScenario[] = [
  ...(['0', '1', '12345678', '1e5', 'true'] as const).map(
    (value): ContractScenario => ({
      title: `setMetadata of ${JSON.stringify(value)} confirms and reads back as the string it was given (bw-rdcs.14)`,
      run: async (backend) => {
        const { id } = await backend.create({ title: `meta ${value}`, priority: 2, issueType: 'task' });
        await backend.setMetadata(id, 'probe', value);
        assert.strictEqual((await backend.show(id)).metadata?.probe, value, 'stored as the string it was given');
      },
    }),
  ),
  {
    title: 'setMetadata of a plain string stays a string',
    run: async (backend) => {
      const { id } = await backend.create({ title: 'meta word', priority: 2, issueType: 'task' });
      await backend.setMetadata(id, 'word', 'hello');
      assert.strictEqual((await backend.show(id)).metadata?.word, 'hello');
    },
  },
  {
    title: 'update applies labels, status and metadata (typed-looking values stay strings) in one call, read back through show (bw-vzhd.14)',
    run: async (backend) => {
      const { id } = await backend.create({ title: 'batched update', priority: 2, issueType: 'task', labels: ['dispatch-queued'] });
      await backend.update(id, {
        addLabels: ['dispatch-running'],
        removeLabels: ['dispatch-queued'],
        status: 'in_progress',
        metadata: { git_branch: `bead/${id}`, retry_count: '0', note: 'a value with spaces' },
      });
      const issue = await backend.show(id);
      assert.deepStrictEqual(issue.labels, ['dispatch-running'], 'labels');
      assert.strictEqual(issue.status, 'in_progress', 'status');
      assert.strictEqual(issue.metadata?.git_branch, `bead/${id}`);
      assert.strictEqual(issue.metadata?.retry_count, '0', 'stored as the string it was given');
      assert.strictEqual(issue.metadata?.note, 'a value with spaces');
    },
  },
  {
    title: 'addLabel then removeLabel round-trips through show',
    run: async (backend) => {
      const { id } = await backend.create({ title: 'labelled', priority: 2, issueType: 'task' });
      await backend.addLabel(id, 'dispatch-running');
      assert.ok((await backend.show(id)).labels?.includes('dispatch-running'), 'label added');
      await backend.removeLabel(id, 'dispatch-running');
      assert.ok(!(await backend.show(id)).labels?.includes('dispatch-running'), 'label removed');
    },
  },
  {
    title: 'create with a parent, labels and acceptance criteria reads back every field (bw-yzwf.8)',
    run: async (backend) => {
      const parent = await backend.create({ title: 'create-fields parent', priority: 2, issueType: 'epic' });
      const { id } = await backend.create({
        title: 'create-fields child',
        priority: 1,
        issueType: 'task',
        description: 'create-fields description',
        parent: parent.id,
        labels: ['create-fields-a', 'create-fields-b'],
        acceptanceCriteria: '1. it works',
      });
      const issue = await backend.show(id);
      assert.strictEqual(issue.parent, parent.id, 'parent');
      assert.deepStrictEqual([...(issue.labels ?? [])].sort(), ['create-fields-a', 'create-fields-b'], 'labels');
      assert.strictEqual(issue.acceptanceCriteria, '1. it works', 'acceptance criteria');
      assert.strictEqual(issue.description, 'create-fields description', 'description, still set alongside the new fields');
    },
  },
  {
    title: 'status transitions dispatch uses: open -> in_progress -> open, defer -> undefer, then close -> reopen',
    run: async (backend) => {
      const { id } = await backend.create({ title: 'status', priority: 2, issueType: 'task' });
      assert.strictEqual((await backend.show(id)).status, 'open');
      await backend.setStatus(id, 'in_progress');
      assert.strictEqual((await backend.show(id)).status, 'in_progress', 'launcher claims a bead with setStatus in_progress');
      await backend.setStatus(id, 'open');
      assert.strictEqual((await backend.show(id)).status, 'open', 'a release puts it back to open');
      await backend.defer(id);
      assert.strictEqual((await backend.show(id)).status, 'deferred');
      await backend.undefer(id);
      assert.strictEqual((await backend.show(id)).status, 'open');
      await backend.close(id, 'done');
      assert.strictEqual((await backend.show(id)).status, 'closed');
      await backend.reopen(id);
      assert.strictEqual((await backend.show(id)).status, 'open', 'reopen (bw-yzwf.9) brings a closed bead back to open');
    },
  },
  {
    title: "ready() excludes epic and decision types even when neither has a blocker (bd's --exclude-type=epic,decision)",
    run: async (backend) => {
      const epic = await backend.create({ title: 'ready epic', priority: 2, issueType: 'epic' });
      const decision = await backend.create({ title: 'ready decision', priority: 2, issueType: 'decision' });
      const task = await backend.create({ title: 'ready task', priority: 2, issueType: 'task' });
      const ids = (await backend.ready()).map((i) => i.id);
      assert.ok(!ids.includes(epic.id), 'epic excluded');
      assert.ok(!ids.includes(decision.id), 'decision excluded');
      assert.ok(ids.includes(task.id), 'control: a plain ready task is included');
    },
  },
  {
    title: "ready() omits a child whose open parent is blocked, though the child has no blocker of its own (bw-mmvr)",
    run: async (backend) => {
      const blocker = await backend.create({ title: 'mmvr blocker', priority: 2, issueType: 'task' });
      const parent = await backend.create({ title: 'mmvr parent', priority: 2, issueType: 'task' });
      await backend.addDependency(parent.id, blocker.id, 'blocks');
      const child = await backend.create({ title: 'mmvr child', priority: 2, issueType: 'task' });
      await backend.setParent(child.id, parent.id);

      const beforeIds = (await backend.ready()).map((i) => i.id);
      assert.ok(!beforeIds.includes(child.id), "child of a blocked parent is not deps-ok, as bd ready's is");
      assert.ok(!beforeIds.includes(parent.id), 'control: the parent itself is blocked too');

      await backend.close(blocker.id, 'unblocked for the contract');
      const afterIds = (await backend.ready()).map((i) => i.id);
      assert.ok(afterIds.includes(child.id), "control: once the parent's blocker closes, the child becomes ready");
    },
  },
  {
    title: 'setAssignee then clearing it reads back with no assignee (bw-yzwf.2)',
    run: async (backend) => {
      const { id } = await backend.create({ title: 'assignee', priority: 2, issueType: 'task' });
      await backend.setAssignee(id, 'alice');
      assert.strictEqual((await backend.show(id)).assignee, 'alice');
      await backend.setAssignee(id, undefined);
      assert.strictEqual((await backend.show(id)).assignee, undefined);
    },
  },
  {
    title: 'unsetMetadata removes one key and leaves the others, and a key that was never set is not an error (bw-pspu)',
    run: async (backend) => {
      const { id } = await backend.create({ title: 'unset meta', priority: 2, issueType: 'task' });
      await backend.setMetadata(id, 'keep', 'kept');
      await backend.setMetadata(id, 'drop', 'dropped');
      await backend.unsetMetadata(id, 'drop');
      const issue = await backend.show(id);
      assert.strictEqual(issue.metadata?.drop, undefined, 'unset key is gone');
      assert.strictEqual(issue.metadata?.keep, 'kept', 'the other key is untouched');
      await backend.unsetMetadata(id, 'never_set');
      assert.strictEqual((await backend.show(id)).metadata?.keep, 'kept', 'unsetting a never-set key changes nothing');
    },
  },
  {
    title: 'setPriority reads back through show at both ends of the range, 0 and 4 (bw-pspu)',
    run: async (backend) => {
      const { id } = await backend.create({ title: 'priority', priority: 2, issueType: 'task' });
      await backend.setPriority(id, 0);
      assert.strictEqual((await backend.show(id)).priority, 0, 'priority 0 (most urgent) is stored, not treated as unset');
      await backend.setPriority(id, 4);
      assert.strictEqual((await backend.show(id)).priority, 4);
    },
  },
  {
    title: 'setIssueType reads back through show (bw-pspu)',
    run: async (backend) => {
      const { id } = await backend.create({ title: 'retype', priority: 2, issueType: 'task' });
      await backend.setIssueType(id, 'bug');
      assert.strictEqual((await backend.show(id)).issueType, 'bug');
      await backend.setIssueType(id, 'task');
      assert.strictEqual((await backend.show(id)).issueType, 'task');
    },
  },
  {
    title: "list() is not truncated at bd's documented default of 50 (bw-anju)",
    run: async (backend) => {
      const created: string[] = [];
      for (let i = 0; i < 55; i++) {
        created.push((await backend.create({ title: `bulk ${i}`, priority: 2, issueType: 'task' })).id);
      }
      const ids = new Set((await backend.list()).map((i) => i.id));
      const missing = created.filter((id) => !ids.has(id));
      assert.deepStrictEqual(missing, [], `list() must return all ${created.length} created issues, not bd's documented default limit of 50`);
    },
  },
];
