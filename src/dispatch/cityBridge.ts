/**
 * Gas City bridge writes (docs/design/gas-city-bridge.md §§2 and 4): `U` (the user's bead, canonical for
 * spec and terminal state) and `C` (the city's disposable work-order bead) are copied once and linked both
 * ways, never mirrored or shared (§1). This module is the writer: sling creates `C` and stamps the pointer,
 * cancel/abandon drive the city, a closed `C` with a handoff copies back onto `U`, and orphan recovery is a
 * pure, re-runnable function of both beads' current state (§4, "level-triggered like reconcile.ts"). No I/O:
 * `CityWriter`/`SessionController`/the user backend are injected; a later bead wires the real adapters
 * (`CityStore`'s write side, the supervisor HTTP client).
 */

import { BackendError, CreateIssueInput, Interaction, InteractionResponse, Issue, IssueBackend } from '../backend/types';
import { CityConfig } from '../backend/cityStore';
import { GasCityFetch } from '../backend/gasCityClient';
import { fetchPending, respond as respondToInteraction } from '../backend/gasCityInteraction';
import { HANDOFF_KEYS, LABEL_QUEUED, META_HANDOFF_AT } from './conventions';

/** On `U`: points at its current city work order. */
export const META_GAS_CITY_BEAD = 'gas_city_bead';
/** On `C`: points back at the `U` it was copied from. */
export const META_BW_ORIGIN = 'bw_origin';
/** On `C`: the city's own outcome vocabulary (shipped/no-op/blocked/abandoned), distinct from the handoff's own `outcome` key. */
export const META_WORK_OUTCOME = 'gc.work_outcome';
/** On `C`: the session the city routed the work to, read to drive cancel/abandon (`gc.session_id`, confirmed against a real scratch city -- not `session_id`). */
export const META_CITY_SESSION_ID = 'gc.session_id';

export const WORK_OUTCOME_ABANDONED = 'abandoned';
/** `gc.work_outcome` values that trigger the return copy (design doc §2's table row). */
const WORK_OUTCOMES_TO_COPY: ReadonlySet<string> = new Set(['shipped', 'no-op']);

/** The handoff keys the return copy moves from `C` to `U`: the existing Lite handoff keys plus `handoff_at`. */
export const HANDOFF_COPY_KEYS: readonly string[] = [...HANDOFF_KEYS, META_HANDOFF_AT];

/** Title/description/acceptance-criteria, copied once at sling time (§1's table, "snapshot"). */
export interface CitySnapshot {
  title: string;
  description?: string;
  acceptanceCriteria?: string;
}

export function citySnapshotOf(u: Pick<Issue, 'title' | 'description' | 'acceptanceCriteria'>): CitySnapshot {
  return { title: u.title, description: u.description, acceptanceCriteria: u.acceptanceCriteria };
}

/** The city-store write surface the bridge needs; a later bead wires this to `CityStore`'s `wsl.exe gc bd`/supervisor calls. */
export type CityWriter = Pick<IssueBackend, 'show' | 'setMetadata' | 'close'> & {
  create(input: CreateIssueInput): Promise<Issue>;
  /** `gc sling <agent> <id>` (§2's table). */
  sling(id: string, agent: string): Promise<void>;
};

/** The user-store write surface the bridge needs. */
export type BridgeUserBackend = Pick<IssueBackend, 'show' | 'setMetadata'>;

/** Drives a city session directly from Windows (bw-rgyq): soft cancel is `stop`; abandon closes the session outright. */
export interface SessionController {
  /** `POST .../session/{id}/stop` -- the only soft cancel the cockpit offers (§2). */
  stop(sessionId: string): Promise<void>;
  /** Closes the session outright, the first step of the abandon sequence (§2, §4). */
  close(sessionId: string): Promise<void>;
  /** `POST .../session/{id}/messages` (bw-hs8.15, §2's "answer / nudge" row): types `text` into the session, the same call for both a mid-session nudge and resuming a needs-input bead with an answer. */
  message(sessionId: string, text: string): Promise<void>;
}

export interface BridgeDeps {
  city: CityWriter;
  user: BridgeUserBackend;
  session: SessionController;
}

function metaString(meta: Record<string, unknown> | undefined, key: string): string | undefined {
  const v = meta?.[key];
  return typeof v === 'string' && v !== '' ? v : undefined;
}

/** `bd`'s own metadata values are JSON-decoded (bdBackend.ts): a non-string value round-trips through `setMetadata` as JSON text. */
function metadataValueToString(v: unknown): string {
  return typeof v === 'string' ? v : JSON.stringify(v);
}

/**
 * Soft cancel (§2): `stop` only. Does not touch `C` or `U` -- Gas City leaves the session and the bead
 * alone, so cancel does too (the "why stop is the only soft cancel" note).
 */
export async function cancelCity(sessionId: string, deps: Pick<BridgeDeps, 'session'>): Promise<void> {
  await deps.session.stop(sessionId);
}

/**
 * The abandon sequence (§2's table, §4's "`U` closed ... while `C` runs" row): close the session, set
 * `gc.work_outcome=abandoned`, close `C`. `sessionId` is undefined for a `C` that was never claimed.
 */
export async function abandonCity(cId: string, sessionId: string | undefined, deps: Pick<BridgeDeps, 'city' | 'session'>): Promise<void> {
  if (sessionId !== undefined) {
    await deps.session.close(sessionId);
  }
  await deps.city.setMetadata(cId, META_WORK_OUTCOME, WORK_OUTCOME_ABANDONED);
  await deps.city.close(cId, 'abandoned: superseded or the user bead was closed, deferred or set aside');
}

/**
 * Sling `u` (§1, §2, §4's last row): if `u` already points at a `C` that is not closed, the pointer is
 * single-valued, so the prior `C` is abandoned first (read, then the abandon sequence). Then a fresh `C` is
 * created with the snapshot and `bw_origin`, `gc sling` is called, and `gas_city_bead` is stamped on `u`.
 * Reads `u` back and throws on a mismatch, matching every other write in this codebase.
 */
export async function slingToCity(u: Issue, agent: string, deps: BridgeDeps): Promise<{ cId: string }> {
  const priorId = metaString(u.metadata, META_GAS_CITY_BEAD);
  if (priorId !== undefined) {
    const prior = await deps.city.show(priorId);
    if (prior.status !== 'closed') {
      await abandonCity(priorId, metaString(prior.metadata, META_CITY_SESSION_ID), deps);
    }
  }

  const snapshot = citySnapshotOf(u);
  const created = await deps.city.create({ ...snapshot, issueType: 'task', priority: u.priority });
  await deps.city.setMetadata(created.id, META_BW_ORIGIN, u.id);
  const cAfter = await deps.city.show(created.id);
  if (metaString(cAfter.metadata, META_BW_ORIGIN) !== u.id) {
    throw new BackendError('bad-output', `${created.id} does not record bw_origin=${u.id} when read back after sling`);
  }
  await deps.city.sling(created.id, agent);

  await deps.user.setMetadata(u.id, META_GAS_CITY_BEAD, created.id);
  const uAfter = await deps.user.show(u.id);
  if (metaString(uAfter.metadata, META_GAS_CITY_BEAD) !== created.id) {
    throw new BackendError('bad-output', `${u.id} does not record gas_city_bead=${created.id} when read back after sling`);
  }
  return { cId: created.id };
}

/** Whether a closed `C` is ready for the return copy (§2's table row): a copyable outcome, and at least one handoff key present. */
export function shouldCopyHandoff(c: Pick<Issue, 'status' | 'metadata'>): boolean {
  if (c.status !== 'closed') {
    return false;
  }
  const outcome = metaString(c.metadata, META_WORK_OUTCOME);
  if (outcome === undefined || !WORK_OUTCOMES_TO_COPY.has(outcome)) {
    return false;
  }
  return HANDOFF_COPY_KEYS.some((k) => c.metadata?.[k] !== undefined);
}

/**
 * The return copy (§2, "The return copy"): copy exactly the handoff keys present on `c` onto `u`, nothing
 * else -- never a label, never `u`'s status, never anything on `main`. Reads `u` back and throws on a
 * mismatch. Callers check {@link shouldCopyHandoff} first; this function only does the copy.
 */
export async function returnHandoff(c: Pick<Issue, 'id' | 'metadata'>, u: Pick<Issue, 'id'>, user: BridgeUserBackend): Promise<void> {
  const toCopy = HANDOFF_COPY_KEYS.filter((key) => c.metadata?.[key] !== undefined);
  for (const key of toCopy) {
    await user.setMetadata(u.id, key, metadataValueToString(c.metadata![key]));
  }
  const after = await user.show(u.id);
  const missing = toCopy.filter((key) => after.metadata?.[key] === undefined);
  if (missing.length > 0) {
    throw new BackendError('bad-output', `${u.id} is missing ${missing.join(', ')} when read back after the return copy from ${c.id}`);
  }
}

/** One orphan `C`'s fate: adopted by a matching `U` (the crash-recovery pointer write), or closed abandoned (no match). */
export type OrphanDecision = { cId: string; action: 'adopt'; uId: string } | { cId: string; action: 'abandon' };

/**
 * Crash recovery (§4, "crash between creating `C` and writing `gas_city_bead`"): an orphan is an open `C`
 * with `bw_origin` set that no `U` points back at (via `gas_city_bead`). It is adopted when its `bw_origin`
 * names a `dispatch-queued` `U` with no pointer yet (the bridge crashed after creating `C` but before
 * stamping the pointer); otherwise it is closed abandoned (§4, "else closed abandoned", mirrored in the
 * bead's own acceptance criteria). Pure: gathering `cityBeads`/`userBeads` and applying the result are the
 * caller's job, so this is safe to re-run on every pass like `reconcileBead`.
 */
export function reconcileOrphanCityBeads(
  cityBeads: readonly Pick<Issue, 'id' | 'status' | 'metadata'>[],
  userBeads: readonly Pick<Issue, 'id' | 'labels' | 'metadata'>[],
): OrphanDecision[] {
  const pointedAt = new Set(userBeads.map((u) => metaString(u.metadata, META_GAS_CITY_BEAD)).filter((v): v is string => v !== undefined));
  const claimed = new Set<string>();
  const decisions: OrphanDecision[] = [];
  for (const c of cityBeads) {
    if (c.status === 'closed' || pointedAt.has(c.id)) {
      continue;
    }
    const origin = metaString(c.metadata, META_BW_ORIGIN);
    if (origin === undefined) {
      continue;
    }
    const match = userBeads.find(
      (u) => u.id === origin && !claimed.has(u.id) && (u.labels ?? []).includes(LABEL_QUEUED) && metaString(u.metadata, META_GAS_CITY_BEAD) === undefined,
    );
    if (match !== undefined) {
      claimed.add(match.id);
      decisions.push({ cId: c.id, action: 'adopt', uId: match.id });
    } else {
      decisions.push({ cId: c.id, action: 'abandon' });
    }
  }
  return decisions;
}

/** Applies {@link reconcileOrphanCityBeads}'s decisions: stamps the pointer for an adoption, runs the abandon sequence otherwise. */
export async function applyOrphanDecisions(decisions: readonly OrphanDecision[], deps: BridgeDeps): Promise<void> {
  for (const d of decisions) {
    if (d.action === 'adopt') {
      await deps.user.setMetadata(d.uId, META_GAS_CITY_BEAD, d.cId);
      const after = await deps.user.show(d.uId);
      if (metaString(after.metadata, META_GAS_CITY_BEAD) !== d.cId) {
        throw new BackendError('bad-output', `${d.uId} does not record gas_city_bead=${d.cId} when read back after adopting the orphan`);
      }
    } else {
      const c = await deps.city.show(d.cId);
      await abandonCity(d.cId, metaString(c.metadata, META_CITY_SESSION_ID), deps);
    }
  }
}

/**
 * Which launcher a verb goes through, given the backend chosen right now (bw-hs8.6's per-bead
 * record, or the live setting at sling time): `gasCity` routes through `city`, anything else keeps
 * the existing (today, Lite) path in `lite` untouched (bw-hs8.13 AC1). A thin, pure dispatch -- the
 * two thunks are the only I/O -- so extension.ts's own backend-specific wiring is unit-testable
 * without a `vscode` import.
 */
export async function routeByBackend<T>(backend: string, opts: { lite: () => Promise<T>; city: () => Promise<T> }): Promise<T> {
  return backend === 'gasCity' ? opts.city() : opts.lite();
}

/** Addressable-`addLabel` plus the bridge's own deps: what {@link gasCitySling} needs. */
export type GasCitySlingDeps = BridgeDeps & { addLabel: (id: string, label: string) => Promise<void> };

/**
 * Sling to the city (bw-hs8.13, §2): `dispatch-queued` first -- before {@link slingToCity} creates
 * `C` -- so a crash between creating `C` and stamping `gas_city_bead` still leaves `U` matching
 * {@link reconcileOrphanCityBeads}'s own precondition (a queued `U` with no pointer yet), the same
 * ordering the Lite launcher uses for its own label write.
 */
export async function gasCitySling(id: string, agent: string, deps: GasCitySlingDeps): Promise<{ cId: string }> {
  await deps.addLabel(id, LABEL_QUEUED);
  const u = await deps.user.show(id);
  return slingToCity(u, agent, deps);
}

export type GasCityStopResult = { stopped: true } | { stopped: false; reason: 'no-session'; message: string };

/**
 * Cancel (bw-hs8.13 AC3, §2's "soft cancel" row): resolves `U`'s current `C`, reads its session id
 * off {@link META_CITY_SESSION_ID}, and runs {@link cancelCity}. `no-session` covers both "never
 * slung to the city" (no {@link META_GAS_CITY_BEAD}) and "not claimed yet" (no session id on `C`).
 */
export async function gasCityCancel(u: Pick<Issue, 'metadata'>, deps: BridgeDeps): Promise<GasCityStopResult> {
  const cId = metaString(u.metadata, META_GAS_CITY_BEAD);
  if (cId === undefined) {
    return { stopped: false, reason: 'no-session', message: 'No city work order to stop (never started on the city)' };
  }
  const c = await deps.city.show(cId);
  const sessionId = metaString(c.metadata, META_CITY_SESSION_ID);
  if (sessionId === undefined) {
    return { stopped: false, reason: 'no-session', message: `${cId} has no live session to stop` };
  }
  await cancelCity(sessionId, deps);
  return { stopped: true };
}

export type GasCityMessageResult = { sent: true } | { sent: false; reason: 'no-session'; message: string };

/**
 * Nudge/answer (bw-hs8.15, §2's "answer / nudge" row): resolves `U`'s current `C` and its live session
 * the same way {@link gasCityCancel} does (`gc.session_id`), then types `text` into it. Confirmed against
 * a real scratch city that this is the key the supervisor's `/messages` route needs -- a session's own
 * `active_bead` field (what `backend/gasCitySessionControl.ts`'s class assumed) is never populated live.
 * `no-session` covers the same two cases as `gasCityCancel`'s.
 */
export async function gasCityMessage(u: Pick<Issue, 'metadata'>, text: string, deps: BridgeDeps): Promise<GasCityMessageResult> {
  const cId = metaString(u.metadata, META_GAS_CITY_BEAD);
  if (cId === undefined) {
    return { sent: false, reason: 'no-session', message: 'No city work order to nudge (never started on the city)' };
  }
  const c = await deps.city.show(cId);
  const sessionId = metaString(c.metadata, META_CITY_SESSION_ID);
  if (sessionId === undefined) {
    return { sent: false, reason: 'no-session', message: `${cId} has no live session to nudge` };
  }
  await deps.session.message(sessionId, text);
  return { sent: true };
}

/**
 * Abandon (bw-hs8.13 AC3, §4's "`U` closed, deferred or set aside while `C` runs" row): a no-op when
 * `U` has no `C`, or `C` is already closed -- nothing left to abandon. Otherwise runs
 * {@link abandonCity}, whose own `sessionId` may be undefined for a `C` that was never claimed.
 */
export async function gasCityAbandon(u: Pick<Issue, 'metadata'>, deps: BridgeDeps): Promise<void> {
  const cId = metaString(u.metadata, META_GAS_CITY_BEAD);
  if (cId === undefined) {
    return;
  }
  const c = await deps.city.show(cId);
  if (c.status === 'closed') {
    return;
  }
  await abandonCity(cId, metaString(c.metadata, META_CITY_SESSION_ID), deps);
}

/** One held `U` worth polling for a pending interaction (bw-hs8.15 AC2): its own id, and its current `C`'s. */
export interface CityAskTarget {
  beadId: string;
  cId: string;
}

/**
 * Which held `U`s to poll (bw-hs8.15 AC2): a not-closed bead with a {@link META_GAS_CITY_BEAD} pointer --
 * the same precondition {@link gasCityCancel}/{@link gasCityMessage} check, not `dispatch_backend` (which
 * may have changed since sling). Pure: the caller supplies the issue list it already has.
 */
export function cityAskTargets(issues: readonly Pick<Issue, 'id' | 'status' | 'metadata'>[]): CityAskTarget[] {
  const out: CityAskTarget[] = [];
  for (const u of issues) {
    if (u.status === 'closed') {
      continue;
    }
    const cId = metaString(u.metadata, META_GAS_CITY_BEAD);
    if (cId !== undefined) {
      out.push({ beadId: u.id, cId });
    }
  }
  return out;
}

/** A held `U` with a pending interaction, and the live session it came from. */
export interface PendingCityAsk extends CityAskTarget {
  sessionId: string;
  interaction: Interaction;
}

/**
 * Polls every held `U`'s city session for a pending interaction (bw-hs8.15 AC2; gas-integration-surfaces.md's
 * "Answer a pending prompt" row: `GET .../pending`, `POST .../respond`). Finds `C`'s live session the same
 * way {@link gasCityCancel} does (`gc.session_id`, confirmed against a real scratch city), not via
 * `backend/gasCitySessionControl.ts`'s `active_bead` matching (never populated live). A bead whose `C` has
 * no session yet, or whose read fails, is skipped for that pass, not an error -- a slow or down city never
 * throws out of {@link poll}.
 */
export class GasCityAskPoller {
  private readonly held = new Map<string, PendingCityAsk>();
  private readonly changed = new Set<() => void>();

  /** Called whenever the set of pending asks changes. Returns an unsubscribe. */
  onDidChange(cb: () => void): () => void {
    this.changed.add(cb);
    return () => this.changed.delete(cb);
  }

  pending(): PendingCityAsk[] {
    return [...this.held.values()];
  }

  /** One poll pass over `targets`. */
  async poll(targets: readonly CityAskTarget[], deps: Pick<BridgeDeps, 'city'>, config: CityConfig, cityName: string, fetchImpl: GasCityFetch = fetch): Promise<void> {
    const live = new Set(targets.map((t) => t.beadId));
    let changed = false;
    for (const beadId of [...this.held.keys()]) {
      if (!live.has(beadId)) {
        this.held.delete(beadId);
        changed = true;
      }
    }
    for (const t of targets) {
      let sessionId: string | undefined;
      try {
        const c = await deps.city.show(t.cId);
        sessionId = metaString(c.metadata, META_CITY_SESSION_ID);
      } catch {
        sessionId = undefined;
      }
      if (sessionId === undefined) {
        if (this.held.delete(t.beadId)) {
          changed = true;
        }
        continue;
      }
      let interaction: Interaction | undefined;
      try {
        interaction = await fetchPending(config, cityName, t.beadId, sessionId, fetchImpl);
      } catch {
        interaction = undefined;
      }
      const existing = this.held.get(t.beadId);
      if (!interaction) {
        if (existing) {
          this.held.delete(t.beadId);
          changed = true;
        }
        continue;
      }
      if (existing?.interaction.requestId !== interaction.requestId || existing.sessionId !== sessionId) {
        this.held.set(t.beadId, { beadId: t.beadId, cId: t.cId, sessionId, interaction });
        changed = true;
      }
    }
    if (changed) {
      this.fire();
    }
  }

  /**
   * Takes the held ask for `beadId` if `requestId` still matches it (bw-hs8.15): removes it and fires,
   * `undefined` otherwise (already answered, or gone) -- the same all-or-nothing contract
   * `PermissionBroker.answer` gives Lite's asks. The caller sends the actual `respond` call; this only
   * guards against answering a stale or already-gone interaction twice.
   */
  take(beadId: string, requestId: string): PendingCityAsk | undefined {
    const ask = this.held.get(beadId);
    if (!ask || ask.interaction.requestId !== requestId) {
      return undefined;
    }
    this.held.delete(beadId);
    this.fire();
    return ask;
  }

  private fire(): void {
    for (const cb of [...this.changed]) {
      cb();
    }
  }
}

/** Answers a held city ask (bw-hs8.15 AC2): `POST .../respond`. The caller (extension.ts) already took it off {@link GasCityAskPoller} via `take`. */
export async function answerCityAsk(ask: Pick<PendingCityAsk, 'sessionId' | 'interaction'>, response: InteractionResponse, config: CityConfig, cityName: string, fetchImpl: GasCityFetch = fetch): Promise<void> {
  await respondToInteraction(config, cityName, ask.sessionId, ask.interaction, response, fetchImpl);
}
