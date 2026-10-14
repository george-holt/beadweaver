import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { BackendError, Dependency, Issue } from './types';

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

/** Mirrors `BdRunner` (bdBackend.ts), but for `wsl.exe --cd <city> -e gc bd ...` rather than a local `bd`. */
export type WslRunner = (args: string[], cwd: string) => Promise<{ stdout: string }>;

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
   * `gc bd list --json` run inside the city via `wsl.exe`. A `wsl.exe` or city-side `gc`/`bd`
   * failure is `BackendError('city-unreachable', ...)` -- distinct from `unreachable`
   * (storageProfile.ts's `classifyBdFailure`, which is specific to a Dolt server's own stderr), so
   * the UI can say "WSL is off" rather than "the Dolt server is down" (gas-city-bridge.md section 5
   * item 4).
   */
  async status(): Promise<Issue[]> {
    let stdout: string;
    try {
      ({ stdout } = await this.run(['--cd', this.config.path, '-e', 'gc', 'bd', 'list', '--json'], this.config.path));
    } catch (err) {
      throw this.cityUnreachable(err);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(stdout);
    } catch {
      throw new BackendError('bad-output', 'gc bd list did not emit JSON');
    }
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

/** Real runner: spawns `wsl.exe`. Rejects with the execFile error (code, stderr), same shape `execBd` rejects with. */
export const execWsl: WslRunner = (args, cwd) =>
  new Promise((resolve, reject) => {
    execFile('wsl.exe', args, { cwd, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => (err ? reject(Object.assign(err, { stderr, stdout })) : resolve({ stdout })));
  });
