export interface Dependency {
  dependsOnId: string;
  type: string;
}

/** An issue that depends on another (`bd dep list --direction=up`): the inverse of `Dependency`. */
export interface Dependent {
  id: string;
  type: string;
}

export interface CreateIssueInput {
  title: string;
  issueType: string;
  priority: number;
  description?: string;
  /** An existing issue's id (bw-yzwf.8); pre-filled and skipped by New Child Bead… on an epic. */
  parent?: string;
  labels?: string[];
  acceptanceCriteria?: string;
}

export interface Issue {
  id: string;
  title: string;
  description?: string;
  acceptanceCriteria?: string;
  design?: string;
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

/** A free-text issue field that can be set whole, as opposed to `appendNotes`'s append-only notes. */
export type TextField = 'title' | 'description' | 'acceptanceCriteria' | 'design' | 'notes';

/** One bead comment (`bd comments <id> --json`). Only `text` is guaranteed. */
export interface BeadComment {
  id?: string;
  author?: string;
  text: string;
  createdAt?: string;
}

/**
 * What views depend on; the bd CLI adapter is its first implementation.
 *
 * Gas Town/Gas City shape-compatibility (standing constraint, not a one-time fact): this interface
 * is designed to accommodate a future Gas Town daemon and Gas City (WSL2) backend even though
 * neither is built yet. Every change here must keep both backends' eventual needs in mind, not
 * just the bd CLI adapter's -- see
 * docs/decisions.md#gas-town-and-gas-city-shape-the-backend-interface-now-2026-10-01-bw-c5g for the
 * full reasoning.
 */
export interface IssueBackend {
  list(): Promise<Issue[]>;
  show(id: string): Promise<Issue>;
  ready(): Promise<Issue[]>;
  /**
   * Creates an issue and resolves with it read back; title and description carry any text
   * (bw-1vx.6). `parent`, `labels` and `acceptanceCriteria` are optional and, when given, land on
   * the created issue too (bw-yzwf.8).
   */
  create(input: CreateIssueInput): Promise<Issue>;
  /**
   * Writes. Each resolves only once bd's own response confirms the change (read-back); a response
   * that disagrees rejects with `bad-output`, and an unknown id with `command-failed`.
   */
  addLabel(id: string, label: string): Promise<void>;
  removeLabel(id: string, label: string): Promise<void>;
  setMetadata(id: string, key: string, value: string): Promise<void>;
  /** Removes a metadata key; resolves only once bd's echo no longer carries it. */
  unsetMetadata(id: string, key: string): Promise<void>;
  setStatus(id: string, status: string): Promise<void>;
  /** `bd defer`: status `deferred`, with `until` (an ISO date or `+Nd`; no spaces) a snooze that bd wakes on its own, without it the indefinite icebox. */
  defer(id: string, until?: string): Promise<void>;
  /** `bd undefer`: brings a deferred bead back to open; resolves only once bd's echo carries `status: open`. */
  undefer(id: string): Promise<void>;
  /** Sets the bead's bd priority (0 most urgent to 4); resolves only once bd's echo carries it. */
  setPriority(id: string, priority: number): Promise<void>;
  /** Sets the bead's type (`bd update --type`); resolves only once bd's echo carries it. */
  setIssueType(id: string, issueType: string): Promise<void>;
  /**
   * Sets (or, `undefined`, clears) the bead's assignee (`bd update --assignee`); resolves only
   * once bd's echo confirms it. The value travels on bd's command line (bd has no stdin/file route
   * for `--assignee`), so, unlike the free-text fields, it is restricted to characters safe there
   * (no spaces or shell metacharacters) rather than accepted verbatim.
   */
  setAssignee(id: string, assignee: string | undefined): Promise<void>;
  /**
   * Sets (or, `undefined`, clears) the bead's parent (`bd update --parent`). That write's own echo
   * never carries the new `parent` (bd 1.3.1), so this resolves only once a fresh `show` confirms it.
   */
  setParent(id: string, parent: string | undefined): Promise<void>;
  /**
   * Adds a dependency edge (`bd dep add`, default type `blocks`): `id` depends on `dependsOnId`. A
   * second edge between the same ordered pair with a different type is refused (bd's own message,
   * verbatim); a cycle is refused the same way. Resolves only once a fresh `show` confirms the edge.
   */
  addDependency(id: string, dependsOnId: string, type: string): Promise<void>;
  /** Removes a dependency edge (`bd dep remove`); resolves only once a fresh `show` no longer carries it. */
  removeDependency(id: string, dependsOnId: string): Promise<void>;
  /** Appends free text to the bead's notes; the text travels on stdin, so any characters are safe. */
  appendNotes(id: string, text: string): Promise<void>;
  /**
   * Sets one free-text field to exactly `value` (unlike `appendNotes`, a replace, not an append).
   * The value never appears on bd's command line, whatever characters it contains; resolves only
   * once a read-back of the issue confirms the field holds it. A blank `title` is refused before
   * bd runs (bd refuses it too, but the check happens on the client first).
   */
  updateText(id: string, field: TextField, value: string): Promise<void>;
  close(id: string, reason: string): Promise<void>;
  /** Appends one comment (append-only, unlike metadata); the text travels on stdin and resolves once bd's echo carries it. */
  addComment(id: string, text: string): Promise<void>;
  /** The bead's comments, oldest first as bd lists them. */
  comments(id: string): Promise<BeadComment[]>;
  /** Issues that depend on this one — children (`parent-child`) and other dependents — via `bd dep list --direction=up`. Used by Delete Bead's confirmation (bw-yzwf.7). */
  dependents(id: string): Promise<Dependent[]>;
  /** Deletes the issue; never `--cascade`, so a dependent not also being deleted rejects with bd's own message and leaves the issue in place. Resolves only once `show` no longer finds it. */
  delete(id: string): Promise<void>;
}

export type InteractionKind = 'approval' | 'question';

export interface InteractionOption {
  label: string;
}

/**
 * Gas City's pending/respond shape (`GET .../session/{id}/pending`, `POST .../respond`;
 * docs/decisions.md#on-gas-city-follow-gas-citys-model-pull-work-read-native-state-one-interaction-shape-2026-10-14-bw-nqdy).
 * Lite's permission broker (`toInteraction`, `src/dispatch/permissionBroker.ts`) maps every pending ask to this
 * shape, so Needs You and a plain answer handle one shape for both backends; the detailed multi-question form
 * still works from the ask's own tool input.
 */
export interface Interaction {
  requestId: string;
  session: { beadId: string; sessionId: string };
  kind: InteractionKind;
  prompt: string;
  options: InteractionOption[];
}

/** What answers an interaction: the chosen option's label. Gas City's `respond` body names the field `action`. */
export interface InteractionResponse {
  action: string;
}

export type BackendErrorKind =
  | 'bd-missing'
  | 'no-workspace'
  | 'command-failed'
  | 'bad-output'
  // Storage-mode failures, mapped from bd's stderr (bw-srza)
  | 'access-denied'
  | 'tls'
  | 'unreachable'
  | 'database-not-found'
  | 'identity-mismatch'
  // Store preflight (bw-chny): the store bd will use differs from the repo's declared one, or cannot be opened
  | 'store-mismatch'
  | 'engine-too-old'
  | 'migration-pending'
  // Gas City bridge (bw-hs8.3): wsl.exe or the city's own supervisor failed, distinct from `unreachable`
  // (which is specific to a Dolt server's own stderr) so the UI can say "WSL is off" rather than
  // "the Dolt server is down" (docs/design/gas-city-bridge.md section 5 item 4).
  | 'city-unreachable';

export class BackendError extends Error {
  constructor(
    readonly kind: BackendErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'BackendError';
  }
}
