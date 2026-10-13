import { Issue } from '../../backend/types';
import { QueueBackend } from '../../dispatch/mergeQueue';
import { FakeIssueBackend } from './fakeBackend';

/** A bead ready for the merge queue: handoff done, one met criterion, `dispatch-merging`, its branch and worktree recorded. */
export function queuedBead(id: string, worktreePath: string, over: Partial<Issue> = {}): Issue {
  return {
    id,
    title: `Title of ${id}`,
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: '1. it works',
    labels: ['dispatch-merging'],
    dependencies: [],
    metadata: {
      outcome: 'done',
      summary: `Summary of ${id}`,
      ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'ran it' }]),
      git_branch: `bead/${id}`,
      git_worktree_path: worktreePath,
    },
    ...over,
  };
}

/**
 * `FakeIssueBackend` (bw-auda.2) seeded with `issues`, plus the `calls` log the merge queue tests assert against and
 * a live `all` view onto this fake's own state (bw-auda.6): `mergeQueue.test.ts` reads `backend.all.get(id)` and
 * `[...backend.all.values()]` directly (the latter is the snapshot it feeds to `process()`), so `all` must reflect
 * every write through this backend, not the array `issues` was built from (`seed()` clones onto this fake's own
 * state, decoupled from that array).
 */
export class MemoryBackend extends FakeIssueBackend {
  constructor(issues: Issue[], private readonly calls: string[] = []) {
    super();
    for (const i of issues) {
      this.seed(i);
    }
  }

  get all(): ReadonlyMap<string, Issue> {
    return new Map(this.snapshot().map((i): [string, Issue] => [i.id, i]));
  }

  async addLabel(id: string, label: string): Promise<void> {
    this.calls.push(`+${label} ${id}`);
    await super.addLabel(id, label);
  }
  async removeLabel(id: string, label: string): Promise<void> {
    this.calls.push(`-${label} ${id}`);
    await super.removeLabel(id, label);
  }
  async setMetadata(id: string, key: string, value: string): Promise<void> {
    this.calls.push(`meta ${key} ${id}`);
    await super.setMetadata(id, key, value);
  }
  async close(id: string, reason: string): Promise<void> {
    this.calls.push(`close ${id}`);
    await super.close(id, reason);
  }
}

/** An in-memory bd for the merge queue. */
export function memoryBackend(issues: Issue[], calls: string[] = []): QueueBackend & { all: ReadonlyMap<string, Issue> } {
  return new MemoryBackend(issues, calls);
}
