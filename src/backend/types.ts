export interface Dependency {
  dependsOnId: string;
  type: string;
}

export interface Issue {
  id: string;
  title: string;
  description?: string;
  acceptanceCriteria?: string;
  notes?: string;
  status: string;
  priority: number;
  issueType: string;
  assignee?: string;
  parent?: string;
  createdAt?: string;
  updatedAt?: string;
  /** bd metadata key/values (e.g. claude_session_id, stamped when a Claude session claims the bead). */
  metadata?: Record<string, unknown>;
  labels?: string[];
  dependencies: Dependency[];
}

/** What views depend on; the bd CLI adapter is its first implementation. */
export interface IssueBackend {
  list(): Promise<Issue[]>;
  show(id: string): Promise<Issue>;
  ready(): Promise<Issue[]>;
}

export type BackendErrorKind = 'bd-missing' | 'no-workspace' | 'command-failed' | 'bad-output';

export class BackendError extends Error {
  constructor(
    readonly kind: BackendErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'BackendError';
  }
}
