import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { BackendError, Dependency, Issue, estimateOf } from './types';
import { extractJson } from './cityJson';

/**
 * A Gas City's own supervisor port, before anything is read: the *machine's* default
 * (`internal/supervisor/config.go:143`), never assumed for a scratch city, which gets its own
 * ephemeral port under its own `GC_HOME` (bw-ddnm; docs/design/gas-city-bridge.md section 5 item 1).
 */
const DEFAULT_SUPERVISOR_PORT = 8372;

/**
 * One city's own coordinates, as read from its files -- never hardcoded. `path` is the directory
 * `wsl.exe --cd` takes (a WSL path); `gcHome` is that city's `GC_HOME`, where `supervisor.toml` lives.
 */
export interface CityConfig {
  path: string;
  gcHome: string;
}

/**
 * Reads `[supervisor]\nport = N` from `<gcHome>/supervisor.toml` (the shape `setup-city.sh` writes,
 * docs/decisions/archive/process.md "scratch cities run their own supervisor"). Falls back to the
 * machine default only when the file or the line is missing -- a scratch city's own port is read,
 * never assumed to be 8372.
 */
export function readSupervisorPort(gcHome: string): number {
  try {
    const toml = fs.readFileSync(path.join(gcHome, 'supervisor.toml'), 'utf8');
    const match = /^\s*port\s*=\s*(\d+)/m.exec(toml);
    return match ? Number(match[1]) : DEFAULT_SUPERVISOR_PORT;
  } catch {
    return DEFAULT_SUPERVISOR_PORT;
  }
}

/** The loopback URL for one city's supervisor, built from its own config (never a fixed 8372). */
export function supervisorUrl(config: CityConfig): string {
  return `http://127.0.0.1:${readSupervisorPort(config.gcHome)}`;
}

/**
 * Thrown by `cityConfigFromSettings` when `beadweaver.gasCity.path`/`.gcHome` is empty or invalid --
 * deliberately not a `BackendError`, and never `'city-unreachable'`: that kind means a configured city's
 * `wsl.exe`/supervisor failed, which is a different problem from "nothing is configured yet" (bw-hs8.12).
 */
export class CityNotConfiguredError extends Error {
  /** The reason code of a failed span or latency sample (src/metrics/reason.ts). */
  readonly reasonCode = 'city-not-configured';
  constructor(message: string) {
    super(message);
    this.name = 'CityNotConfiguredError';
  }
}

const nonBlank = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);

const isReadableDirectory = (p: string): boolean => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/**
 * `CityConfig` from `beadweaver.gasCity.path` (the directory `wsl.exe --cd` takes) and
 * `beadweaver.gasCity.gcHome` (that city's `GC_HOME`, as a path this machine can read directly, e.g. a
 * `\\wsl.localhost\<distro>\...` UNC path) -- package.json's `contributes.configuration`. `read` takes the
 * bare key under `beadweaver.` (`gasCity.path`, `gasCity.gcHome`), the same shape every other setting reader
 * in this codebase uses. Either setting empty, or `gcHome` not a directory this machine can read, throws
 * `CityNotConfiguredError` naming the exact setting to fix -- manual config only for now (bw-zhdd writes it
 * automatically later).
 */
export function cityConfigFromSettings(read: (key: string) => unknown): CityConfig {
  const cityPath = nonBlank(read('gasCity.path'));
  if (!cityPath) {
    throw new CityNotConfiguredError('Gas City is not configured: set beadweaver.gasCity.path to the city directory (the path wsl.exe --cd takes).');
  }
  const gcHome = nonBlank(read('gasCity.gcHome'));
  if (!gcHome) {
    throw new CityNotConfiguredError("Gas City is not configured: set beadweaver.gasCity.gcHome to that city's GC_HOME.");
  }
  if (!isReadableDirectory(gcHome)) {
    throw new CityNotConfiguredError(`Gas City is not configured: beadweaver.gasCity.gcHome (${gcHome}) is not a directory this machine can read.`);
  }
  return { path: cityPath, gcHome };
}

/** Mirrors `BdRunner` (bdBackend.ts), but for `wsl.exe --cd <city> -e gc bd ...` rather than a local `bd`. */
export type WslRunner = (args: string[], cwd: string) => Promise<{ stdout: string }>;

/** `scripts/gas/setup-city.sh`'s own layout: the pinned `gc`/`bd`/`dolt`/`jq` binaries live in `bin/`, next to (not inside) the city directory. */
export function binDirOf(config: CityConfig): string {
  const parts = config.path.split('/');
  parts[parts.length - 1] = 'bin';
  return parts.join('/');
}

/** `$1` is the bin directory, `$2` the city path, everything after is the real command -- all passed as separate `execFile` arguments, never interpolated into this fixed script string. */
const PATH_WRAPPER_SCRIPT = 'export PATH="$1:$HOME/.local/bin:$PATH"; cd "$2" || exit 1; shift 2; exec "$@"';

/**
 * `wsl.exe --cd <city> -e <program> ...` execs `<program>` directly with no login shell, so it never
 * sources `.bashrc`/`.profile` -- `gc` is not on that bare `PATH` (confirmed against a real scratch
 * city, bw-fxdj: `-e gc bd list --json` fails `execvpe(gc) failed: No such file or directory`, and a
 * login shell -- `-e bash -lc 'gc ...'` -- fails the same way, since `setup-city.sh` never writes to
 * `.bashrc`/`.profile`, only to its own `env.sh`). Picked over sourcing that `env.sh`: this needs no
 * Windows-to-WSL path translation for a second file, and is already proven against a real city on the
 * write side (`gasCityWriter.ts`, bw-hs8.13), which hit and fixed the identical problem first. Wraps
 * `command` in a fixed, argument-free `bash -c` script whose own positional params are the bin
 * directory, the city path, and the real command -- never string interpolation, so a title or
 * description can hold any character without shell-quoting it.
 */
export function wslArgs(config: CityConfig, command: readonly string[]): string[] {
  return ['--cd', config.path, '-e', 'bash', '-c', PATH_WRAPPER_SCRIPT, 'bash', binDirOf(config), config.path, ...command];
}

/** `gc bd ... --json`'s shape: the same fields `bd`'s own `--json` emits (gc wraps bd untouched). */
interface RawCityIssue {
  id: string;
  title: string;
  description?: string;
  acceptance_criteria?: string;
  status: string;
  priority: number;
  issue_type: string;
  assignee?: string;
  parent?: string;
  created_at?: string;
  updated_at?: string;
  estimated_minutes?: number | null;
  metadata?: Record<string, unknown>;
  labels?: string[];
  dependencies?: { depends_on_id?: string; type?: string }[];
}

function toIssue(raw: RawCityIssue): Issue {
  return {
    id: raw.id,
    title: raw.title,
    description: raw.description,
    acceptanceCriteria: raw.acceptance_criteria,
    status: raw.status,
    priority: raw.priority,
    issueType: raw.issue_type,
    assignee: raw.assignee,
    parent: raw.parent,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    estimatedMinutes: estimateOf(raw.estimated_minutes),
    metadata: raw.metadata,
    labels: raw.labels,
    dependencies: (raw.dependencies ?? []).map((d): Dependency => ({ dependsOnId: d.depends_on_id ?? '', type: d.type ?? '' })),
  };
}

/**
 * A second, read-mostly store for one Gas City (docs/design/gas-city-bridge.md section 5 item 1):
 * bead reads only, through `wsl.exe --cd <city> -e gc bd ... --json`, never the generic
 * `IssueBackend` write surface -- writes to a city bead go only through the bridge (item 5 of the
 * same section, a later bead). `supervisorUrl` is exposed for that later HTTP use; reading bead
 * status here needs only the `wsl.exe` path.
 */
export class CityStore {
  constructor(
    private readonly config: CityConfig,
    private readonly run: WslRunner,
  ) {}

  get supervisorUrl(): string {
    return supervisorUrl(this.config);
  }

  /**
   * Whether this city's own supervisor answers at all right now (bw-hs8.14): `GET <supervisor>/v0/cities`,
   * unscoped by city name (docs/spikes/gas-integration-surfaces.md:187,196, observed `200 {"items":[...],"total":N}`),
   * used purely as a liveness probe here -- a `fetchImpl` rejection (the supervisor process or `wsl.exe`'s mirrored-
   * loopback forwarding is down) is the only `false`; any HTTP response, even an error status, still means the port
   * is listening. Deliberately NOT `status()`: confirmed live against a real scratch city that `gc bd` keeps
   * answering straight from the city's own Dolt store even with the supervisor process stopped (bw-hs8.14 AC3), so
   * `status()`'s success can never stand in for "the supervisor is up" -- only this probe can. Never throws
   * (backendSelection.ts's `CityProbe` shape).
   */
  async reachable(fetchImpl: typeof fetch = fetch): Promise<boolean> {
    try {
      await fetchImpl(`${this.supervisorUrl}/v0/cities`);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * `gc bd list --json` run inside the city via `wsl.exe`, through {@link wslArgs} so `gc` is found
   * without being on the bare `wsl.exe -e` `PATH` (bw-fxdj). A `wsl.exe` or city-side `gc`/`bd`
   * failure is `BackendError('city-unreachable', ...)` -- distinct from `unreachable`
   * (storageProfile.ts's `classifyBdFailure`, which is specific to a Dolt server's own stderr), so
   * the UI can say "WSL is off" rather than "the Dolt server is down" (gas-city-bridge.md section 5
   * item 4). `gc bd list --json` sometimes prints one non-JSON line before the JSON (bw-pfyt);
   * `extractJson` (shared with `gasCityWriter.ts`) skips to the first `[`/`{` rather than assuming
   * stdout is pure JSON.
   */
  async status(): Promise<Issue[]> {
    let stdout: string;
    try {
      ({ stdout } = await this.run(wslArgs(this.config, ['gc', 'bd', 'list', '--json']), this.config.path));
    } catch (err) {
      throw this.cityUnreachable(err);
    }
    const parsed = extractJson(stdout, 'gc bd list');
    if (!Array.isArray(parsed)) {
      throw new BackendError('bad-output', 'gc bd list did not emit a JSON array');
    }
    return (parsed as RawCityIssue[]).map(toIssue);
  }

  private cityUnreachable(err: unknown): BackendError {
    const e = err as { message?: string; stderr?: string };
    const text = e.stderr || e.message || String(err);
    return new BackendError('city-unreachable', `City unreachable (wsl.exe or its supervisor failed): ${text}`);
  }
}

/**
 * Real runner: spawns `wsl.exe`. `cwd` (the signature `WslRunner` shares with `BdRunner`) is a WSL-side
 * path -- never a valid Windows directory, confirmed against a real scratch city: `execFile` rejects
 * with `ENOENT` the moment its own `cwd` option is set to one (Windows looks for that directory on
 * Windows, finds nothing). `wsl.exe --cd <path>` (already in every caller's `args`) is what actually
 * places the command inside the city; this runner's own process keeps Node's own cwd, which is
 * irrelevant to where `-e` runs. Rejects with the execFile error (code, stderr), same shape `execBd`
 * rejects with.
 */
export const execWsl: WslRunner = (args) =>
  new Promise((resolve, reject) => {
    execFile('wsl.exe', args, { maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => (err ? reject(Object.assign(err, { stderr, stdout })) : resolve({ stdout })));
  });
