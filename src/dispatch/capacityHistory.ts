/**
 * Capacity reading history (bw-hjrn.8): every new `CapacityReading` the store takes, appended to a capped JSONL
 * file in the extension's global storage (`capacity-history.jsonl`, one writer per VS Code profile), so learning
 * what a bead costs (bw-hjrn.10) and what the user spends themselves (bw-hjrn.13) has more than the latest
 * reading to go on, across reloads.
 *
 * - About 8 days are kept (`CAPACITY_HISTORY_RETENTION_MS`): a reading observed earlier than that is dropped, at
 *   load and as new readings arrive.
 * - Identical consecutive readings (same window and week utilization and reset time; `observedAt` and the
 *   probe's random `sessionId` are ignored) are stored once, so the file holds the changes, not the polls.
 * - A corrupt line (a torn write, a hand edit, a shape a future build changed) is skipped, never fatal; the
 *   file is rewritten without it at the next compaction.
 * - The demo-capacity override (demoCapacity.ts, bw-tgnf) never writes here: `capacityHistoryFor` gives a set
 *   source no history at all.
 *
 * No `vscode` import: the file is reached through `CapacityHistoryFile`, so tests use a temp dir or a fake.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { CapacityReading, CapacityWindow } from './capacity';

export const CAPACITY_HISTORY_FILE = 'capacity-history.jsonl';
export const CAPACITY_HISTORY_RETENTION_MS = 8 * 24 * 60 * 60 * 1000;
/** Lines the file may carry beyond the kept readings (dropped by age) before it is rewritten without them. */
const STALE_LINES_BEFORE_COMPACT = 64;

/** The file the history lives in; every method may throw, and `CapacityHistory` catches each call. */
export interface CapacityHistoryFile {
  /** The whole file, or undefined when it does not exist yet. */
  read(): string | undefined;
  append(text: string): void;
  /** Replaces the whole file. */
  write(text: string): void;
}

export function nodeCapacityHistoryFile(file: string): CapacityHistoryFile {
  return {
    read: () => {
      try {
        return fs.readFileSync(file, 'utf8');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          return undefined;
        }
        throw err;
      }
    },
    append: (text) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, text, 'utf8');
    },
    write: (text) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, text, 'utf8');
      fs.renameSync(tmp, file);
    },
  };
}

function isWindow(raw: unknown): raw is CapacityWindow {
  const w = raw as Partial<CapacityWindow> | null;
  return typeof w === 'object' && w !== null && typeof w.utilization === 'number' && typeof w.resetsAt === 'string';
}

/** One history line as a `CapacityReading`; undefined for anything this build cannot read. Never throws. */
export function parseHistoryLine(line: string): CapacityReading | undefined {
  let raw: Partial<Record<keyof CapacityReading, unknown>>;
  try {
    raw = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof raw !== 'object' || raw === null || typeof raw.observedAt !== 'string' || Number.isNaN(Date.parse(raw.observedAt))) {
    return undefined;
  }
  const window = raw.window ?? undefined;
  const week = raw.week ?? undefined;
  if ((window !== undefined && !isWindow(window)) || (week !== undefined && !isWindow(week))) {
    return undefined;
  }
  return { window, week, observedAt: raw.observedAt, sessionId: typeof raw.sessionId === 'string' ? raw.sessionId : '' };
}

function sameWindow(a: CapacityWindow | undefined, b: CapacityWindow | undefined): boolean {
  return a === undefined || b === undefined ? a === b : a.utilization === b.utilization && a.resetsAt === b.resetsAt;
}

/** Whether two readings say the same thing about the plan (when they were taken, and by which probe, aside). */
export function sameCapacity(a: CapacityReading, b: CapacityReading): boolean {
  return sameWindow(a.window, b.window) && sameWindow(a.week, b.week);
}

function toLine(r: CapacityReading): string {
  return `${JSON.stringify({ window: r.window ?? null, week: r.week ?? null, observedAt: r.observedAt, sessionId: r.sessionId })}\n`;
}

/**
 * The kept readings, oldest first, loaded from `file` at construction and appended to by `record`. A file
 * that cannot be read or written degrades to an in-memory history (reported through `warn`), never an error.
 */
export class CapacityHistory {
  private kept: CapacityReading[] = [];
  /** Lines in the file that are no longer in `kept` (aged out since the last rewrite). */
  private staleLines = 0;

  constructor(
    private readonly file: CapacityHistoryFile,
    private readonly now: () => Date = () => new Date(),
    private readonly warn: (message: string) => void = () => {},
    private readonly retentionMs: number = CAPACITY_HISTORY_RETENTION_MS,
  ) {
    let text: string | undefined;
    try {
      text = file.read();
    } catch (err) {
      this.warn(`capacity history: could not read (${String(err)}); starting empty`);
    }
    if (text === undefined) {
      return;
    }
    const lines = text.split('\n').filter((l) => l.trim() !== '');
    const cutoff = this.cutoff();
    for (const line of lines) {
      const r = parseHistoryLine(line);
      if (r && Date.parse(r.observedAt) >= cutoff && !(this.kept.length > 0 && sameCapacity(this.kept[this.kept.length - 1], r))) {
        this.kept.push(r);
      }
    }
    // Anything skipped (corrupt, aged out, a repeat) or a torn last line with no newline: rewrite it clean now,
    // so the next append starts on a line of its own.
    if (lines.length !== this.kept.length || (text !== '' && !text.endsWith('\n'))) {
      this.rewrite();
    }
  }

  /** The kept readings, oldest first, none older than the retention window as of the last load or `record`. */
  readings(): readonly CapacityReading[] {
    return this.kept;
  }

  /** Keeps `reading` unless it says the same as the latest kept one; drops what has aged out. */
  record(reading: CapacityReading): void {
    const cutoff = this.cutoff();
    const before = this.kept.length;
    this.kept = this.kept.filter((r) => Date.parse(r.observedAt) >= cutoff);
    this.staleLines += before - this.kept.length;
    const last = this.kept[this.kept.length - 1];
    if (last && sameCapacity(last, reading)) {
      return;
    }
    this.kept.push(reading);
    if (this.staleLines >= STALE_LINES_BEFORE_COMPACT) {
      this.rewrite();
      return;
    }
    try {
      this.file.append(toLine(reading));
    } catch (err) {
      this.warn(`capacity history: could not append (${String(err)})`);
    }
  }

  private cutoff(): number {
    return this.now().getTime() - this.retentionMs;
  }

  private rewrite(): void {
    try {
      this.file.write(this.kept.map(toLine).join(''));
      this.staleLines = 0;
    } catch (err) {
      this.warn(`capacity history: could not rewrite (${String(err)})`);
    }
  }
}

/**
 * The history extension.ts gives `CapacityStore`: none for a set (demo) source, so a take's chosen readings
 * never reach the real file (`open` is not even called); `open()` otherwise.
 */
export function capacityHistoryFor(capacity: { demo: boolean }, open: () => CapacityHistory): CapacityHistory | undefined {
  return capacity.demo ? undefined : open();
}
