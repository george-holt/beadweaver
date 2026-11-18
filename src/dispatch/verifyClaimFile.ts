/**
 * The verify claim as a machine-local lease file (bw-akqa, docs/design/data-placement.md `coordination`).
 *
 * `verify_claim` (bw-xncg.2) only stops two VS Code windows on one machine from verifying the same bead twice, yet as a
 * bead metadata key it was the most-written one (3,760 of 15,619 recorded updates), each a Dolt commit. It now lives in
 * `<beads dir>/bw-coord/verify-<bead id>.json` -- JSON `{ "window": <window id>, "at": <ISO> }` -- written before a
 * verify starts, rewritten while it runs and removed when it ends. The directory is git-ignored (`.beads/.gitignore`),
 * so it is never committed or synced. Every function here is best-effort: a claim that cannot be written or read only
 * risks a duplicate verify, never the verify itself.
 */

import * as fs from 'fs';
import * as path from 'path';
import { beadsDirOf } from '../backend/localEvents';

/** The directory under the beads dir that holds machine-local leases. */
export const CLAIM_DIR_NAME = 'bw-coord';

export interface ParsedVerifyClaim {
  window: string;
  atMs: number;
}

/** `<beads dir>/bw-coord/verify-<id>.json` for the repo at `root` (a worktree's `redirect` is followed). */
export function verifyClaimFile(root: string, id: string): string {
  return path.join(beadsDirOf(root), CLAIM_DIR_NAME, `verify-${id}.json`);
}

/** Parses a claim's text; undefined when it is malformed (not JSON, no window, no readable time). */
export function parseVerifyClaim(raw: string): ParsedVerifyClaim | undefined {
  let c: { window?: unknown; at?: unknown } | null;
  try {
    c = JSON.parse(raw) as { window?: unknown; at?: unknown } | null;
  } catch {
    return undefined;
  }
  const atMs = typeof c?.at === 'string' ? Date.parse(c.at) : Number.NaN;
  return typeof c?.window === 'string' && c.window !== '' && !Number.isNaN(atMs) ? { window: c.window, atMs } : undefined;
}

/** Bead `id`'s claim; undefined when there is none or it is unreadable. */
export function readVerifyClaim(root: string, id: string): ParsedVerifyClaim | undefined {
  try {
    return parseVerifyClaim(fs.readFileSync(verifyClaimFile(root, id), 'utf8'));
  } catch {
    return undefined;
  }
}

/** Writes (or refreshes) the claim. Never throws. */
export function writeVerifyClaim(root: string, id: string, window: string, atMs: number): void {
  try {
    const file = verifyClaimFile(root, id);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ window, at: new Date(atMs).toISOString() }), 'utf8');
  } catch {
    // Best-effort: see the file header.
  }
}

/** Removes the claim, but only while `window` still holds it (another window may have taken a stale one over). Never throws. */
export function removeVerifyClaim(root: string, id: string, window: string): void {
  try {
    if (readVerifyClaim(root, id)?.window === window) {
      fs.rmSync(verifyClaimFile(root, id), { force: true });
    }
  } catch {
    // Best-effort.
  }
}
