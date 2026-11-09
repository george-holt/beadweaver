/**
 * The Launch gate (bw-uvke.12): whether a bead may start. Pure of `vscode`; reads only through `effectiveGates`.
 *
 * - `automatic` (the default) holds nothing.
 * - `human-before` holds the bead until `gate_approval {gate: "launch", by, at}` is on it.
 * - `sampled` (1 in N) holds the beads a stable pick of their id selects, until approved. The pick is a hash of
 *   the id, so a bead is held or not the same way every time it is asked.
 * - `human-after` at launch is refused by the schema (`modeProblem` in policy.ts), so it never reaches here.
 */

import type { Issue } from '../backend/types';
import { footprintOf } from '../dispatch/footprintSource';
import { readRawLayersAsync, type ReadSettingsInput } from '../settings/settingsLayers';
import type { ResolvedGate } from './policy';
import { effectiveGates } from './readPolicy';

/** The waiting reason a bead held for launch approval shows under Waiting on you. */
export const LAUNCH_APPROVAL = 'launch-approval';
/** The bead metadata key an approval is written to. */
export const META_GATE_APPROVAL = 'gate_approval';

export interface GateApproval {
  gate: string;
  by: string;
  at: string;
}

export interface LaunchHold {
  reason: typeof LAUNCH_APPROVAL;
  /** Why it is held, in words. */
  message: string;
}

/** The `gate_approval` on `bead` for `gate`, if it carries a human `by` and a parseable `at`; else undefined. */
export function gateApprovalOf(bead: Pick<Issue, 'metadata'> | undefined, gate: string): GateApproval | undefined {
  let raw = bead?.metadata?.[META_GATE_APPROVAL];
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw) as unknown; } catch { return undefined; }
  }
  const list = Array.isArray(raw) ? raw : [raw];
  for (const v of list) {
    if (typeof v !== 'object' || v === null) { continue; }
    const r = v as Record<string, unknown>;
    if (r.gate === gate && typeof r.by === 'string' && r.by.trim() !== '' && typeof r.at === 'string' && !Number.isNaN(Date.parse(r.at))) {
      return { gate, by: r.by, at: r.at };
    }
  }
  return undefined;
}

/** True for about 1 in `n` ids, the same answer every time (FNV-1a over the id). */
export function stablePick(id: string, n: number): boolean {
  if (n <= 1) { return true; }
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % n === 0;
}

/** Why `bead` is held at the Launch gate under `gate`, or undefined when it may start. */
export function launchHoldOf(bead: Pick<Issue, 'id' | 'metadata'>, gate: ResolvedGate): LaunchHold | undefined {
  const needs = gate.entries.find((e) => e.mode === 'human-before' || (e.mode === 'sampled' && stablePick(bead.id, e.sample ?? 1)));
  if (!needs || gateApprovalOf(bead, 'launch')) { return undefined; }
  const message = needs.mode === 'sampled' ? `launch approval needed (picked by sampling, 1 in ${needs.sample})` : 'launch approval needed before it starts';
  return { reason: LAUNCH_APPROVAL, message };
}

/**
 * The hold function `checkEligibility` takes: for each bead, the effective launch gate over the settings layers and
 * the bead's footprint (the declared one; the measured diff does not exist before launch).
 */
export function launchHoldReader(source: ReadSettingsInput): (bead: Issue) => LaunchHold | undefined {
  return (bead) => launchHoldOf(bead, effectiveGates(source, bead, footprintOf(bead)).policy.launch);
}

/**
 * `launchHoldReader` for the extension host (bw-btnm): the settings layers are read once, asynchronously, and every
 * bead is then judged over those layers with no further read -- one `git show` per refresh, not per ready bead.
 */
export async function launchHoldReaderAsync(source: ReadSettingsInput): Promise<(bead: Issue) => LaunchHold | undefined> {
  return launchHoldReader({ ...source, layers: await readRawLayersAsync(source) });
}
