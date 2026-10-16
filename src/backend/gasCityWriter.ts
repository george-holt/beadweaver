/**
 * The real adapters `cityBridge.ts` needs (bw-hs8.13): a `CityWriter` over `wsl.exe --cd <city> -e
 * gc bd ...` / `gc sling ...`, and a `SessionController` over the city's supervisor (`gcFetch`,
 * `gasCityClient.ts`). Everything here was shaped against a real scratch city
 * (`scripts/gas/setup-city.sh`), not guessed from the design doc:
 *
 * - `wsl.exe --cd <city> -e <program> ...` execs `<program>` directly, with no login shell, so it
 *   never sources `.bashrc`/`.profile` -- `gc` is not on that bare `PATH` (confirmed: `-e gc bd
 *   list --json` fails `ENOENT`-equivalent, exit 127). `scripts/gas/land-hello.sh` works around
 *   this the same way every scratch-city script does: `export PATH="<city>/../bin:...")` by hand.
 *   {@link wslArgs} does the same, through a fixed, argument-free `bash -c` script whose own
 *   `$1`/`$2`/`$@` are the bin directory, the city path and the real command -- never string
 *   interpolation, so a title or description can hold any character without shell-quoting it.
 * - `gc bd show`/`gc bd list --json` sometimes (not always; not reproduced on every call) print one
 *   non-JSON line first ("gc bd: answering from the city store") on the same stream as the JSON.
 *   {@link extractJson} skips to the first `[`/`{` rather than assuming stdout is pure JSON.
 * - `gc bd create --json` answers with the bare created issue object; `gc bd update`/`close --json`
 *   answer with a one-element array of it. {@link firstIssue} takes either shape.
 * - The city's own name, as the supervisor's `/v0/city/<name>/...` routes expect it, is the `wsl.exe
 *   --cd` path's own last segment (confirmed: `/v0/cities` on a scratch city at
 *   `~/gas-ci-1/city` answered `{"name":"city","path":".../gas-ci-1/city"}`) -- {@link cityNameOf}.
 */

import { BackendError, CreateIssueInput, Issue } from './types';
import { CityConfig } from './cityStore';
import { assertOk, gcFetch, GasCityFetch, sessionUrl } from './gasCityClient';
import { CityWriter, SessionController } from '../dispatch/cityBridge';

/** Mirrors `WslRunner` (cityStore.ts): kept separate so this file never has to import a concrete runner. */
export type WslRunner = (args: string[], cwd: string) => Promise<{ stdout: string }>;

/** `gc bd ... --json`'s issue shape (cityStore.ts's own `RawCityIssue`, duplicated rather than imported: that type is private there). */
interface RawCityIssue {
  id: string;
  title: string;
  description?: string;
  acceptance_criteria?: string;
  status: string;
  priority: number;
  issue_type: string;
  assignee?: string;
  metadata?: Record<string, unknown>;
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
    metadata: raw.metadata,
    dependencies: [],
  };
}

/** The city name a supervisor route expects (`/v0/city/<name>/...`): the `wsl.exe --cd` path's own last segment. */
export function cityNameOf(config: CityConfig): string {
  const parts = config.path.split('/').filter((p) => p !== '');
  return parts[parts.length - 1] ?? config.path;
}

/** `scripts/gas/setup-city.sh`'s own layout: the pinned `gc`/`bd`/`dolt`/`jq` binaries live in `bin/`, next to (not inside) the city directory. */
function binDirOf(config: CityConfig): string {
  const parts = config.path.split('/');
  parts[parts.length - 1] = 'bin';
  return parts.join('/');
}

/**
 * `$1` is the bin directory, `$2` the city path, everything after is the real command -- all passed
 * as separate `execFile` arguments, never interpolated into this fixed script string.
 */
const PATH_WRAPPER_SCRIPT = 'export PATH="$1:$HOME/.local/bin:$PATH"; cd "$2" || exit 1; shift 2; exec "$@"';

function wslArgs(config: CityConfig, command: readonly string[]): string[] {
  return ['--cd', config.path, '-e', 'bash', '-c', PATH_WRAPPER_SCRIPT, 'bash', binDirOf(config), config.path, ...command];
}

function cityUnreachable(err: unknown): BackendError {
  const e = err as { message?: string; stderr?: string };
  return new BackendError('city-unreachable', `City unreachable (wsl.exe or its supervisor failed): ${e.stderr || e.message || String(err)}`);
}

/** Skips to the first `[`/`{`: `gc bd show`/`list --json` sometimes print one non-JSON line before the JSON (see file comment). */
function extractJson(stdout: string, what: string): unknown {
  const start = stdout.search(/[[{]/);
  if (start === -1) {
    throw new BackendError('bad-output', `${what} did not emit JSON`);
  }
  try {
    return JSON.parse(stdout.slice(start));
  } catch {
    throw new BackendError('bad-output', `${what} did not emit valid JSON`);
  }
}

/** `gc bd create --json` answers with the bare issue; `update`/`close`/`show --json` with a one-element array of it. */
function firstIssue(parsed: unknown, what: string): RawCityIssue {
  const obj = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!obj || typeof obj !== 'object' || typeof (obj as RawCityIssue).id !== 'string') {
    throw new BackendError('bad-output', `${what} did not emit an issue`);
  }
  return obj as RawCityIssue;
}

/**
 * The production `CityWriter` (cityBridge.ts): `wsl.exe --cd <city> -e gc bd ...` for the bead
 * writes, `gc sling <agent> <id>` for routing. Every write's own echo is read as the confirmation
 * (`bd`'s `--json`, the same contract `bdBackend.ts` relies on) -- `slingToCity`/`abandonCity` do
 * their own read-back on top of this.
 */
export function createGasCityWriter(config: CityConfig, run: WslRunner): CityWriter {
  const exec = async (command: readonly string[], what: string): Promise<unknown> => {
    let stdout: string;
    try {
      ({ stdout } = await run(wslArgs(config, command), config.path));
    } catch (err) {
      throw cityUnreachable(err);
    }
    return extractJson(stdout, what);
  };

  return {
    async show(id: string): Promise<Issue> {
      return toIssue(firstIssue(await exec(['gc', 'bd', 'show', id, '--json'], `gc bd show ${id}`), `gc bd show ${id}`));
    },

    async setMetadata(id: string, key: string, value: string): Promise<void> {
      await exec(['gc', 'bd', 'update', id, '--metadata', JSON.stringify({ [key]: value }), '--json'], `gc bd update ${id} --metadata`);
    },

    // `--force`: every `close` this writer makes is the bridge discarding a disposable `C` (abandon,
    // or orphan cleanup) -- confirmed against a real scratch city, closing `C` right after
    // `abandonCity`'s own session.close still hits "assignee is ... ; reclaim or use --force" (the
    // worker's bd-level lease outlives the session), so an unforced close would make abandon flaky.
    async close(id: string, reason: string): Promise<void> {
      await exec(['gc', 'bd', 'close', id, '--reason', reason, '--force', '--json'], `gc bd close ${id}`);
    },

    async create(input: CreateIssueInput): Promise<Issue> {
      const command = ['gc', 'bd', 'create', input.title, '--type', input.issueType, '--priority', String(input.priority), '--json'];
      if (input.description) {
        command.push('--description', input.description);
      }
      if (input.acceptanceCriteria) {
        command.push('--acceptance', input.acceptanceCriteria);
      }
      return toIssue(firstIssue(await exec(command, 'gc bd create'), 'gc bd create'));
    },

    async sling(id: string, agent: string): Promise<void> {
      let stdout: string;
      try {
        ({ stdout } = await run(wslArgs(config, ['gc', 'sling', agent, id, '--json']), config.path));
      } catch (err) {
        throw cityUnreachable(err);
      }
      const parsed = extractJson(stdout, `gc sling ${agent} ${id}`) as { ok?: boolean; routed?: boolean; success?: boolean };
      if (parsed.ok !== true && parsed.success !== true) {
        throw new BackendError('bad-output', `gc sling ${agent} ${id} did not confirm routing: ${stdout.trim()}`);
      }
    },
  };
}

/**
 * The production `SessionController` (cityBridge.ts): `POST .../session/{id}/stop` and
 * `.../session/{id}/close` on the city's supervisor, reusing `gasCityClient.ts`'s `gcFetch` (the
 * CSRF header, the `city-unreachable`/`bad-output` split) -- the session id is already known to the
 * caller (read off `C`'s own metadata), unlike `GasCitySessionControl` (`gasCitySessionControl.ts`),
 * which looks a session up by its active bead id instead and has no `close`.
 */
export function createGasCitySessionController(config: CityConfig, cityName: string, fetchImpl: GasCityFetch = fetch): SessionController {
  return {
    async stop(sessionId: string): Promise<void> {
      assertOk(await gcFetch(fetchImpl, sessionUrl(config, cityName, sessionId, '/stop'), 'POST'), `stop session ${sessionId}`);
    },
    async close(sessionId: string): Promise<void> {
      assertOk(await gcFetch(fetchImpl, sessionUrl(config, cityName, sessionId, '/close'), 'POST'), `close session ${sessionId}`);
    },
    async message(sessionId: string, text: string): Promise<void> {
      assertOk(await gcFetch(fetchImpl, sessionUrl(config, cityName, sessionId, '/messages'), 'POST', { message: text }), `message session ${sessionId}`);
    },
  };
}
