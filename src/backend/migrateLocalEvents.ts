/**
 * One-shot move of the bw-event comments already in the Dolt store into the local per-bead log (bw-mmfm,
 * follow-up to bw-kszn; docs/design/conventions.md "Event log").
 *
 * bw-kszn routes new high-frequency events to `<beads dir>/bw-events/<id>.jsonl`; the ~22k written before it
 * still sit in Dolt and keep `.dolt` large. This copies them to the same files, verifies the copy by reading
 * the files back, and only then deletes exactly the copied comments from the store, so `comments(id)` returns
 * the same events before and after. Deleting is irreversible: nothing is deleted unless the copy verified,
 * and a dry run writes and deletes nothing. Rerunning is safe: a line already in the file is not added twice.
 *
 * Run it with the cockpit closed: it rewrites each bead's file in time order, and an event appended during
 * the rewrite would be lost.
 */

import * as fs from 'fs';
import * as path from 'path';
import { writer } from './journal';
import { isLocalEvent } from './localEvents';

/** One Dolt `comments` row, as `bd sql` returns it. */
export interface StoredComment {
  id: string;
  issue_id: string;
  text: string;
}

/** The only two things the migration needs from the store, so a test can stand in for Dolt. */
export interface MigrationStore {
  /** Every comment whose text starts with `bw-event ` (the migration classifies them itself). */
  eventComments(): Promise<StoredComment[]>;
  /** Deletes the comments with these ids. Called only after the copy verified. */
  deleteComments(ids: string[]): Promise<void>;
}

export interface BeadMigration {
  id: string;
  /** Local events found in the store for this bead. */
  found: number;
  /** Lines added to the file; `found - added` were already there. */
  added: number;
  /** Store comments deleted (0 in a dry run). */
  deleted: number;
}

export interface MigrationReport {
  dryRun: boolean;
  beads: BeadMigration[];
}

const PREFIX = 'bw-event ';

function atOf(line: string): string {
  try {
    const at = (JSON.parse(line.slice(PREFIX.length)) as { at?: unknown }).at;
    return typeof at === 'string' ? at : '';
  } catch {
    return '';
  }
}

function counts(lines: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of lines) {
    m.set(l, (m.get(l) ?? 0) + 1);
  }
  return m;
}

function readLines(file: string): string[] {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l !== '');
  } catch {
    return [];
  }
}

/** `beadsDir` is the resolved beads directory (see `beadsDirOf`). */
export async function migrateLocalEvents(
  beadsDir: string,
  store: MigrationStore,
  opts: { dryRun?: boolean } = {},
): Promise<MigrationReport> {
  const dryRun = opts.dryRun === true;
  const byBead = new Map<string, StoredComment[]>();
  for (const c of await store.eventComments()) {
    if (isLocalEvent(c.text)) {
      byBead.set(c.issue_id, [...(byBead.get(c.issue_id) ?? []), c]);
    }
  }

  const beads: BeadMigration[] = [];
  for (const [id, rows] of [...byBead].sort(([a], [b]) => a.localeCompare(b))) {
    const file = writer.eventFile(beadsDir, id);
    const existing = readLines(file);
    const have = counts(existing);
    const missing: string[] = [];
    for (const [text, need] of counts(rows.map((r) => r.text))) {
      for (let i = have.get(text) ?? 0; i < need; i++) {
        missing.push(text);
      }
    }
    const entry: BeadMigration = { id, found: rows.length, added: missing.length, deleted: 0 };
    beads.push(entry);
    if (dryRun) {
      continue;
    }

    if (missing.length > 0) {
      // Time order across the old and the new lines; a stable sort keeps equal instants in file order.
      const merged = [...existing, ...missing]
        .map((line, i) => ({ line, i, at: atOf(line) }))
        .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.i - b.i))
        .map((x) => x.line);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.migrating`;
      fs.writeFileSync(tmp, `${merged.join('\n')}\n`, 'utf8');
      fs.renameSync(tmp, file);
    }

    // Verify by reading the file back: every store comment must be there, as many times as the store held it.
    const after = counts(readLines(file));
    for (const [text, need] of counts(rows.map((r) => r.text))) {
      if ((after.get(text) ?? 0) < need) {
        throw new Error(`copy of ${id} did not verify (a line is missing from ${file}); nothing was deleted for it`);
      }
    }
    await store.deleteComments(rows.map((r) => r.id));
    entry.deleted = rows.length;
  }
  return { dryRun, beads };
}

/** One line per bead and a total, for the script's output. */
export function formatReport(report: MigrationReport): string {
  const lines = report.beads.map((b) => `${b.id}: ${b.found} local events, ${b.added} to copy${report.dryRun ? '' : `, ${b.deleted} deleted from the store`}`);
  const found = report.beads.reduce((n, b) => n + b.found, 0);
  lines.push(`${report.dryRun ? 'dry run, nothing written: ' : ''}${found} events across ${report.beads.length} beads`);
  return lines.join('\n');
}
