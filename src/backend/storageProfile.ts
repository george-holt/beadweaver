import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { outsideStoreDir, storeEnv } from './stealth';
import { SHARED_FLAT, SHARED_NESTED } from './storageCollision';
import { BackendError, BackendErrorKind } from './types';
import { beadweaverHome } from '../settings/projectSettings';

export type StorageMode = 'embedded' | 'local-service' | 'remote-service';

/**
 * How one workspace's Dolt store is reached, read from `.beads/metadata.json` + `config.yaml`
 * without spawning bd (docs/spikes/dolt-storage-modes.md Q5). The port is deliberately absent:
 * a per-repo server's port changes on every start, so bd discovers it at connect time.
 */
export interface StorageProfile {
  mode: StorageMode;
  /** The main checkout: a bead worktree resolves to it via the git common dir. */
  root: string;
  /** The `.beads` folder the store is read from when it is not `<root>/.beads`: a Stealth repo's outside store (bw-dfsv.2). */
  beadsDir?: string;
  /** metadata.json `dolt_database`; with `projectId`, the identity for collision checks. */
  database: string;
  projectId?: string;
  service?: { topology: 'per-repo' | 'shared' | 'external'; host?: string; user?: string; tls?: boolean };
}

function readJson(file: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** `dolt.shared-server: true`, flat or nested (the patterns bw-qscg's collision check uses). */
function sharedServerFlag(configPath: string): boolean {
  try {
    const config = fs.readFileSync(configPath, 'utf8');
    return SHARED_FLAT.test(config) || SHARED_NESTED.test(config);
  } catch {
    return false;
  }
}

/** A linked worktree has a `.git` *file* naming its gitdir; that gitdir's `commondir` leads to the main `.git`. */
export function mainCheckoutOf(folder: string): string {
  try {
    const dotGit = path.join(folder, '.git');
    if (!fs.statSync(dotGit).isFile()) {
      return folder;
    }
    const gitdir = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'))?.[1].trim();
    if (!gitdir) {
      return folder;
    }
    const gitdirAbs = path.resolve(folder, gitdir);
    const common = path.resolve(gitdirAbs, fs.readFileSync(path.join(gitdirAbs, 'commondir'), 'utf8').trim());
    return path.dirname(common);
  } catch {
    return folder;
  }
}

export function detectStorageProfile(folder: string, beadsDir?: string): StorageProfile {
  const beads = beadsDir ?? path.join(folder, '.beads');
  const meta = readJson(path.join(beads, 'metadata.json'));
  const str = (k: string) => (typeof meta[k] === 'string' && meta[k] !== '' ? (meta[k] as string) : undefined);
  const base = {
    root: mainCheckoutOf(folder),
    ...(beadsDir ? { beadsDir } : {}),
    database: str('dolt_database') ?? '',
    projectId: str('project_id'),
  };
  // Gas City's own managed per-city server writes dolt_mode: "proxied-server" (gascity
  // internal/beads/factory.go:352-373, docs/spikes/gas-dolt-topology.md Q1/Q4) — a fourth value
  // bd's own embedded/server split doesn't have. It must not fall into the embedded default below.
  if (meta.dolt_mode !== 'server' && meta.dolt_mode !== 'proxied-server') {
    return { ...base, mode: 'embedded' };
  }
  // bd writes dolt_server_host only for an external server; a managed per-repo server has none (bd 1.2.2;
  // re-checked on 1.3.1 by src/test/integration/bdVersionFacts.test.ts, bw-qntb).
  const host = str('dolt_server_host');
  if (host) {
    return {
      ...base,
      mode: 'remote-service',
      service: { topology: 'external', host, user: str('dolt_server_user'), tls: typeof meta.dolt_server_tls === 'boolean' ? meta.dolt_server_tls : undefined },
    };
  }
  const shared = sharedServerFlag(path.join(beads, 'config.yaml'));
  return { ...base, mode: 'local-service', service: { topology: shared ? 'shared' : 'per-repo' } };
}

/**
 * The spawn environment for ONE workspace's bd calls. The password goes only to a remote profile:
 * exported globally it reaches every project's bd, and local no-password servers reject it (spike Q2).
 */
export function spawnEnv(profile: StorageProfile, secrets: { password?: string }): Record<string, string> {
  const env: Record<string, string> = {};
  if (profile.mode !== 'remote-service') {
    return env;
  }
  if (secrets.password) {
    env.BEADS_DOLT_PASSWORD = secrets.password;
  }
  if (profile.service?.tls) {
    env.BEADS_DOLT_SERVER_TLS = 'true';
  }
  return env;
}

/** The slice of `BdRunner` this needs; a local type avoids a circular import with bdBackend.ts. */
export type StatusRunner = (args: string[], cwd: string) => Promise<{ stdout: string }>;

/**
 * bd auto-starts a per-repo server but not the shared one (spike bw-gwze Q1): a down shared
 * server fails every read with "Dolt server unreachable … Try: bd dolt start" until something
 * runs that. Embedded and per-repo need no probe; remote is never auto-started by the extension.
 * `bd dolt start` itself launches the server as its own detached process (observed empirically,
 * bw-gmdc) — the server is not a child of the spawning `bd`/extension-host process and so is
 * unaffected by VS Code closing after this resolves; nothing here stops it on editor close, since
 * the shared server is a machine-wide singleton other open projects/windows may still be using.
 */
export async function ensureReady(profile: StorageProfile, run: StatusRunner): Promise<void> {
  if (profile.mode !== 'local-service' || profile.service?.topology !== 'shared') {
    return;
  }
  let down: boolean;
  try {
    down = /not running/i.test((await run(['dolt', 'status'], profile.root)).stdout);
  } catch {
    down = true;
  }
  if (down) {
    await run(['dolt', 'start'], profile.root);
  }
}

/** SecretStorage key for a workspace's Dolt password; keyed by main-checkout root so worktrees share it and workspaces never do. */
export function secretKey(root: string): string {
  return `beadweaver.doltPassword:${root}`;
}

/** The slice of `vscode.SecretStorage` this needs, so the module stays free of the vscode import. */
export interface SecretReader {
  get(key: string): PromiseLike<string | undefined>;
}

/** The write slice of `vscode.SecretStorage`. */
export interface SecretWriter {
  store(key: string, value: string): PromiseLike<void>;
  delete(key: string): PromiseLike<void>;
}

/** Stores (or, given `undefined`, clears) the Dolt password under the key `workspaceEnv` reads for this workspace. */
export async function setDoltPassword(folder: string, secrets: SecretWriter, password: string | undefined): Promise<void> {
  const key = secretKey(mainCheckoutOf(folder));
  await (password === undefined ? secrets.delete(key) : secrets.store(key, password));
}

/**
 * The profile of the store bd really uses for `folder`: the outside store of a Stealth repo (bw-dfsv.2) when the user
 * chose one, else the checkout's own `.beads/`.
 */
export function profileFor(folder: string, home: string = beadweaverHome()): StorageProfile {
  return detectStorageProfile(folder, outsideStoreDir(home, mainCheckoutOf(folder)));
}

/** `run` with `env` merged into every call: how the preflight reaches the same store the backend does. */
export function withEnv(run: (args: string[], cwd: string, stdin?: string, env?: Record<string, string>) => Promise<{ stdout: string }>, env: () => Promise<Record<string, string>>): StatusRunner {
  return async (args, cwd) => run(args, cwd, undefined, await env());
}

/** An env provider for one workspace folder; re-detects on each call so a changed `.beads` is picked up. */
export function workspaceEnv(folder: string, secrets: SecretReader, home: string = beadweaverHome()): () => Promise<Record<string, string>> {
  return async () => {
    const profile = profileFor(folder, home);
    const password = profile.mode === 'remote-service' ? await secrets.get(secretKey(profile.root)) : undefined;
    return { ...spawnEnv(profile, { password }), ...storeEnv(home, profile.root) };
  };
}

/** Order matters: a mismatch message also carries an address and a database name. */
const FAILURES: [RegExp, BackendErrorKind][] = [
  [/PROJECT IDENTITY MISMATCH/, 'identity-mismatch'],
  // bd 1.3.1 on dolt 1.83.1 reading a newer engine's store (2026-10-06, docs/spikes/dolt-server-reliability.md row 9)
  [/table has unknown fields/i, 'engine-too-old'],
  // UNVERIFIED wording: bd's pending-migration message was not captured in the 2026-10-06 incident
  [/pending (schema )?migrations?|schema (is )?(out of date|behind)|run ['"`]?bd migrate/i, 'migration-pending'],
  [/Access denied|Error 1045/i, 'access-denied'],
  [/x509|must use SSL\/TLS|\btls: /i, 'tls'],
  [/database "[^"]*" not found on Dolt server/i, 'database-not-found'],
  [/Dolt server unreachable|i\/o timeout|connection refused|actively refused/i, 'unreachable'],
];

/** Maps bd's stderr to a specific kind, or undefined to leave it a generic `command-failed`. */
export function classifyBdFailure(text: string): BackendErrorKind | undefined {
  return FAILURES.find(([re]) => re.test(text))?.[1];
}

/** What `bd dolt show --json` says bd will actually use, whatever the repo files declare. */
export interface EffectiveStore {
  database: string;
  embedded: boolean;
  sharedServer: boolean;
  host?: string;
  port?: number;
}

export function parseDoltShow(stdout: string): EffectiveStore | undefined {
  try {
    const j: unknown = JSON.parse(stdout);
    if (j === null || typeof j !== 'object') {
      return undefined;
    }
    const o = j as Record<string, unknown>;
    if (typeof o.database !== 'string' || typeof o.embedded !== 'boolean') {
      return undefined;
    }
    return {
      database: o.database,
      embedded: o.embedded,
      sharedServer: o.shared_server === true,
      host: typeof o.host === 'string' ? o.host : undefined,
      port: typeof o.port === 'number' ? o.port : undefined,
    };
  } catch {
    return undefined;
  }
}

function describeDeclared(p: StorageProfile): string {
  const db = p.database ? ` "${p.database}"` : '';
  switch (p.mode) {
    case 'embedded':
      return `embedded${db}`;
    case 'remote-service':
      return `remote Dolt server ${p.service?.host ?? ''}${db}`;
    default:
      return `${p.service?.topology === 'shared' ? 'shared Dolt server' : 'per-repo Dolt server'}${db}`;
  }
}

function describeEffective(e: EffectiveStore): string {
  const db = ` "${e.database}"`;
  const at = e.host ? ` at ${e.host}${e.port !== undefined ? `:${e.port}` : ''}` : '';
  return e.embedded ? `embedded${db}` : `${e.sharedServer ? 'shared Dolt server' : 'Dolt server'}${db}${at}`;
}

/** A message naming both stores when they differ, else undefined. Compares mode, topology, database and a remote's host. */
export function storeMismatch(declared: StorageProfile, effective: EffectiveStore): string | undefined {
  const topologyDiffers =
    declared.mode === 'embedded'
      ? !effective.embedded
      : effective.embedded || (declared.mode === 'local-service' && (declared.service?.topology === 'shared') !== effective.sharedServer);
  const hostDiffers = declared.mode === 'remote-service' && !!declared.service?.host && !!effective.host && declared.service.host !== effective.host;
  const dbDiffers = !!declared.database && declared.database !== effective.database;
  if (!topologyDiffers && !hostDiffers && !dbDiffers) {
    return undefined;
  }
  return (
    `This repo declares ${describeDeclared(declared)} (.beads/metadata.json, config.yaml) but bd will use ${describeEffective(effective)}. ` +
    `A global setting (~/.beads/config.yaml, e.g. dolt.shared-server) or BEADS_* environment variable is overriding the repo. ` +
    `Dispatch is blocked so sessions do not work against a store that differs from the one declared. ` +
    `Fix: align ~/.beads/config.yaml (or the repo's declaration) with the store you intend, then retry.`
  );
}

/** How to restore a missing store (docs/runbooks/bead-store-recovery.md, the 2026-10-19 incident's recovery). */
export const STORE_RECOVERY =
  'Recover: copy .beads/issues.jsonl aside (it can hold writes newer than the restore point), run `bd bootstrap --dry-run`, ' +
  'then `bd bootstrap --yes` to clone the store back from the Dolt remote, compare `bd count` with the copy, and ' +
  '`bd import <the copy>` to re-apply the newer rows (docs/runbooks/bead-store-recovery.md).';

/**
 * Where a local store's database directory is (bd 1.3.1 layouts, checked in scratch stores and the live repo):
 * `.beads/embeddeddolt/<db>`, `.beads/dolt/<db>` for a per-repo server, `~/.beads/shared-server/dolt/<db>` for
 * the shared one. Undefined when there is nothing on this machine to check: a remote server, no database name,
 * or no `.beads` at all (that is `no-workspace`, not a missing database).
 */
export function databaseDir(profile: StorageProfile, home: string = os.homedir()): string | undefined {
  const beads = profile.beadsDir ?? path.join(profile.root, '.beads');
  if (!profile.database || !fs.existsSync(beads)) {
    return undefined;
  }
  switch (profile.mode) {
    case 'embedded':
      return path.join(beads, 'embeddeddolt', profile.database);
    case 'local-service':
      return profile.service?.topology === 'shared' ? path.join(home, '.beads', 'shared-server', 'dolt', profile.database) : path.join(beads, 'dolt', profile.database);
    default:
      return undefined;
  }
}

/** Non-blank lines of the passive export beside the store, or 0. */
function exportRows(beadsDir: string): number {
  try {
    return fs.readFileSync(path.join(beadsDir, 'issues.jsonl'), 'utf8').split(/\r?\n/).filter((l) => l.trim()).length;
  } catch {
    return 0;
  }
}

/**
 * bw-tcdq: the store bd would open is gone from disk. Checked before any bd call: embedded bd re-creates a
 * removed database EMPTY on its next call, exit 0, after which the directory exists again (see checkNotEmpty).
 */
function checkDatabaseOnDisk(profile: StorageProfile): void {
  const dir = databaseDir(profile);
  if (dir && !fs.existsSync(dir)) {
    throw new BackendError(
      'database-not-found',
      `This project's Dolt database "${profile.database}" is missing (${dir} does not exist): bd will read an empty store or fail every call until it is restored. ${STORE_RECOVERY}`,
    );
  }
}

/** bw-tcdq: present but empty while the export beside it still holds rows -- the re-created database. */
async function checkNotEmpty(profile: StorageProfile, run: StatusRunner): Promise<void> {
  if (!databaseDir(profile)) {
    return;
  }
  const rows = exportRows(profile.beadsDir ?? path.join(profile.root, '.beads'));
  if (rows === 0) {
    return;
  }
  let count: unknown;
  try {
    count = (JSON.parse((await run(['count', '--json', '--readonly'], profile.root)).stdout) as { count?: unknown }).count;
  } catch {
    return; // a failing count is the command that follows' to report
  }
  if (count === 0) {
    throw new BackendError(
      'database-not-found',
      `bd reads this project's store as empty (0 issues) while .beads/issues.jsonl still holds ${rows} rows: the database was most likely removed and re-created. Do not write to it until it is restored -- a write re-exports the empty store over issues.jsonl. ${STORE_RECOVERY}`,
    );
  }
}

/**
 * Preflight (bw-chny): asks bd which store it will use and throws a BackendError when it differs from
 * the declared profile, or when the store cannot be opened (engine too old, schema migrations pending,
 * the database missing -- bw-tcdq). Resolves undefined otherwise. An unclassified failure or unparseable
 * output does not block: the command that follows fails on its own with its own message.
 */
export async function checkStore(profile: StorageProfile, run: StatusRunner): Promise<undefined> {
  checkDatabaseOnDisk(profile);
  let stdout: string;
  try {
    stdout = (await run(['dolt', 'show', '--json'], profile.root)).stdout;
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    const kind = classifyBdFailure(text);
    if (kind === 'database-not-found') {
      throw new BackendError(kind, `The Dolt server does not have this project's database. ${STORE_RECOVERY} bd said: ${text}`);
    }
    if (kind === 'engine-too-old') {
      throw new BackendError(kind, `bd cannot open this store: it was written by a newer Dolt engine than the one bd is using ("table has unknown fields"). Use a newer dolt (2.4+ opened it in the 2026-10-06 incident) or run bd with its embedded engine. bd said: ${text}`);
    }
    if (kind === 'migration-pending') {
      throw new BackendError(kind, `The store has pending schema migrations, so every bd call fails until they are applied. Run: bd migrate schema (bd's own guidance follows). bd said: ${text}`);
    }
    return undefined;
  }
  const effective = parseDoltShow(stdout);
  const message = effective && storeMismatch(profile, effective);
  if (message) {
    throw new BackendError('store-mismatch', message);
  }
  await checkNotEmpty(profile, run);
  return undefined;
}
