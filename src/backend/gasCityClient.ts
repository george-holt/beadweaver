import { BackendError } from './types';
import { CityConfig, supervisorUrl } from './cityStore';

/** The header every Gas City mutation needs, any non-empty value (docs/spikes/gas-integration-surfaces.md:25-26). */
const CSRF_HEADER = 'X-GC-Request';

/** Injectable so tests run against a recorded fixture instead of a live supervisor; defaults to the real global `fetch`. */
export type GasCityFetch = typeof fetch;

/** `<supervisor>/v0/city/<cityName>/sessions` (`GET`, `POST` to create -- only `GET` is used here). */
export function sessionsUrl(config: CityConfig, cityName: string): string {
  return `${supervisorUrl(config)}/v0/city/${encodeURIComponent(cityName)}/sessions`;
}

/** `<supervisor>/v0/city/<cityName>/session/<sessionId><suffix>` (singular `session`, docs/spikes/gas-integration-surfaces.md:28-29). */
export function sessionUrl(config: CityConfig, cityName: string, sessionId: string, suffix: string): string {
  return `${supervisorUrl(config)}/v0/city/${encodeURIComponent(cityName)}/session/${encodeURIComponent(sessionId)}${suffix}`;
}

export interface GasCityResponse {
  status: number;
  body: unknown;
}

/** An RFC 9457 problem body, the shape every Gas City error uses (docs/spikes/gas-integration-surfaces.md:26,150,154). */
interface ProblemBody {
  code?: string;
  detail?: string;
  title?: string;
}

/**
 * One call against a city's supervisor: `GET` for a read, `POST` (with the CSRF header and a JSON
 * body) for a mutation. A `fetchImpl` failure (the supervisor or `wsl.exe`'s loopback forwarding is
 * down) is `city-unreachable`; a non-JSON body is `bad-output`. The caller decides what a given
 * status code means for its own route -- this only gets the parsed body to them.
 */
export async function gcFetch(fetchImpl: GasCityFetch, url: string, method: 'GET' | 'POST', body?: unknown): Promise<GasCityResponse> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method,
      headers: method === 'POST' ? { 'content-type': 'application/json', [CSRF_HEADER]: 'bw' } : undefined,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    throw new BackendError('city-unreachable', `Gas City supervisor unreachable (${method} ${url}): ${(err as Error).message ?? String(err)}`);
  }
  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new BackendError('bad-output', `Gas City supervisor did not return JSON (${method} ${url}, status ${response.status})`);
  }
  return { status: response.status, body: parsed };
}

/** Throws `bad-output` for a non-2xx response, quoting the RFC 9457 problem body's `code`/`detail` when present. */
export function assertOk({ status, body }: GasCityResponse, what: string): void {
  if (status >= 200 && status < 300) {
    return;
  }
  const problem = body as ProblemBody;
  const detail = problem?.code ? `${problem.code}: ${problem.detail ?? problem.title ?? ''}`.trim() : JSON.stringify(body);
  throw new BackendError('bad-output', `${what} failed (status ${status}): ${detail}`);
}
