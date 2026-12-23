/**
 * Changes outside a session's worktree (bw-dhns.1, docs/design/conventions.md "Changes outside the worktree"): the
 * typed face of kit/hooks/lib/outside-changes.js, which bd-claim.js and the escape suite use as it is.
 */

/** What a session's baseline shows was written outside its worktree, and who else could have written it (the user always could). */
export interface OutsideChanges {
  /** When the baseline was recorded (ISO). */
  since: string;
  /** Absolute paths; a folder ends in '/'. */
  paths: string[];
  /** The other beads whose sessions ran meanwhile. */
  others: string[];
}

/** Where the machine keeps things. */
export interface OutsidePlaces {
  home: string;
  claudeDir: string;
  beadweaverHome: string;
}

interface Kit {
  recordBaseline(opts: OutsidePlaces & { bead: string; worktree: string; session?: string; keep?: boolean }): Promise<void>;
  outsideChanges(opts: OutsidePlaces & { bead: string; worktree: string; isLive?: (bead: string, session?: string) => boolean }): Promise<OutsideChanges | undefined>;
}

export const outsideKit = require('../../kit/hooks/lib/outside-changes.js') as Kit;
