import { runBuffer } from './gitAsync';
import { BD_TIMEOUT_CODE, coalesceRead, spawnBdProcess } from './bdProcess';
import { isTracing, traceAsync } from '../metrics/trace';
import { randomInt } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isJournalKey, reader, writer } from './journal';
import { appendLocalEvent, isLocalEvent, readLocalEvents } from './localEvents';
import { findMainRefAsync } from './mainBranch';
import { recordBdLatency } from '../metrics/bdLatency';
import { watchCommand } from '../metrics/commandStalls';
import { classifyBdFailure } from './storageProfile';
import { BackendError, BeadComment, CreateIssueInput, Dependent, Issue, IssueBackend, IssueChanges, TextField, estimateOf } from './types';

/** Same alphabet as `.claude/kit/hooks/lib/bead-id.js` (bw-7z1): a-z minus the confusables o, l, i. */
const BW_ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz';

function randomBwId(): string {
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += BW_ID_ALPHABET[randomInt(BW_ID_ALPHABET.length)];
  }
  return `bw-${suffix}`;
}

/**
 * Main's committed `.claude/kit/config.json` for the repo at `root` (the checked-out branch is the human's business,
 * bw-axzc.1): its text, `null` when main exists and carries none, `undefined` when that cannot be told (not a git
 * repo, no main branch, git not runnable), in which case the working-tree file is read instead.
 */
export type MainKitConfigReader = (root: string) => Promise<string | null | undefined>;

/** Unlike `gitText`, keeps the file's own bytes (no trim): the config is parsed as JSON, and a test compares it as written. */
export const readMainKitConfig: MainKitConfigReader = async (root) => {
  try {
    const branch = await findMainRefAsync(root); // the repo's main branch (mainBranch.ts), not a master-then-main guess
    if (branch !== undefined) {
      const shown = await runBuffer('git', ['-C', root, 'show', `refs/heads/${branch}:.claude/kit/config.json`]);
      if (shown !== undefined) {
        return shown.toString('utf8');
      }
      const hasBranch = await runBuffer('git', ['-C', root, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
      if (hasBranch !== undefined) {
        return null;
      }
    }
  } catch {
    // git is not runnable here: fall back to the working tree
  }
  return undefined;
};

/** The kit config text that governs `root`: main's, else the working-tree file; null when there is none. */
async function readKitConfigText(root: string, readMain: MainKitConfigReader): Promise<string | null> {
  const main = await readMain(root);
  if (main !== undefined) {
    return main;
  }
  try {
    return fs.readFileSync(path.join(root, '.claude', 'kit', 'config.json'), 'utf8');
  } catch {
    return null;
  }
}

/** Mirrors the kit's `readKitConfig`: unreadable or non-JSON means "not configured", never a thrown error. */
async function readIdFormat(root: string, readMain: MainKitConfigReader): Promise<string | null> {
  try {
    const raw = await readKitConfigText(root, readMain);
    if (raw === null) {
      return null;
    }
    const parsed = JSON.parse(raw) as { idFormat?: unknown };
    return typeof parsed.idFormat === 'string' ? parsed.idFormat : null;
  } catch {
    return null;
  }
}

/** cmd.exe's exit code for an unknown command. */
const WINDOWS_COMMAND_NOT_FOUND = 9009;

/** `stdin`, when given, is written to bd's standard input (free text goes here, never on the command line). */
export type BdRunner = (args: string[], cwd: string, stdin?: string, env?: Record<string, string>) => Promise<{ stdout: string }>;

/** Per-workspace spawn environment, resolved on each call (the password comes from async SecretStorage). Never process-global. */
export type EnvProvider = () => Promise<Record<string, string>>;

/**
 * The Windows runner goes through a shell (bd is an npm .cmd shim), so everything placed on the
 * command line must be inert: no spaces, quotes, `&`, `%`, and no leading `-` (would read as a flag).
 */
const INERT_ID = /^[A-Za-z0-9._-]+$/;
const INERT_WORD = /^[A-Za-z0-9_][A-Za-z0-9._:/@+-]*$/;
const INERT_VALUE = /^[A-Za-z0-9._:/@+-]+$/;
const INERT_FILE_ARG = /^@[A-Za-z0-9._:/\\@+-]+$/;

/** `bd edit <id> --<flag>` for each text field (bw-yzwf.1): see `updateText`'s own comment for why. */
const TEXT_FIELD_FLAGS: Record<TextField, string> = {
  title: '--title',
  description: '--description',
  acceptanceCriteria: '--acceptance',
  design: '--design',
  notes: '--notes',
};

/**
 * `bd edit` opens `$EDITOR` on a temp file holding the field's current value, waits for it to
 * exit, and saves the file back; it never checks that the "editor" is actually interactive. This
 * is the fixed, parameter-free body of that stand-in editor (`updateText` writes it fresh to its
 * own temp file on every call): it ignores the temp file bd handed it (`process.argv[2]`) and
 * overwrites it with the content at `BW_EDIT_SOURCE`, so the field ends up holding exactly that
 * content, never typed onto bd's command line.
 */
const EDIT_HELPER_SOURCE = "require('fs').copyFileSync(process.env.BW_EDIT_SOURCE, process.argv[2]);\n";

function inert(re: RegExp, what: string, value: string): string {
  if (!re.test(value)) {
    throw new BackendError('command-failed', `Not a valid ${what}: ${value}`);
  }
  return value;
}

/**
 * `bd update --set-metadata k=v` stores a value that parses as JSON (a number, a boolean) as that type, so the echo
 * of '0' is the number 0. A string must still match exactly; a number or boolean is confirmed by its string form
 * (or, for a number, by value: bd normalises '1e5' and '007').
 */
export function storedAs(stored: unknown, value: string): boolean {
  if (typeof stored === 'string') {
    return stored === value;
  }
  if (typeof stored === 'boolean') {
    return String(stored) === value;
  }
  return typeof stored === 'number' && (String(stored) === value || (value.trim() !== '' && Number(value) === stored));
}

/** Whether bd's `--set-metadata` would store this string as a number or boolean rather than a string. */
function looksTyped(value: string): boolean {
  return value === 'true' || value === 'false' || (value.trim() !== '' && Number.isFinite(Number(value)));
}

/** `changes` split into what goes to the store and the journal records (`null` = unset) the placement table sends to the journal. */
function splitJournal(changes: IssueChanges): { rest: IssueChanges; journaled: Array<readonly [string, string | null]> } {
  const journaled: Array<readonly [string, string | null]> = [];
  const metadata: Record<string, string> = {};
  for (const [key, value] of Object.entries(changes.metadata ?? {})) {
    if (isJournalKey(key)) {
      inert(INERT_ID, 'metadata key', key);
      journaled.push([key, value]);
    } else {
      metadata[key] = value;
    }
  }
  const unsetMetadata: string[] = [];
  for (const key of changes.unsetMetadata ?? []) {
    if (!isJournalKey(key)) {
      unsetMetadata.push(key);
    } else if (!(changes.metadata && key in changes.metadata)) {
      inert(INERT_ID, 'metadata key', key);
      journaled.push([key, null]);
    }
  }
  if (journaled.length === 0) {
    return { rest: changes, journaled };
  }
  return { rest: { ...changes, metadata, unsetMetadata }, journaled };
}

/** Whether `changes` still asks the store for anything (a label, a status, a metadata key to set or unset). */
function hasStoreChanges(changes: IssueChanges): boolean {
  return (
    (changes.addLabels?.length ?? 0) > 0 ||
    (changes.removeLabels?.length ?? 0) > 0 ||
    changes.status !== undefined ||
    Object.keys(changes.metadata ?? {}).length > 0 ||
    (changes.unsetMetadata?.length ?? 0) > 0
  );
}

export class BdBackend implements IssueBackend {
  constructor(
    private readonly root: string,
    private readonly run: BdRunner,
    private readonly env?: EnvProvider,
    private readonly readMainKit: MainKitConfigReader = readMainKitConfig,
  ) {}

  /** Every bead, closed included: callers that want only open ones already filter (dispatch.ts's `done` counts need the closed ones). */
  list(): Promise<Issue[]> {
    return this.query(['list', '--all', '--json']);
  }

  async show(id: string): Promise<Issue> {
    inert(INERT_ID, 'bead id', id);
    const [issue] = await this.query(['show', id, '--json']);
    if (!issue) {
      throw new BackendError('command-failed', `bd returned no bead for ${id}`);
    }
    return issue;
  }

  ready(): Promise<Issue[]> {
    return this.query(['ready', '--json', '--exclude-type=epic', '--limit', '0']);
  }

  /**
   * `bd create` has no stdin/file route for its title (unlike description), and on Windows the
   * shell runner does not safely quote command-line args (confirmed: `&`/`"` in a title corrupts
   * or splits the command). So title, description, acceptance criteria, parent and labels all go
   * in a `--graph` plan file instead, inert on the command line; `bd create --graph` creates from
   * that file untouched by shell quoting.
   */
  async create(input: CreateIssueInput): Promise<Issue> {
    const title = input.title.trim();
    if (title === '') {
      throw new BackendError('command-failed', 'Title is required');
    }
    if (!Number.isInteger(input.priority) || input.priority < 0 || input.priority > 4) {
      throw new BackendError('command-failed', `Not a valid priority: ${input.priority}`);
    }
    if (!(await this.hasWorkspace())) {
      throw new BackendError('no-workspace', `No .beads directory in ${this.root}`);
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-create-'));
    try {
      const file = path.join(dir, 'graph.json');
      const node: Record<string, unknown> = { key: 'n1', title, type: input.issueType, priority: input.priority };
      const description = input.description?.trim();
      if (description) {
        node.description = description;
      }
      const acceptanceCriteria = input.acceptanceCriteria?.trim();
      if (acceptanceCriteria) {
        node.acceptance_criteria = acceptanceCriteria;
      }
      // `parent_id` (an existing issue id, not a plan-local key like `parent_key`/its `parent` alias) per the
      // graph plan schema embedded in `bd create --help`'s long form.
      if (input.parent) {
        node.parent_id = input.parent;
      }
      if (input.labels && input.labels.length > 0) {
        node.labels = input.labels;
      }
      fs.writeFileSync(file, JSON.stringify({ nodes: [node] }));
      let stdout: string;
      try {
        ({ stdout } = await this.run(['create', '--graph', file, '--json'], this.root, undefined, await this.env?.()));
      } catch (err) {
        throw this.errorFromResult(err, ['create'], 'create');
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(stdout);
      } catch {
        throw new BackendError('bad-output', 'bd create did not emit JSON');
      }
      const result = parsed as { ids?: Record<string, string>; error?: string };
      const id = result.ids?.n1;
      if (!id) {
        throw new BackendError('bad-output', `bd create did not confirm the new issue${result.error ? `: ${result.error}` : ''}`);
      }
      return this.show((await this.renameToConformantId(id)) ?? id);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  /**
   * `bd create --graph` mints its id through bd's own default scheme, not the kit's `bw-` + 4
   * lowercase-letters-minus-o/l/i convention (bw-7z1) that `bd-create-guard.js` enforces for every
   * agent-run `bd create`. The extension's own create call never goes through that guard (bw-dvjz),
   * so a bead created from the UI would otherwise be the one id-minting path left uncovered. Where
   * the workspace opts into that convention (`.claude/kit/config.json`'s `idFormat: "bw"`, read the
   * same way the kit's own guard does), rename the freshly created issue onto a conformant id;
   * elsewhere (no kit, or a different idFormat) this is a no-op and bd's id is kept unchanged.
   * Best-effort: a collision retries with a new candidate, and any other rename failure (or no kit
   * config at all) just keeps the original id rather than failing the create that already succeeded.
   *
   * `bd rename` ignores `--json` (confirmed against real bd: it always prints a plain `Renamed
   * <old> -> <new>` line on stdout, never JSON, `--json` or not), so a zero exit is the only
   * success signal available here, the same contract `runWrite` already gives every other write
   * whose own echo this class does not read; `create`'s own follow-up `show(candidate)` is this
   * rename's fresh-read confirmation.
   */
  private async renameToConformantId(mintedId: string): Promise<string | null> {
    if ((await readIdFormat(this.root, this.readMainKit)) !== 'bw') {
      return null;
    }
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = randomBwId();
      try {
        await this.runWrite(['rename', mintedId, candidate]);
        return candidate;
      } catch {
        // Collision or other rename failure: try another candidate.
      }
    }
    return null;
  }

  async addLabel(id: string, label: string): Promise<void> {
    const result = await this.write(['label', 'add', inert(INERT_ID, 'bead id', id), inert(INERT_WORD, 'label', label), '--json']);
    this.expect(result, 'label add', (r) => r.status === 'added' && r.label === label);
  }

  async removeLabel(id: string, label: string): Promise<void> {
    const result = await this.write(['label', 'remove', inert(INERT_ID, 'bead id', id), inert(INERT_WORD, 'label', label), '--json']);
    this.expect(result, 'label remove', (r) => r.status === 'removed' && r.label === label);
  }

  async relabel(id: string, add: string, remove: readonly string[]): Promise<void> {
    const args = ['update', inert(INERT_ID, 'bead id', id), '--add-label', inert(INERT_WORD, 'label', add)];
    const gone = remove.filter((l) => l !== add);
    for (const l of gone) {
      args.push('--remove-label', inert(INERT_WORD, 'label', l));
    }
    const result = await this.write([...args, '--json']);
    this.expect(result, 'update --add-label/--remove-label', (r) => {
      const labels = Array.isArray(r.labels) ? r.labels : [];
      return labels.includes(add) && gone.every((l) => !labels.includes(l));
    });
  }

  /**
   * An inert value goes on the command line; anything else (a JSON record) goes in a temp file read
   * with `--metadata @file`, which merges into the issue's metadata and stores a string as a string.
   */
  async setMetadata(id: string, key: string, value: string): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    inert(INERT_ID, 'metadata key', key);
    if (isJournalKey(key)) {
      this.journal(id, [[key, value]]);
      return;
    }
    const confirms = (r: Record<string, unknown>) => storedAs((r.metadata as Record<string, unknown> | undefined)?.[key], value);
    // A value bd would parse as a number or boolean goes through the JSON file, where a string stays a string (bw-rdcs.14).
    if (INERT_VALUE.test(value) && !looksTyped(value)) {
      this.expect(await this.write(['update', id, '--set-metadata', `${key}=${value}`, '--json']), 'update --set-metadata', confirms);
      return;
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-meta-'));
    try {
      const file = path.join(dir, 'metadata.json');
      inert(INERT_FILE_ARG, 'metadata file path', `@${file}`);
      fs.writeFileSync(file, JSON.stringify({ [key]: value }));
      this.expect(await this.write(['update', id, '--metadata', `@${file}`, '--json']), 'update --metadata', confirms);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  /**
   * Records measurements in the journal (bw-puau): a file append, never a bd write. Throws on a filesystem error, like a
   * failed bd write, so the caller's read-back or error path sees it.
   */
  private journal(id: string, records: ReadonlyArray<readonly [string, string | null]>): void {
    const dir = writer.beadsDirOf(this.root);
    for (const [key, value] of records) {
      writer.recordMeasurement(dir, id, key, value);
    }
  }

  /**
   * One `bd update`: each label and the status on the command line, the metadata (merged, strings kept strings) from a
   * JSON file. A key the placement table sends to the journal (a measurement, bw-puau) is not part of that write: it
   * is journaled, and when nothing else is left to write there is no bd call at all.
   */
  async update(id: string, changes: IssueChanges): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    const { rest, journaled } = splitJournal(changes);
    if (hasStoreChanges(rest)) {
      await this.updateStore(id, rest);
    }
    this.journal(id, journaled);
  }

  private async updateStore(id: string, changes: IssueChanges): Promise<void> {
    const args = ['update', inert(INERT_ID, 'bead id', id)];
    const add = changes.addLabels ?? [];
    const remove = (changes.removeLabels ?? []).filter((l) => !add.includes(l));
    for (const l of add) {
      args.push('--add-label', inert(INERT_WORD, 'label', l));
    }
    for (const l of remove) {
      args.push('--remove-label', inert(INERT_WORD, 'label', l));
    }
    if (changes.status !== undefined) {
      args.push('--status', inert(INERT_ID, 'status', changes.status));
    }
    const metadata = Object.entries(changes.metadata ?? {});
    for (const [key] of metadata) {
      inert(INERT_ID, 'metadata key', key);
    }
    const unset = (changes.unsetMetadata ?? []).filter((k) => !(changes.metadata && k in changes.metadata));
    // bd refuses `--metadata` together with `--unset-metadata` ("cannot combine --metadata with --set-metadata or
    // --unset-metadata"), so when metadata goes in from a file the keys are dropped by one bd call of their own, first.
    if (metadata.length > 0 && unset.length > 0) {
      const unsetArgs = ['update', args[1]];
      for (const key of unset) {
        unsetArgs.push('--unset-metadata', inert(INERT_ID, 'metadata key', key));
      }
      this.expect(await this.write([...unsetArgs, '--json']), 'update --unset-metadata', (r) =>
        unset.every((key) => (r.metadata as Record<string, unknown> | undefined)?.[key] === undefined),
      );
    } else {
      for (const key of unset) {
        args.push('--unset-metadata', inert(INERT_ID, 'metadata key', key));
      }
    }
    const confirms = (r: Record<string, unknown>) => {
      const labels = Array.isArray(r.labels) ? r.labels : [];
      const stored = r.metadata as Record<string, unknown> | undefined;
      return (
        add.every((l) => labels.includes(l)) &&
        remove.every((l) => !labels.includes(l)) &&
        (changes.status === undefined || r.status === changes.status) &&
        metadata.every(([key, value]) => storedAs(stored?.[key], value)) &&
        unset.every((key) => stored?.[key] === undefined)
      );
    };
    if (metadata.length === 0) {
      this.expect(await this.write([...args, '--json']), 'update', confirms);
      return;
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-meta-'));
    try {
      const file = path.join(dir, 'metadata.json');
      inert(INERT_FILE_ARG, 'metadata file path', `@${file}`);
      fs.writeFileSync(file, JSON.stringify(Object.fromEntries(metadata)));
      this.expect(await this.write([...args, '--metadata', `@${file}`, '--json']), 'update', confirms);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  /** `bd update id1 id2 ... <flags>`: one process, the same labels, status and metadata on each id (bw-pbhb). */
  async updateMany(ids: readonly string[], changes: IssueChanges, opts: { ifStatus?: string } = {}): Promise<void> {
    if (ids.length === 0) {
      return;
    }
    const { rest, journaled } = splitJournal(changes);
    if (journaled.length === 0) {
      return this.updateManyStore(ids, changes, opts);
    }
    for (const id of ids) {
      inert(INERT_ID, 'bead id', id);
    }
    if (hasStoreChanges(rest)) {
      await this.updateManyStore(ids, rest, opts);
    }
    for (const id of ids) {
      this.journal(id, journaled);
    }
  }

  private async updateManyStore(ids: readonly string[], changes: IssueChanges, opts: { ifStatus?: string }): Promise<void> {
    const args = ['update', ...ids.map((id) => inert(INERT_ID, 'bead id', id))];
    const add = changes.addLabels ?? [];
    const remove = (changes.removeLabels ?? []).filter((l) => !add.includes(l));
    for (const l of add) {
      args.push('--add-label', inert(INERT_WORD, 'label', l));
    }
    for (const l of remove) {
      args.push('--remove-label', inert(INERT_WORD, 'label', l));
    }
    if (changes.status !== undefined) {
      args.push('--status', inert(INERT_ID, 'status', changes.status));
    }
    if (opts.ifStatus !== undefined) {
      args.push('--if-status', inert(INERT_ID, 'status', opts.ifStatus));
    }
    const metadata = Object.entries(changes.metadata ?? {});
    for (const [key] of metadata) {
      inert(INERT_ID, 'metadata key', key);
    }
    const confirms = (r: Record<string, unknown>) => {
      const labels = Array.isArray(r.labels) ? r.labels : [];
      const stored = r.metadata as Record<string, unknown> | undefined;
      return (
        add.every((l) => labels.includes(l)) &&
        remove.every((l) => !labels.includes(l)) &&
        (changes.status === undefined || r.status === changes.status) &&
        metadata.every(([key, value]) => storedAs(stored?.[key], value))
      );
    };
    const run = async (extra: string[]): Promise<unknown[]> => this.exec([...args, ...extra, '--json']);
    let rows: unknown[];
    if (metadata.length === 0) {
      rows = await run([]);
    } else {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-meta-'));
      try {
        const file = path.join(dir, 'metadata.json');
        inert(INERT_FILE_ARG, 'metadata file path', `@${file}`);
        fs.writeFileSync(file, JSON.stringify(Object.fromEntries(metadata)));
        rows = await run(['--metadata', `@${file}`]);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
    const echoed = new Map(rows.map((r): [unknown, Record<string, unknown>] => [(r as { id?: unknown } | null)?.id, r as Record<string, unknown>]));
    const unconfirmed = ids.filter((id) => !echoed.has(id) || !confirms(echoed.get(id)!));
    if (unconfirmed.length > 0) {
      throw new BackendError('bad-output', `bd update did not confirm the change on ${unconfirmed.join(', ')}`);
    }
  }

  async unsetMetadata(id: string, key: string): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    inert(INERT_ID, 'metadata key', key);
    if (isJournalKey(key)) {
      this.journal(id, [[key, null]]);
      return;
    }
    const result = await this.write(['update', id, '--unset-metadata', key, '--json']);
    this.expect(result, 'update --unset-metadata', (r) => (r.metadata as Record<string, unknown> | undefined)?.[key] === undefined);
  }

  async setStatus(id: string, status: string): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    inert(INERT_ID, 'status', status);
    const result = await this.write(['update', id, '--status', status, '--json']);
    this.expect(result, 'update --status', (r) => r.status === status);
  }

  async defer(id: string, until?: string): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    const args = ['defer', id];
    if (until !== undefined) {
      args.push(`--until=${inert(INERT_VALUE, 'defer date', until)}`);
    }
    const result = await this.write([...args, '--json']);
    this.expect(result, 'defer', (r) => r.status === 'deferred');
  }

  /** `bd undefer`: brings a deferred bead back to open (icebox exit). */
  async undefer(id: string): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    const result = await this.write(['undefer', id, '--json']);
    this.expect(result, 'undefer', (r) => r.status === 'open');
  }

  async reopen(id: string): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    const result = await this.write(['reopen', id, '--json']);
    this.expect(result, 'reopen', (r) => r.status === 'open');
  }

  async setPriority(id: string, priority: number): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    if (!Number.isInteger(priority) || priority < 0 || priority > 4) {
      throw new BackendError('command-failed', `Not a valid priority: ${priority}`);
    }
    const result = await this.write(['update', id, '--priority', String(priority), '--json']);
    this.expect(result, 'update --priority', (r) => r.priority === priority);
  }

  async setIssueType(id: string, issueType: string): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    inert(INERT_ID, 'issue type', issueType);
    const result = await this.write(['update', id, '--type', issueType, '--json']);
    this.expect(result, 'update --type', (r) => r.issue_type === issueType);
  }

  /**
   * `--assignee=` (not a separate `''` argv entry): same empty-arg-dropped-on-Windows reason as
   * `setParent`'s `--parent=`. Unlike `--parent`, bd's own echo does carry the new `assignee` (confirmed
   * against real bd), so no extra `show` is needed here.
   */
  async setAssignee(id: string, assignee: string | undefined): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    if (assignee !== undefined) {
      inert(INERT_VALUE, 'assignee', assignee);
    }
    const result = await this.write(['update', id, `--assignee=${assignee ?? ''}`, '--json']);
    this.expect(result, 'update --assignee', (r) => (r.assignee as string | undefined) === assignee);
  }

  /**
   * `--parent=` (not a separate `''` argv entry): the shell runner drops an empty command-line
   * argument on Windows, which silently shifted `--json` into `--parent`'s value and failed with
   * "issue --json not found" (bw-yzwf.6). The update's own echo never carries the new `parent`
   * either, so confirmation is a fresh `show` rather than the echo (unlike the other setters above).
   */
  async setParent(id: string, parent: string | undefined): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    if (parent !== undefined) {
      inert(INERT_ID, 'parent id', parent);
    }
    await this.runWrite(['update', id, `--parent=${parent ?? ''}`, '--json']);
    const after = await this.show(id);
    if (after.parent !== parent) {
      throw new BackendError('bad-output', `bd update --parent did not confirm the change (parent is now ${after.parent ?? 'none'})`);
    }
  }

  /**
   * `bd dep add`'s own echo confirms the edge but not the issue's full dependency list, so this
   * reads the issue back instead. A second edge between the same ordered pair with a different type,
   * or one that would close a cycle, is refused by bd itself; `jsonError` surfaces that refusal verbatim.
   */
  async addDependency(id: string, dependsOnId: string, type: string): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    inert(INERT_ID, 'dependency id', dependsOnId);
    inert(INERT_WORD, 'dependency type', type);
    await this.runWrite(['dep', 'add', id, dependsOnId, '--type', type, '--json']);
    const after = await this.show(id);
    if (!after.dependencies.some((d) => d.dependsOnId === dependsOnId && d.type === type)) {
      throw new BackendError('bad-output', `bd dep add did not confirm the dependency (${id} -> ${dependsOnId}, ${type})`);
    }
  }

  async removeDependency(id: string, dependsOnId: string): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    inert(INERT_ID, 'dependency id', dependsOnId);
    await this.runWrite(['dep', 'remove', id, dependsOnId, '--json']);
    const after = await this.show(id);
    if (after.dependencies.some((d) => d.dependsOnId === dependsOnId)) {
      throw new BackendError('bad-output', `bd dep remove did not confirm the removal (${id} -> ${dependsOnId})`);
    }
  }

  async appendNotes(id: string, text: string): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    const result = await this.write(['note', id, '--stdin', '--json'], text, true);
    this.expect(result, 'note', (r) => typeof r.notes === 'string' && r.notes.endsWith(text));
  }

  /**
   * `bd update` takes `--title`, `--acceptance` and `--notes` only on the command line (no
   * stdin/file route the way `--body-file`/`--design-file` give description and design), and the
   * Windows shell `execBd` goes through for the `.cmd` shim does not quote array args safely
   * (bw-1vx.6) -- so no field's value can go through `args` at all, not even safely quoted.
   * `bd edit <id> --<flag>` opens `$EDITOR` on a temp file holding the field's *current* value and
   * saves back whatever is there when it exits; pointed at a fixed, parameter-free helper script
   * (`EDIT_HELPER_SOURCE`) that overwrites that file with the real content instead of editing it,
   * the field ends up holding exactly `value`, never typed into bd's argv (confirmed against real
   * bd, bw-yzwf.1: byte-identical round trip of shell metacharacters, a leading `--flag` line, CRLF
   * and LF, unicode/emoji and 10 kB text, for all five fields). The helper script and the value both
   * live in a fresh temp file; `$EDITOR`'s own value only ever names the helper's path (handed to
   * bd's own whitespace-only `$EDITOR` splitting, confirmed not quote-aware) -- the value itself
   * travels through `BW_EDIT_SOURCE`, an env var, never through argv.
   */
  async updateText(id: string, field: TextField, value: string): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    if (field === 'title' && value.trim() === '') {
      throw new BackendError('command-failed', 'Title is required');
    }
    if (!(await this.hasWorkspace())) {
      throw new BackendError('no-workspace', `No .beads directory in ${this.root}`);
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-edit-'));
    try {
      const sourceFile = path.join(dir, 'value.txt');
      const helperFile = path.join(dir, 'editor.cjs');
      fs.writeFileSync(sourceFile, value, 'utf8');
      fs.writeFileSync(helperFile, EDIT_HELPER_SOURCE, 'utf8');
      const env = { ...(await this.env?.()), EDITOR: `node ${helperFile}`, BW_EDIT_SOURCE: sourceFile };
      try {
        await this.run(['edit', id, TEXT_FIELD_FLAGS[field]], this.root, undefined, env);
      } catch (err) {
        throw this.errorFromResult(err, ['edit', id], 'edit');
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    const issue = await this.show(id);
    if ((issue[field] ?? '') !== value) {
      throw new BackendError('bad-output', `bd edit ${TEXT_FIELD_FLAGS[field]} did not confirm the change`);
    }
  }

  async addComment(id: string, text: string): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    if (isLocalEvent(text)) {
      // bw-kszn: a high-frequency bw-event is a local file append, not a Dolt commit.
      appendLocalEvent(this.root, id, text);
      return;
    }
    const result = await this.write(['comments', 'add', id, '-f', '-', '--json'], text, true);
    this.expect(result, 'comments add', (r) => r.text === text);
  }

  async comments(id: string): Promise<BeadComment[]> {
    inert(INERT_ID, 'bead id', id);
    const rows = await this.exec(['comments', id, '--json']);
    return [...this.storeComments(rows), ...readLocalEvents(this.root, id)];
  }

  /** `bd export` to stdout: one JSONL line per bead, comments included (bw-pytc). */
  async storeCommentsByBead(): Promise<ReadonlyMap<string, BeadComment[]>> {
    if (!(await this.hasWorkspace())) {
      throw new BackendError('no-workspace', `No .beads directory in ${this.root}`);
    }
    const args = ['export'];
    let stdout: string;
    try {
      ({ stdout } = await this.run(args, this.root, undefined, await this.env?.()));
    } catch (err) {
      throw this.execError(err, args);
    }
    const byBead = new Map<string, BeadComment[]>();
    for (const line of stdout.split('\n')) {
      if (line.trim() === '') {
        continue;
      }
      let row: { id?: unknown; comments?: unknown };
      try {
        row = JSON.parse(line) as { id?: unknown; comments?: unknown };
      } catch {
        throw new BackendError('bad-output', 'bd export did not emit JSON lines');
      }
      if (typeof row.id === 'string' && Array.isArray(row.comments)) {
        byBead.set(row.id, this.storeComments(row.comments));
      }
    }
    return byBead;
  }

  private storeComments(rows: unknown[]): BeadComment[] {
    return rows.map((row) => {
      const r = row as Record<string, unknown>;
      return {
        ...(typeof r.id === 'string' ? { id: r.id } : {}),
        ...(typeof r.author === 'string' ? { author: r.author } : {}),
        text: typeof r.text === 'string' ? r.text : '',
        ...(typeof r.created_at === 'string' ? { createdAt: r.created_at } : {}),
      };
    });
  }

  async dependents(id: string): Promise<Dependent[]> {
    inert(INERT_ID, 'bead id', id);
    const rows = await this.exec(['dep', 'list', id, '--direction=up', '--json']);
    return rows.map((row) => {
      const r = row as Record<string, unknown>;
      return { id: String(r.id), type: String(r.dependency_type) };
    });
  }

  /**
   * Two bd calls, never `--cascade`: a `--dry-run` check first, which fails with bd's own message
   * and changes nothing when a dependent is not also being deleted, so the issue is never orphaned
   * or silently cascaded out from under this call; only then `--force` to actually delete (bd's
   * own default otherwise only previews). Resolves once `show` confirms the id is gone.
   */
  async delete(id: string): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    if (!(await this.hasWorkspace())) {
      throw new BackendError('no-workspace', `No .beads directory in ${this.root}`);
    }
    const check = ['delete', id, '--dry-run', '--json'];
    try {
      await this.run(check, this.root, undefined, await this.env?.());
    } catch (err) {
      throw this.deleteError(err, check);
    }
    const force = ['delete', id, '--force', '--json'];
    try {
      await this.run(force, this.root, undefined, await this.env?.());
    } catch (err) {
      throw this.deleteError(err, force);
    }
    try {
      await this.show(id);
    } catch (err) {
      if (err instanceof BackendError && err.kind === 'command-failed') {
        return;
      }
      throw err;
    }
    throw new BackendError('bad-output', `bd delete did not remove ${id}`);
  }

  /** `bd delete` fails non-zero for a dependents-blocked delete too; its own `{error}` in stdout beats the generic stderr dump. */
  private deleteError(err: unknown, args: string[]): BackendError {
    const e = err as { stdout?: string };
    if (typeof e.stdout === 'string') {
      try {
        const parsed = JSON.parse(e.stdout) as { error?: string };
        if (parsed.error) {
          return new BackendError('command-failed', `bd delete failed: ${parsed.error}`);
        }
      } catch {
        // not JSON: fall through to the generic mapping
      }
    }
    return this.execError(err, args);
  }

  async close(id: string, reason: string): Promise<void> {
    inert(INERT_ID, 'bead id', id);
    const result = await this.write(['close', id, '--reason-file', '-', '--json'], reason);
    this.expect(result, 'close', (r) => r.status === 'closed');
    // `bd close` never clears claude_session_id itself -- only bd-session-release.js does,
    // and kit/hooks/bd-close-cleanup.js mirrors that, but only for a close a Claude Code
    // session runs through its own Bash tool. The dispatcher closes a merged bead by calling
    // this method directly (mergeWatcher.ts), which that hook never sees, so without this the
    // tag survives forever and the worktree/branch retirement sweep that gates on it skips the
    // bead indefinitely (bw-caxe).
    const metadata = result.metadata as Record<string, unknown> | undefined;
    if (metadata && metadata.claude_session_id !== undefined) {
      await this.unsetMetadata(id, 'claude_session_id');
    }
    // Same gap, the label half (bw-smgf): kit/hooks/bd-close-cleanup.js also strips stale
    // dispatch-* labels (except dispatch-cleanup-pending, which still means something about a
    // closed bead) once a close it sees lands, but it never sees this method's own close either.
    const labels = (result.labels as string[] | undefined) ?? [];
    const staleLabels = labels.filter((l) => l.startsWith('dispatch-') && l !== 'dispatch-cleanup-pending');
    for (const label of staleLabels) {
      await this.removeLabel(id, label);
    }
  }

  /** The write's confirmation must match what was asked for; an echo that disagrees is not success. */
  private expect(result: Record<string, unknown>, what: string, confirms: (r: Record<string, unknown>) => boolean): void {
    if (!confirms(result)) {
      throw new BackendError('bad-output', `bd ${what} did not confirm the change`);
    }
  }

  /**
   * A write whose own echo this class never reads (confirmation is a fresh `show` instead): runs
   * bd, requiring only that the workspace exists and the command exits zero. `jsonError` prefers
   * bd's own `{error}` JSON on stdout (cycle and duplicate-type refusals) over the generic exit-code
   * mapping, surfaced verbatim rather than wrapped.
   */
  private async runWrite(args: string[]): Promise<void> {
    if (!(await this.hasWorkspace())) {
      throw new BackendError('no-workspace', `No .beads directory in ${this.root}`);
    }
    try {
      await this.run(args, this.root, undefined, await this.env?.());
    } catch (err) {
      throw this.jsonError(err, args);
    }
  }

  /** bd exits 0 with `[]` for an unknown id on writes, so an empty result is a failure here. */
  private async write(args: string[], stdin?: string, bareObject = false): Promise<Record<string, unknown>> {
    const parsed = await this.exec(args, stdin, bareObject);
    if (parsed.length === 0) {
      throw new BackendError('command-failed', `bd ${args.slice(0, 2).join(' ')} changed nothing (does the bead exist?)`);
    }
    return parsed[0] as Record<string, unknown>;
  }

  /** The checkout's `.beads/`, or the outside store a Stealth repo's env names with BEADS_DIR (bw-dfsv.2). */
  private async hasWorkspace(): Promise<boolean> {
    if (fs.existsSync(path.join(this.root, '.beads'))) {
      return true;
    }
    const outside = this.env ? (await this.env()).BEADS_DIR : undefined;
    return !!outside && fs.existsSync(outside);
  }

  /** bd exits 0 with `[]` outside a workspace, so the .beads check must come first. */
  private async query(args: string[]): Promise<Issue[]> {
    const rows = await this.exec(args);
    try {
      return this.withMeasurements((rows as RawIssue[]).map(toIssue));
    } catch {
      // A row of an unexpected shape (null, a number, a dependency that is not an object): bd's format moved, so say so
      // as a BackendError rather than leaking a TypeError out of the adapter (bw-jztx.13).
      throw new BackendError('bad-output', `bd ${args[0]} emitted a row that is not a bead`);
    }
  }

  /**
   * Lays the journal's measurements over each bead's metadata (bw-puau): a journaled value wins, and a bead with none
   * keeps what the store says (a bead not yet converted, bw-akng). One directory read per call, one file read per bead
   * that has measurements.
   */
  private withMeasurements(issues: Issue[]): Issue[] {
    const dir = writer.beadsDirOf(this.root);
    const ids = reader.measuredIds(dir);
    if (ids.size === 0) {
      return issues;
    }
    return issues.map((issue) => {
      if (!ids.has(issue.id)) {
        return issue;
      }
      return { ...issue, metadata: reader.overlayMetadata(issue.metadata, reader.measurementsOf(dir, issue.id)) };
    });
  }

  /** `bareObject`: the command emits one object rather than an array (`bd note --json` does); it is returned as a one-element array. */
  private async exec(args: string[], stdin?: string, bareObject = false): Promise<unknown[]> {
    if (!(await this.hasWorkspace())) {
      throw new BackendError('no-workspace', `No .beads directory in ${this.root}`);
    }
    let stdout: string;
    try {
      ({ stdout } = await this.run(args, this.root, stdin, await this.env?.()));
    } catch (err) {
      throw this.execError(err, args);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(stdout);
    } catch {
      throw new BackendError('bad-output', `bd ${args[0]} did not emit JSON`);
    }
    if (bareObject && parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return [parsed];
    }
    if (!Array.isArray(parsed)) {
      throw new BackendError('bad-output', `bd ${args[0]} did not emit a JSON array`);
    }
    return parsed;
  }

  /** Maps a runner rejection (ENOENT, identity mismatch, a classified or generic failure) to a `BackendError`. */
  private execError(err: unknown, args: string[]): BackendError {
    const e = err as { code?: string | number; message: string; stderr?: string };
    if (e.code === 'ENOENT' || e.code === WINDOWS_COMMAND_NOT_FOUND) {
      return new BackendError('bd-missing', 'The bd CLI was not found on PATH');
    }
    if (e.code === BD_TIMEOUT_CODE) {
      return new BackendError('timeout', `bd ${args.join(' ')} failed: ${e.message}`);
    }
    if (e.stderr?.includes('PROJECT IDENTITY MISMATCH')) {
      const dbId = /database project ID:\s*(\S+)/i.exec(e.stderr)?.[1];
      return new BackendError(
        'identity-mismatch',
        `Another project now owns this folder's Beads database${dbId ? ` (database project ID ${dbId})` : ''}, so bd refuses to connect. ` +
          `Folders sharing one database name on a shared Dolt server lock each other out; give one its own with bd init --database <name>.`,
      );
    }
    const text = e.stderr || e.message;
    return new BackendError(classifyBdFailure(text) ?? 'command-failed', `bd ${args.join(' ')} failed: ${text}`);
  }

  /**
   * `bd create --graph` and `bd edit` both fail non-zero with their specific reason only in a
   * `{error}` JSON on stdout (an unknown id, a plan-validation error), more specific than exit noise.
   */
  private errorFromResult(err: unknown, args: string[], label: string): BackendError {
    const e = err as { stdout?: string };
    if (typeof e.stdout === 'string') {
      try {
        const parsed = JSON.parse(e.stdout) as { error?: string };
        if (parsed.error) {
          return new BackendError('command-failed', `bd ${label} failed: ${parsed.error}`);
        }
      } catch {
        // not JSON: fall through to the generic mapping
      }
    }
    return this.execError(err, args);
  }

  /**
   * `bd dep add` fails non-zero for a cycle or a duplicate-type refusal with its own `{error}` on
   * stdout, not stderr; shown verbatim (no prefix), unlike `createError`'s wrapped message, per the
   * bead's requirement that bd's cycle refusal is shown exactly as bd emits it.
   */
  private jsonError(err: unknown, args: string[]): BackendError {
    const e = err as { stdout?: string };
    if (typeof e.stdout === 'string') {
      try {
        const parsed = JSON.parse(e.stdout) as { error?: string };
        if (parsed.error) {
          return new BackendError('command-failed', parsed.error);
        }
      } catch {
        // not JSON: fall through to the generic mapping
      }
    }
    return this.execError(err, args);
  }
}

/** Real runner: spawns bd (via the shell on Windows, where bd is a .cmd shim). Rejects with the execFile error (code, stderr). */
export const execBd: BdRunner = async (args, cwd, stdin, env) => {
  const began = Date.now();
  try {
    // bw-myye: a deadline with a tree kill, and one shared process per identical read still in flight.
    return await coalesceRead(args, cwd, stdin, env, () =>
      traceAsync(`bd ${args[0] ?? ''}`.trim(), 'bd', { args, cwd, shell: process.platform === 'win32', issuedBy: issuedBy() }, () => watchCommand('bd', args, () => spawnBdProcess(args, cwd, stdin, env))),
    );
  } finally {
    // bw-szyr.2: admission reads the latest bd latencies (failed calls count: a failing slow store is a busy one).
    recordBdLatency(Date.now() - began);
  }
};

/**
 * The call site of a traced `bd` call (bw-qvwf): the first frames outside this file and the tracer, as `file:line`
 * strings, so a trace says which code issued a call that never returned. Undefined while tracing is off (no stack is built).
 */
function issuedBy(): string[] | undefined {
  if (!isTracing()) {
    return undefined;
  }
  const frames = (new Error().stack ?? '').split('\n').slice(1);
  const own = /bdBackend|metrics[\\/]trac/;
  return frames.filter((f) => !own.test(f)).slice(0, 8).map((f) => f.trim().replace(/^at /, ''));
}

interface RawIssue {
  id: string;
  title: string;
  description?: string;
  acceptance_criteria?: string;
  design?: string;
  notes?: string;
  status: string;
  priority: number;
  issue_type: string;
  assignee?: string;
  parent?: string;
  created_at?: string;
  updated_at?: string;
  estimated_minutes?: number | null;
  comment_count?: number;
  closed_at?: string;
  metadata?: Record<string, unknown>;
  labels?: string[];
  dependencies?: RawDependency[];
}

/**
 * `bd list --json` emits dependencies as flat edge records (`depends_on_id`/`type`); `bd show
 * --json` (bd 1.3.1) nests the full target issue instead (`id`/`dependency_type`) for the same
 * edge. Both are read here so `show`'s dependency list — needed to confirm `addDependency` and
 * `removeDependency` on read-back — parses the same as `list`'s (bw-yzwf.6).
 */
interface RawDependency {
  depends_on_id?: string;
  type?: string;
  id?: string;
  dependency_type?: string;
}

function toIssue(raw: RawIssue): Issue {
  return {
    id: raw.id,
    title: raw.title,
    description: raw.description,
    acceptanceCriteria: raw.acceptance_criteria,
    design: raw.design,
    notes: raw.notes,
    status: raw.status,
    priority: raw.priority,
    issueType: raw.issue_type,
    assignee: raw.assignee,
    parent: raw.parent,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    estimatedMinutes: estimateOf(raw.estimated_minutes),
    closedAt: raw.closed_at,
    ...(typeof raw.comment_count === 'number' ? { commentCount: raw.comment_count } : {}),
    metadata: raw.metadata,
    labels: raw.labels,
    dependencies: (Array.isArray(raw.dependencies) ? raw.dependencies : []).map((d) => ({ dependsOnId: d.depends_on_id ?? d.id ?? '', type: d.type ?? d.dependency_type ?? '' })),
  };
}
