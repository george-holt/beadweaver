/**
 * The city join (docs/design/gas-city-bridge.md section 5 items 2-3): takes the city beads (`C`,
 * each pointing at a user bead `U` via its own `bw_origin` metadata) and exposes their facts as a
 * map keyed by `U`'s own id, for the dispatch model to attach to its row (`dispatch.ts`). Pure and
 * synchronous: it does no I/O of its own and knows nothing of `wsl.exe` or the supervisor, only the
 * already-read `Issue[]` and the two read timestamps (`CityStore`, bw-hs8.3, does the reading).
 */

import { Issue } from '../backend/types';

/** `C`'s own metadata key pointing back at the `U` bead it was created from (gas-city-bridge.md section 1). */
export const META_BW_ORIGIN = 'bw_origin';
/** `C`'s own metadata key for the worker's raw outcome (gas-integration-surfaces.md:178: "missing gc.work_outcome"). */
export const META_WORK_OUTCOME = 'gc.work_outcome';
/** `C`'s own metadata key for when it was first claimed, kept across a reassignment (gas-lifecycle.md:39). */
export const META_CLAIMED_AT = 'gc.claimed_at';

/**
 * Which store's read is the older one, set only once the skew between the two exceeds the
 * configured threshold; a `C` newer than its `U` is the normal case and never sets this on its own
 * (gas-city-bridge.md section 5 item 3, "a C newer than its U is normal").
 */
export type StaleStore = 'user' | 'city';

/**
 * The fields the bridge exposes on a joined `U` row (gas-city-bridge.md section 5 item 2: "session
 * id, activity, claimed-at, outcome"). Deliberately carries no `id` (or anything else that could hold
 * a city id): "views keep seeing bw- ids only" is enforced by this type never having the field to
 * leak one through, not by a runtime check -- see the type-level assertion in the test file.
 */
export interface CityFacts {
  /** `C`'s own assignee once claimed: gas-city-bridge.md section 2's table, "in_progress, assignee is a session". */
  sessionId?: string;
  /** `C`'s own bd status (open/in_progress/closed): what the city side is currently doing with the work order. */
  activity?: string;
  claimedAt?: string;
  outcome?: string;
}

/** One `U` row's joined city facts, plus the per-store staleness flag (gas-city-bridge.md section 5 items 2-3). No `id`: see `CityFacts`. */
export interface CityJoinRow {
  facts: CityFacts;
  /** Set only when the configured skew threshold is exceeded; names the older of the two stores' reads. */
  stale?: StaleStore;
}

export interface CityJoinInput {
  /** Every bead read from the city store this pass (`CityStore.status()`), whether or not it carries `bw_origin`. */
  cityIssues: readonly Issue[];
  /** When the `U` store's own read was taken (epoch ms). */
  userReadAt: number;
  /** When `cityIssues` was read (epoch ms). */
  cityReadAt: number;
  /** A skew at or under this is tolerated and never reported (gas-city-bridge.md section 5 item 3). */
  staleAfterMs: number;
}

/** `DispatchPrefs.citySkewStaleMs`'s own default (dispatch.ts); kept here since that field is optional. */
export const DEFAULT_CITY_SKEW_STALE_MS = 5 * 60_000;

/**
 * Joins city beads onto their origin `U` id (gas-city-bridge.md section 5 items 2-3). Keyed by the
 * `U` id a `C` names in its own `bw_origin`, never by a city id. A `U` with no matching `C` has no
 * entry -- callers must not read that as "the city store is unreachable" (a separate, already-handled
 * condition: `BackendErrorKind`'s `city-unreachable`, bw-hs8.3).
 */
export function joinCityFacts(input: CityJoinInput): ReadonlyMap<string, CityJoinRow> {
  const skewMs = input.cityReadAt - input.userReadAt;
  const stale: StaleStore | undefined = Math.abs(skewMs) > input.staleAfterMs ? (skewMs < 0 ? 'city' : 'user') : undefined;

  // Two `C`s can name the same `U` only transiently (gas-city-bridge.md section 4, "two C for one U": the
  // older is closed as abandoned by the bridge's write side, a later bead) -- here, on the read side, the
  // more recently updated one wins, deterministically, regardless of array order.
  const byOrigin = new Map<string, Issue>();
  for (const c of input.cityIssues) {
    const origin = asText(c.metadata?.[META_BW_ORIGIN]);
    if (origin === undefined) {
      continue;
    }
    const existing = byOrigin.get(origin);
    if (!existing || newer(c, existing)) {
      byOrigin.set(origin, c);
    }
  }

  const result = new Map<string, CityJoinRow>();
  for (const [origin, c] of byOrigin) {
    result.set(origin, { facts: factsOf(c), ...(stale !== undefined ? { stale } : {}) });
  }
  return result;
}

function newer(a: Issue, b: Issue): boolean {
  const at = Date.parse(a.updatedAt ?? '');
  const bt = Date.parse(b.updatedAt ?? '');
  if (!Number.isNaN(at) && !Number.isNaN(bt) && at !== bt) {
    return at > bt;
  }
  return a.id > b.id;
}

function factsOf(c: Issue): CityFacts {
  return {
    sessionId: asText(c.assignee),
    activity: asText(c.status),
    claimedAt: asText(c.metadata?.[META_CLAIMED_AT]),
    outcome: asText(c.metadata?.[META_WORK_OUTCOME]),
  };
}

function asText(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}
