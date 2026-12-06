/**
 * Demo evidence for `[review]` acceptance criteria (docs/design/conventions.md#handoff-metadata): a user-facing
 * bead's own session leaves its recording or screenshots in `.beads/bw-media/<id>/` of the MAIN checkout, one folder
 * shared by every worktree, ignored by git (bw-vbsy.1). Nothing of the demo is committed, so it enters no history and
 * survives the worktree's removal. This finds that media so a viewer (the decision screen, the close-out bundle) never
 * has to wait on the recorder to show something. Beads demoed before bw-vbsy.1 have theirs committed under
 * `docs/demos/<id>/`; {@link demoMediaOf} falls back to that. No `vscode` import.
 */

import * as fs from 'fs';
import * as path from 'path';
import { formatEvent, parseEvent } from './events';

const MEDIA_EXTENSIONS = new Set(['.mp4', '.png', '.gif']);

/** The machine-local media folder, relative to the main checkout (docs/design/data-placement.md). */
export const BW_MEDIA_DIR = '.beads/bw-media';

/** The pre-bw-vbsy.1 home of a bead's demo, committed on its branch; still read for beads demoed before the move. */
export const LEGACY_DEMO_DIR = 'docs/demos';

/** The repo-relative folder of one bead's demo: `.beads/bw-media/<id>`, forward-slashed. */
export const demoRelDir = (id: string): string => `${BW_MEDIA_DIR}/${id}`;

/** Whether `name` is a media file a demo folder is searched for (bw-axzc.2: the main-ref reader filters with it too). */
export function isDemoMedia(name: string): boolean {
  return MEDIA_EXTENSIONS.has(path.extname(name).toLowerCase());
}

/**
 * The main checkout a path belongs to. A bead worktree sits at `<main>/.beads/worktrees/<id>` (the layout the kit
 * creates, kit/hooks/lib/git-workspace.js), so the main checkout is what precedes `/.beads/worktrees/`; any other
 * path is taken to be a main checkout already. Pure string work: no git process (bw-qmry).
 */
export function mainCheckoutOf(dir: string): string {
  const slashed = dir.replace(/\\/g, '/');
  const at = slashed.toLowerCase().indexOf('/.beads/worktrees/');
  return at < 0 ? dir : dir.slice(0, at);
}

/** The absolute folder of bead `id`'s demo, shared by every worktree of the checkout `dir` is (or is inside). */
export function demoDirOf(dir: string, id: string): string {
  return path.join(mainCheckoutOf(dir), ...BW_MEDIA_DIR.split('/'), id);
}

/**
 * Media files (mp4, png, gif) of bead `id`'s demo, found recursively (a demo commonly nests its screenshots under a
 * `screenshots/` or `frames/` subdirectory) and returned as paths relative to the demo folder, forward-slashed and
 * sorted. `dir` is any worktree or the main checkout. The shared folder wins; a bead with nothing there but a committed
 * `docs/demos/<id>/` in `dir` shows that one. Empty when neither exists -- a bead with no demo evidence, not an error.
 */
export function demoMediaOf(dir: string, id: string): string[] {
  const shared = sharedDemoMediaOf(dir, id);
  if (shared.length > 0) {
    return shared;
  }
  const legacy: string[] = [];
  collectMedia(path.join(dir, ...LEGACY_DEMO_DIR.split('/'), id), '', legacy);
  return legacy.sort();
}

/** Only the shared `.beads/bw-media/<id>/` folder's media (no legacy fallback), relative to it, sorted. */
export function sharedDemoMediaOf(dir: string, id: string): string[] {
  const found: string[] = [];
  collectMedia(demoDirOf(dir, id), '', found);
  return found.sort();
}

/** The `step` event (journal) that records a bead's media was pruned by age; display only. */
export const PRUNED_STEP = 'demo-media-pruned';

/** The event to journal for bead `id`'s pruned media (`appendLocalEvent(root, id, text)`). */
export const prunedEventText = (maxAgeDays: number, at: string): string =>
  formatEvent({ kind: 'step', step: PRUNED_STEP, edge: 'ended', outcome: 'removed', detail: `older than ${maxAgeDays} days` }, at);

/** Whether a bead's journal texts record that its demo media was pruned by age. */
export const mediaWasPruned = (texts: readonly string[]): boolean =>
  texts.some((t) => {
    const e = parseEvent(t);
    return e?.kind === 'step' && e.step === PRUNED_STEP;
  });

const DAY_MS = 86_400_000;

/** The newest modification time (ms) of anything under `dir`, the folder itself included; 0 when unreadable. */
function newestMtime(dir: string): number {
  let newest = 0;
  try {
    newest = fs.statSync(dir).mtimeMs;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const child = path.join(dir, entry.name);
      newest = Math.max(newest, entry.isDirectory() ? newestMtime(child) : fs.statSync(child).mtimeMs);
    }
  } catch {
    // a file vanished mid-walk: what was seen stands
  }
  return newest;
}

export interface PruneDemoMediaOptions {
  /** Maximum age in days; unset, 0 or negative removes nothing. */
  maxAgeDays: number | undefined;
  /** The clock, ms since the epoch. */
  now: number;
  /** Whether bead `id` is still open or waiting on the user, so its media is kept whatever its age. */
  isLive: (id: string) => boolean;
}

/**
 * Removes the folders under `<main checkout>/.beads/bw-media/` whose newest file is older than `maxAgeDays`, except a
 * bead that is still live (bw-vbsy.3). Returns the ids removed, sorted, so the caller can journal them. A folder that
 * cannot be removed is left and not reported. `dir` is any worktree or the main checkout.
 */
export function pruneDemoMedia(dir: string, opts: PruneDemoMediaOptions): string[] {
  const { maxAgeDays, now, isLive } = opts;
  if (maxAgeDays === undefined || !Number.isFinite(maxAgeDays) || maxAgeDays <= 0) {
    return [];
  }
  const root = path.join(mainCheckoutOf(dir), ...BW_MEDIA_DIR.split('/'));
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || isLive(entry.name)) {
      continue;
    }
    const folder = path.join(root, entry.name);
    if (now - newestMtime(folder) <= maxAgeDays * DAY_MS) {
      continue;
    }
    try {
      fs.rmSync(folder, { recursive: true, force: true });
      removed.push(entry.name);
    } catch {
      // left in place; the next pass tries again
    }
  }
  return removed.sort();
}

function collectMedia(dir: string, relPrefix: string, found: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return; // no such directory: no demo evidence
  }
  for (const entry of entries) {
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      collectMedia(path.join(dir, entry.name), rel, found);
    } else if (entry.isFile() && MEDIA_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      found.push(rel);
    }
  }
}
