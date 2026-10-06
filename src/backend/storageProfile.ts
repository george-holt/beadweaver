import * as fs from 'fs';
import * as path from 'path';
import { SHARED_FLAT, SHARED_NESTED } from './storageCollision';
import { BackendErrorKind } from './types';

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

export function detectStorageProfile(folder: string): StorageProfile {
  const beads = path.join(folder, '.beads');
  const meta = readJson(path.join(beads, 'metadata.json'));
  const str = (k: string) => (typeof meta[k] === 'string' && meta[k] !== '' ? (meta[k] as string) : undefined);
  const base = {
    root: mainCheckoutOf(folder),
    database: str('dolt_database') ?? '',
    projectId: str('project_id'),
  };
  if (meta.dolt_mode !== 'server') {
    return { ...base, mode: 'embedded' };
  }
  // bd writes dolt_server_host only for an external server; a managed per-repo server has none (bd 1.2.2).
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
  const key = secretKey(detectStorageProfile(folder).root);
  await (password === undefined ? secrets.delete(key) : secrets.store(key, password));
}

/** An env provider for one workspace folder; re-detects on each call so a changed `.beads` is picked up. */
export function workspaceEnv(folder: string, secrets: SecretReader): () => Promise<Record<string, string>> {
  return async () => {
    const profile = detectStorageProfile(folder);
    const password = profile.mode === 'remote-service' ? await secrets.get(secretKey(profile.root)) : undefined;
    return spawnEnv(profile, { password });
  };
}

/** Order matters: a mismatch message also carries an address and a database name. */
const FAILURES: [RegExp, BackendErrorKind][] = [
  [/PROJECT IDENTITY MISMATCH/, 'identity-mismatch'],
  [/Access denied|Error 1045/i, 'access-denied'],
  [/x509|must use SSL\/TLS|\btls: /i, 'tls'],
  [/database "[^"]*" not found on Dolt server/i, 'database-not-found'],
  [/Dolt server unreachable|i\/o timeout|connection refused|actively refused/i, 'unreachable'],
];

/** Maps bd's stderr to a specific kind, or undefined to leave it a generic `command-failed`. */
export function classifyBdFailure(text: string): BackendErrorKind | undefined {
  return FAILURES.find(([re]) => re.test(text))?.[1];
}
