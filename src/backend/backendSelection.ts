/**
 * Explicit, per-project backend choice (docs/decisions.md#backend-choice-is-explicit-a-bead-finishes-on-the-backend-that-launched-it-2026-10-14-bw-nqdy):
 * which backend new beads sling to (`beadweaver.backend`), the per-bead record of which backend
 * launched it (it finishes there, regardless of a later setting change), and the one-shot "Gas City
 * is available" suggestion. Pure: no vscode import, and the only I/O is the `CityProbe` callers
 * inject, so this is unit-tested without a real city.
 */

import { CityConfig } from './cityStore';

export type BackendChoice = 'lite' | 'gasCity';

/** `beadweaver.backend`: `lite` (the default, and for any unrecognised value) or `gasCity`. */
export function readBackendSetting(read: (key: string) => unknown): BackendChoice {
  return read('backend') === 'gasCity' ? 'gasCity' : 'lite';
}

/** metadata key holding the backend that launched a bead; absent on a bead launched before this existed. */
export const META_DISPATCH_BACKEND = 'dispatch_backend';

/**
 * The backend a bead already launched on, from its own metadata (never the live setting): a switch
 * sends only the *next* dispatch elsewhere, so a running bead keeps what it started with. A bead
 * with no (or an unrecognised) record falls back to `fallback` -- `lite` for one launched before
 * this existed.
 */
export function beadBackend(metadata: Record<string, unknown> | undefined, fallback: BackendChoice = 'lite'): BackendChoice {
  const v = metadata?.[META_DISPATCH_BACKEND];
  return v === 'gasCity' ? 'gasCity' : v === 'lite' ? 'lite' : fallback;
}

/** Lite runs natively with no daemon to lose (bw-pswy); only `gasCity` can ever be the offline runner. */
export type RunnerState = 'ok' | 'runner-offline';

/** Whether `backend`'s runner is reachable right now decides the Runner offline state; `lite` is always `ok`. */
export function runnerStateFor(backend: BackendChoice, reachable: boolean): RunnerState {
  return backend === 'gasCity' && !reachable ? 'runner-offline' : 'ok';
}

/** One reachability check for a city's supervisor; callers decide how (e.g. `CityStore.status`). */
export type CityProbe = () => Promise<boolean>;

/** Runs `probe`; a throwing or rejecting probe counts as unreachable, not a crash (bw-hs8.6 AC5). */
export async function checkCityReachable(probe: CityProbe): Promise<boolean> {
  try {
    return await probe();
  } catch {
    return false;
  }
}

/** What {@link gasCitySlingGate} decided: the resolved `config` to sling with, or a refusal message. */
export type GasCitySlingGate = { ok: true; config: CityConfig } | { ok: false; message: string };

/**
 * The sling-time gate for `gasCity` (bw-hs8.17): names the fix, rather than only surfacing
 * whatever `gasCitySling`/the city writer eventually throws, for the two cases that are knowable
 * before any city write is attempted -- `config` is `undefined` (not configured: the extension's
 * own `gasCityConfig()` already turns `CityNotConfiguredError` into this) or its supervisor is not
 * reachable (`probe` rejects or resolves false). A later failure inside the sling attempt itself
 * (city reachable but the write fails) is still the caller's own `catch`, not this gate's job.
 */
export async function gasCitySlingGate(config: CityConfig | undefined, probe: (config: CityConfig) => Promise<boolean>): Promise<GasCitySlingGate> {
  if (!config) {
    return { ok: false, message: 'Gas City is not configured: set beadweaver.gasCity.path and beadweaver.gasCity.gcHome first.' };
  }
  const reachable = await checkCityReachable(() => probe(config));
  if (!reachable) {
    return {
      ok: false,
      message: `Gas City (beadweaver.gasCity.path: ${config.path}) is not reachable: start WSL and its supervisor, or switch beadweaver.backend to lite.`,
    };
  }
  return { ok: true, config };
}

/** Per-city memory of whether the last check saw it reachable, so a suggestion fires once per false -> true transition. */
export interface SuggestionState {
  lastReachable: Readonly<Record<string, boolean>>;
}

export const EMPTY_SUGGESTION_STATE: SuggestionState = { lastReachable: {} };

export interface SuggestionResult {
  state: SuggestionState;
  /** Show "Gas City <name> is available. Run new beads there?" (Switch / Not now) this check. */
  show: boolean;
}

/**
 * Whether to show the Gas City suggestion notice this check (docs/decisions.md, same entry):
 * only while `lite` is chosen, and only on a false -> true reachability transition for this city --
 * not repeated while it stays reachable, and never while `gasCity` is already chosen. Showing it
 * never changes `backend` itself; Switch is a separate, explicit action the caller applies.
 */
export function checkCitySuggestion(backend: BackendChoice, cityName: string, reachable: boolean, state: SuggestionState = EMPTY_SUGGESTION_STATE): SuggestionResult {
  const wasReachable = state.lastReachable[cityName] ?? false;
  const nextState: SuggestionState = { lastReachable: { ...state.lastReachable, [cityName]: reachable } };
  return { state: nextState, show: backend === 'lite' && reachable && !wasReachable };
}

/** `checkCitySuggestion`, driven by a probe: never throws, even if `probe` does (AC5). */
export async function pollCitySuggestion(backend: BackendChoice, cityName: string, probe: CityProbe, state: SuggestionState = EMPTY_SUGGESTION_STATE): Promise<SuggestionResult> {
  const reachable = await checkCityReachable(probe);
  return checkCitySuggestion(backend, cityName, reachable, state);
}
