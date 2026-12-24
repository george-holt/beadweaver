export interface Dependency {
  dependsOnId: string;
  type: string;
}

/** An issue that depends on another (`bd dep list --direction=up`): the inverse of `Dependency`. */
export interface Dependent {
  id: string;
  type: string;
}

/** What `IssueBackend.update` changes in its one write; a field left out is left alone. */
export interface IssueChanges {
  addLabels?: readonly string[];
  removeLabels?: readonly string[];
  status?: string;
  metadata?: Readonly<Record<string, string>>;
  /** Keys dropped in the same write (`--unset-metadata`), so a transition never needs a second write to clear a stale key. */
  unsetMetadata?: readonly string[];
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
  /** Planning's time estimate in minutes (bd's `estimated_minutes`, set by `bd create --estimate`); unset when the bead has none, never 0 (bw-jauv). */
  estimatedMinutes?: number;
  /** When `status` became `closed` (`bd reopen` clears it); unset on an open bead. */
  closedAt?: string;
  /** How many comments bd holds for the bead (`comment_count` in `list`, `show` and the export): the cheap signal that new ones are worth reading (bw-szyr.3). Unset when the reader does not carry it. */
  commentCount?: number;
  /** bd metadata key/values (e.g. claude_session_id, stamped when a Claude session claims the bead). */
  metadata?: Record<string, unknown>;
  labels?: string[];
  dependencies: Dependency[];
}

/** bd's `estimated_minutes` as `Issue.estimatedMinutes`: a positive finite number, else undefined (absent, null and 0 all mean "no estimate"). */
export function estimateOf(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : undefined;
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
  /**
   * Adds `add` and removes each of `remove` in ONE write (`bd update --add-label --remove-label`), so no
   * read between them can see both the old and the new `dispatch-*` label (bw-yyag). Every `dispatch-*`
   * transition goes through this, not an `addLabel`/`removeLabel` pair.
   */
  relabel(id: string, add: string, remove: readonly string[]): Promise<void>;
  setMetadata(id: string, key: string, value: string): Promise<void>;
  /**
   * Every change in ONE write (`bd update` with each flag), resolving only once bd's echo confirms each part
   * (bw-vzhd.14): a bd write costs ~0.5-1 s, so a caller making several changes at once -- a launch's claim, say --
   * makes them here rather than one write apiece. Being one write, no read can see some of the changes without the
   * rest; a backend that cannot make them atomically applies metadata first, then labels, then status (so a dispatch label
   * never shows without the metadata stamped with it, bw-aakp).
   */
  update(id: string, changes: IssueChanges): Promise<void>;
  /**
   * The same `changes` on every one of `ids` in ONE `bd update` process (bw-pbhb), so enqueuing a whole epic costs one
   * write, not one per bead. `ifStatus` makes bd skip (and exit nonzero for) a bead no longer in that status, writing
   * nothing to it. bd applies the ids one at a time, not atomically across them: a failure (or a process that dies
   * part way) can leave some ids written, which is why a caller makes each id's change self-contained and repairs a
   * partly applied set (`enqueueRepairs`). Resolves only once every id's echo confirms the change. Optional: a backend
   * without it is written id by id through `update`.
   */
  updateMany?(ids: readonly string[], changes: IssueChanges, opts?: { ifStatus?: string }): Promise<void>;
  /** Removes a metadata key; resolves only once bd's echo no longer carries it. */
  unsetMetadata(id: string, key: string): Promise<void>;
  setStatus(id: string, status: string): Promise<void>;
  /** `bd defer`: status `deferred`, with `until` (an ISO date or `+Nd`; no spaces) a snooze that bd wakes on its own, without it the indefinite icebox. */
  defer(id: string, until?: string): Promise<void>;
  /** `bd undefer`: brings a deferred bead back to open; resolves only once bd's echo carries `status: open`. */
  undefer(id: string): Promise<void>;
  /** `bd reopen`: brings a closed bead back to open (distinct from `setStatus`: clears `closed_at` and emits a Reopened event); resolves only once bd's echo carries `status: open`. */
  reopen(id: string): Promise<void>;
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
  /**
   * Every bead's store comments from one read, keyed by bead id; a bead with none is absent. For a reader that wants many
   * beads at once: `comments` per bead starts one bd process each, and a thousand of those froze the extension host
   * (bw-pytc). Unlike `comments`, it leaves out the local event log (backend/localEvents.ts), so only the shared kinds
   * (`verify`, `conflict`, `conflict-resolved`, terminal state) are complete here.
   */
  storeCommentsByBead(): Promise<ReadonlyMap<string, BeadComment[]>>;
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

/** One session a backend is currently running for a bead (bw-smgt.4). */
export interface SessionInfo {
  beadId: string;
  /** Whether `attach`/`message` have anything to reach: false for a headless/background session with no terminal. */
  attachable: boolean;
}

export type AttachResult = { attached: true } | { attached: false; reason: 'no-session' | 'not-attachable'; message: string };
export type StopResult = { stopped: true } | { stopped: false; reason: 'no-session'; message: string };
export type MessageResult = { sent: true } | { sent: false; reason: 'no-session' | 'not-interactive'; message: string };

/**
 * Session control (bw-smgt.4): the verbs a view needs on a bead's live session, in a shape every
 * backend can offer regardless of how it runs sessions. Lite runs its own terminals and background
 * processes (`SessionRegistry`, dispatch/sessions.ts, the only implementation today); a Gas City
 * backend would offer the same four verbs over its own session endpoints later (`stop`, `messages`
 * -- docs/design/gas-city-bridge.md section 2). Kept apart from `IssueBackend`: a session belongs to
 * whichever backend is running it, not to the bead store, and Gas City's bridge already keeps those
 * two concerns on different sides (the bridge writes `U`'s bead fields; the city runs the session).
 */
export interface SessionControl {
  /** Every bead with a session live right now. */
  list(): Promise<SessionInfo[]>;
  /** Bring the bead's session to the front for the human to use directly. Refuses a bead with no live session (`no-session`) or a live session with no terminal to bring forward (`not-attachable`). */
  attach(beadId: string): Promise<AttachResult>;
  /** Soft-cancel: end the bead's session without touching the bead's own fields (gas-city-bridge.md: "stop leaves the session... untouched"). Refuses a bead with no live session. */
  stop(beadId: string): Promise<StopResult>;
  /** Send text into the bead's live session, the same channel a human typing into it would use. Refuses a bead with no live session (`no-session`) or a live session with no terminal to type into (`not-interactive`). */
  message(beadId: string, text: string): Promise<MessageResult>;
}

export type BackendErrorKind =
  | 'bd-missing'
  | 'no-workspace'
  | 'command-failed'
  // A bd call gave no result within its deadline and was killed with its process tree (bw-myye)
  | 'timeout'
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
