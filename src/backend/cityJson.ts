import { BackendError } from './types';

/**
 * Skips to the first `[`/`{`: `gc bd show`/`gc bd list --json` sometimes print one non-JSON line
 * before the JSON (e.g. "gc bd: answering from the city store") -- confirmed against a real
 * scratch city, not reproduced on every call (bw-pfyt). Shared by `gasCityWriter.ts` and
 * `cityStore.ts` so the skip-to-JSON behaviour has one implementation.
 */
export function extractJson(stdout: string, what: string): unknown {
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
