/**
 * Why a call failed, in one word (bw-xydt, epic bw-drwg). `reasonOf(err)` is the reason code a failed span
 * records as `error.type` (the OpenTelemetry semantic convention) and a failed latency sample records as
 * `reasonCode`, beside its free-text `reason`, which stays local.
 *
 * Mapping: a BackendError is its `kind` (command-failed, bd-missing, ...); an execFile error is its string
 * `code` (ENOENT, ...) or `exit-<n>` for a numeric exit code; the typed errors that carry a readonly
 * `reasonCode` (CityNotConfiguredError, BranchCheckedOutError, CleanupTerminalError) are that code; anything
 * else is `unknown`. The typed errors are read through that property rather than imported, so this module
 * stays free of the backend and dispatch layers.
 */

import { BackendError } from '../backend/types';

export const UNKNOWN_REASON = 'unknown';

export function reasonOf(err: unknown): string {
  if (err instanceof BackendError) {
    return err.kind;
  }
  if (typeof err !== 'object' || err === null) {
    return UNKNOWN_REASON;
  }
  const { reasonCode, code } = err as { reasonCode?: unknown; code?: unknown };
  if (typeof reasonCode === 'string' && reasonCode !== '') {
    return reasonCode;
  }
  if (typeof code === 'string' && code !== '') {
    return code;
  }
  if (typeof code === 'number' && Number.isInteger(code)) {
    return `exit-${code}`;
  }
  return UNKNOWN_REASON;
}
