import { Issue } from '../../backend/types';
import { QueueBackend } from '../../dispatch/mergeQueue';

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

/** An in-memory bd for the merge queue. */
export function memoryBackend(issues: Issue[], calls: string[] = []): QueueBackend & { all: Map<string, Issue> } {
  const all = new Map(issues.map((i) => [i.id, structuredClone(i)]));
  const get = (id: string) => all.get(id) as Issue;
  return {
    all,
    async show(id) {
      return structuredClone(get(id));
    },
    async addLabel(id, l) {
      calls.push(`+${l} ${id}`);
      get(id).labels = [...(get(id).labels ?? []), l];
    },
    async removeLabel(id, l) {
      calls.push(`-${l} ${id}`);
      get(id).labels = (get(id).labels ?? []).filter((x) => x !== l);
    },
    async setMetadata(id, k, v) {
      calls.push(`meta ${k} ${id}`);
      get(id).metadata = { ...get(id).metadata, [k]: v };
    },
    async close(id, reason) {
      calls.push(`close ${id}`);
      get(id).status = 'closed';
      get(id).notes = reason;
    },
  };
}
