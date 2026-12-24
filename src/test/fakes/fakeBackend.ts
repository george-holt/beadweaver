import { BackendError, BeadComment, CreateIssueInput, Dependent, Issue, IssueBackend, IssueChanges, TextField } from '../../backend/types';

/**
 * An in-memory `IssueBackend` standing in for bd (bw-auda.2): the shared fake the backend contract
 * (`contracts/backend.contract.ts`) holds to the same scenarios as real bd (`backend.real.test.ts`,
 * via `BdBackend`). Models only what the contract pins -- readiness (open, not an epic, no
 * open `blocks` blocker of its own or its open parent's, transitively), label/metadata/status
 * writes, and dependency cycle/conflict refusal -- not every edge case bd itself has.
 */
export class FakeIssueBackend implements IssueBackend {
  private readonly store = new Map<string, Issue>();
  private readonly commentsById = new Map<string, BeadComment[]>();
  private counter = 0;

  /** Protected (not private) so `backendDrift.fake.test.ts` can subclass and deliberately break one behaviour at a time. */
  protected get(id: string): Issue {
    const issue = this.store.get(id);
    if (!issue) {
      throw new BackendError('command-failed', `no such issue ${id}`);
    }
    return issue;
  }

  /** Seeds an issue with a caller-chosen id, for tests that need a fixed id rather than one `create` assigns. */
  seed(issue: Issue): Issue {
    this.store.set(issue.id, structuredClone(issue));
    return structuredClone(issue);
  }

  /** Live (not cloned) snapshot of every seeded/created issue, in insertion order, for a subclass that keeps its
   * own synchronous view onto this fake's state (e.g. launcher.test.ts's `beads`). */
  protected snapshot(): Issue[] {
    return [...this.store.values()];
  }

  async list(): Promise<Issue[]> {
    return [...this.store.values()].map((i) => structuredClone(i));
  }

  async show(id: string): Promise<Issue> {
    return structuredClone(this.get(id));
  }

  /** Mirrors `bd ready --exclude-type=epic` (bw-mmvr): a bead's effective blockers are its
   * own open `blocks` blockers plus its open parent's, transitively (cycle-guarded). */
  async ready(): Promise<Issue[]> {
    const open = new Map([...this.store.values()].filter((i) => i.status !== 'closed').map((i) => [i.id, i] as const));
    const blocked = (issue: Issue, seen: Set<string>): boolean => {
      if (seen.has(issue.id)) {
        return false;
      }
      seen.add(issue.id);
      if (issue.dependencies.some((d) => d.type === 'blocks' && open.has(d.dependsOnId))) {
        return true;
      }
      const parent = issue.parent !== undefined ? open.get(issue.parent) : undefined;
      return parent !== undefined && blocked(parent, seen);
    };
    return [...open.values()]
      .filter((i) => i.status === 'open' && i.issueType !== 'epic' && !blocked(i, new Set()))
      .map((i) => structuredClone(i));
  }

  async create(input: CreateIssueInput): Promise<Issue> {
    if (input.title.trim() === '') {
      throw new BackendError('command-failed', 'Title is required');
    }
    this.counter += 1;
    const issue: Issue = {
      id: `fx-${String(this.counter).padStart(4, '0')}`,
      title: input.title,
      description: input.description,
      acceptanceCriteria: input.acceptanceCriteria,
      status: 'open',
      priority: input.priority,
      issueType: input.issueType,
      parent: input.parent,
      labels: input.labels ?? [],
      dependencies: [],
    };
    this.store.set(issue.id, issue);
    return structuredClone(issue);
  }

  async addLabel(id: string, label: string): Promise<void> {
    const issue = this.get(id);
    if (!(issue.labels ?? []).includes(label)) {
      issue.labels = [...(issue.labels ?? []), label];
    }
  }

  async removeLabel(id: string, label: string): Promise<void> {
    const issue = this.get(id);
    issue.labels = (issue.labels ?? []).filter((l) => l !== label);
  }

  /** Through this fake's own addLabel/removeLabel, so a subclass's call log or injected failure there still applies. */
  async relabel(id: string, add: string, remove: readonly string[]): Promise<void> {
    await this.addLabel(id, add);
    for (const l of remove.filter((x) => x !== add)) {
      await this.removeLabel(id, l);
    }
  }

  async setMetadata(id: string, key: string, value: string): Promise<void> {
    const issue = this.get(id);
    issue.metadata = { ...issue.metadata, [key]: value };
  }

  /** Through this fake's own writes, metadata then labels then status, so a subclass's call log or injected failure still applies. */
  async update(id: string, changes: IssueChanges): Promise<void> {
    this.get(id);
    for (const [key, value] of Object.entries(changes.metadata ?? {})) {
      await this.setMetadata(id, key, value);
    }
    for (const label of changes.addLabels ?? []) {
      await this.addLabel(id, label);
    }
    for (const label of changes.removeLabels ?? []) {
      await this.removeLabel(id, label);
    }
    for (const key of changes.unsetMetadata ?? []) {
      await this.unsetMetadata(id, key);
    }
    if (changes.status !== undefined) {
      await this.setStatus(id, changes.status);
    }
  }

  /** bd's one-process multi-id update (bw-pbhb): each id in turn through `update`, so a subclass's call log or injected failure part way leaves the earlier ids written, as bd's non-atomic run does. */
  async updateMany(ids: readonly string[], changes: IssueChanges, opts: { ifStatus?: string } = {}): Promise<void> {
    this.updateManyCalls.push([...ids]);
    const stale: string[] = [];
    for (const id of ids) {
      if (opts.ifStatus !== undefined && this.get(id).status !== opts.ifStatus) {
        stale.push(id);
        continue;
      }
      await this.update(id, changes);
    }
    if (stale.length > 0) {
      throw new BackendError('command-failed', `bd update: status is not ${opts.ifStatus} on ${stale.join(', ')}`);
    }
  }

  /** Each `updateMany`'s ids, in call order: what "one write for the whole epic" is asserted against. */
  readonly updateManyCalls: string[][] = [];

  async unsetMetadata(id: string, key: string): Promise<void> {
    const issue = this.get(id);
    if (issue.metadata) {
      const rest = { ...issue.metadata };
      delete rest[key];
      issue.metadata = rest;
    }
  }

  async setStatus(id: string, status: string): Promise<void> {
    this.get(id).status = status;
  }

  async defer(id: string, _until?: string): Promise<void> {
    this.get(id).status = 'deferred';
  }

  async undefer(id: string): Promise<void> {
    this.get(id).status = 'open';
  }

  async reopen(id: string): Promise<void> {
    this.get(id).status = 'open';
  }

  async setPriority(id: string, priority: number): Promise<void> {
    this.get(id).priority = priority;
  }

  async setIssueType(id: string, issueType: string): Promise<void> {
    this.get(id).issueType = issueType;
  }

  async setAssignee(id: string, assignee: string | undefined): Promise<void> {
    this.get(id).assignee = assignee;
  }

  async setParent(id: string, parent: string | undefined): Promise<void> {
    this.get(id).parent = parent;
  }

  private wouldCycle(id: string, dependsOnId: string): boolean {
    const stack = [dependsOnId];
    const seen = new Set<string>();
    while (stack.length > 0) {
      const cur = stack.pop() as string;
      if (cur === id) {
        return true;
      }
      if (seen.has(cur)) {
        continue;
      }
      seen.add(cur);
      for (const d of this.store.get(cur)?.dependencies ?? []) {
        if (d.type === 'blocks') {
          stack.push(d.dependsOnId);
        }
      }
    }
    return false;
  }

  async addDependency(id: string, dependsOnId: string, type: string): Promise<void> {
    const issue = this.get(id);
    this.get(dependsOnId);
    const existing = issue.dependencies.find((d) => d.dependsOnId === dependsOnId);
    if (existing && existing.type !== type) {
      throw new BackendError('command-failed', 'a dependency between these issues already exists with a different type');
    }
    if (type === 'blocks' && this.wouldCycle(id, dependsOnId)) {
      throw new BackendError('command-failed', 'adding dependency would create a cycle');
    }
    if (!existing) {
      issue.dependencies = [...issue.dependencies, { dependsOnId, type }];
    }
  }

  async removeDependency(id: string, dependsOnId: string): Promise<void> {
    const issue = this.get(id);
    issue.dependencies = issue.dependencies.filter((d) => d.dependsOnId !== dependsOnId);
  }

  async appendNotes(id: string, text: string): Promise<void> {
    const issue = this.get(id);
    issue.notes = `${issue.notes ?? ''}${text}`;
  }

  async updateText(id: string, field: TextField, value: string): Promise<void> {
    const issue = this.get(id);
    if (field === 'title' && value.trim() === '') {
      throw new BackendError('command-failed', 'Title is required');
    }
    issue[field] = value;
  }

  async close(id: string, reason: string): Promise<void> {
    const issue = this.get(id);
    issue.status = 'closed';
    issue.notes = reason;
  }

  async addComment(id: string, text: string): Promise<void> {
    this.get(id);
    const list = this.commentsById.get(id) ?? [];
    list.push({ text });
    this.commentsById.set(id, list);
  }

  async comments(id: string): Promise<BeadComment[]> {
    this.get(id);
    return [...(this.commentsById.get(id) ?? [])];
  }

  async storeCommentsByBead(): Promise<ReadonlyMap<string, BeadComment[]>> {
    return new Map([...this.commentsById].map(([id, comments]) => [id, [...comments]]));
  }

  async dependents(id: string): Promise<Dependent[]> {
    const out: Dependent[] = [];
    for (const issue of this.store.values()) {
      if (issue.parent === id) {
        out.push({ id: issue.id, type: 'parent-child' });
      }
      for (const d of issue.dependencies) {
        if (d.dependsOnId === id) {
          out.push({ id: issue.id, type: d.type });
        }
      }
    }
    return out;
  }

  async delete(id: string): Promise<void> {
    this.get(id);
    const deps = await this.dependents(id);
    if (deps.length > 0) {
      throw new BackendError('command-failed', `${id} has dependents; remove them first`);
    }
    this.store.delete(id);
  }
}
