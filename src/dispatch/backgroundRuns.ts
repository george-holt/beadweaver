/**
 * What the Background runs pane reads (bw-caxn): the machine's test-slot lock and wait files (who runs, who waits) and
 * the tail of the shared run log (what finished). Both are files other processes write, read fresh on each call; a torn
 * or malformed one is skipped, a dead holder's is ignored. No `vscode` import.
 */

import * as fs from 'fs';
import * as path from 'path';
/** A lock or wait file in the machine's test-slot directory, for one project. */
export interface SlotEntry {
  token: string;
  /** `running` = holds a slot; `waiting` = queued for one. */
  state: 'running' | 'waiting';
  /** The run class (`scripts/test-slot.js` runClass): shadow, queue, verify, interval, session, ... */
  class: string;
  pid: number;
  /** Epoch ms the run started (running) or began waiting (waiting). */
  at: number;
  beads: string[];
  tier?: string;
  command?: string;
}

/** One line of `runs.jsonl`, as far as the pane needs it. */
export interface FinishedRun {
  id: string;
  endedAt: number;
  tier: string;
  command: string;
  /** The run-log tag's source: shadow, queue, verify, interval, session, ... */
  source: string;
  beads: string[];
  durationMs: number;
  passed: number;
  failed: number;
  failingTests: string[];
  /** What the line recorded of each failure (message, stack frames, expected and actual values), by test title (bw-hxaa). */
  failures?: FailureDetail[];
}

/** One failure's record in a run-log line (`failureDetail` in scripts/test-log.js). */
export interface FailureDetail {
  test: string;
  message?: string;
  stack?: string;
  expected?: string;
  actual?: string;
}

/** The failure records of a run-log line that are well formed (a title, and only string fields kept). */
function failureDetails(raw: unknown[]): FailureDetail[] {
  const out: FailureDetail[] = [];
  for (const f of raw) {
    const o = f as Record<string, unknown> | null;
    if (!o || typeof o !== 'object' || typeof o.test !== 'string') {
      continue;
    }
    const str = (k: string): { [x: string]: string } => (typeof o[k] === 'string' ? { [k]: o[k] as string } : {});
    out.push({ test: o.test, ...str('message'), ...str('stack'), ...str('expected'), ...str('actual') });
  }
  return out;
}

// eslint-disable-next-line @typescript-eslint/no-var-requires
const testSlot = require('../../scripts/test-slot.js') as {
  slotDir(opts?: { env?: NodeJS.ProcessEnv }): string;
  slotCount(env?: NodeJS.ProcessEnv): number;
  heldSlots(opts?: { env?: NodeJS.ProcessEnv; dir?: string }): Promise<Array<Record<string, unknown>>>;
  projectPriority(env: NodeJS.ProcessEnv | undefined, project: string): 'sessions' | 'balanced' | 'merging';
};

/** Who holds each slot of `dir` right now, as the slot module's one query answers it (bw-skzw). */
export type HeldSlots = (dir: string) => Promise<Array<Record<string, unknown>>>;
const askHeldSlots: HeldSlots = (dir) => testSlot.heldSlots({ dir });

export const slotDirectory = (env: NodeJS.ProcessEnv = process.env): string => testSlot.slotDir({ env });
export const slotPriority = (project: string, env: NodeJS.ProcessEnv = process.env): 'sessions' | 'balanced' | 'merging' => testSlot.projectPriority(env, project);

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * The runs of `project` in `dir` that hold a slot (who really holds each one, asked of the slot module: a killed run's
 * leftover lock file is not listed, bw-skzw) and those that wait for one (`wait-*.json`, a live pid). `tierOf` names a
 * bead's tier from the live progress files (a lock records no tier of its own). Async, so the pane's refresh stays off
 * the UI thread (bw-szyr.4).
 */
export async function readSlotEntries(
  dir: string,
  project: string,
  tierOf: (bead: string) => string | undefined = () => undefined,
  held: HeldSlots = askHeldSlots,
): Promise<SlotEntry[]> {
  const records: Array<{ state: SlotEntry['state']; e: Record<string, unknown> }> = [];
  try {
    for (const e of await held(dir)) {
      records.push({ state: 'running', e });
    }
  } catch {
    // no answer from the slot module: list no running runs rather than guess from files
  }
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((n) => /^wait-.*\.json$/.test(n)).sort();
  } catch {
    /* no slot directory yet */
  }
  for (const name of names) {
    try {
      const e = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as Record<string, unknown>;
      if (typeof e.pid === 'number' && alive(e.pid)) {
        records.push({ state: 'waiting', e });
      }
    } catch {
      continue;
    }
  }
  const out: SlotEntry[] = [];
  for (const { state, e } of records) {
    if (typeof e.pid !== 'number' || typeof e.token !== 'string' || e.project !== project) {
      continue;
    }
    const at = Date.parse(String(e.at));
    const beads = Array.isArray(e.beads) ? e.beads.filter((b): b is string => typeof b === 'string') : [];
    const tier = beads.map(tierOf).find((t) => t !== undefined);
    out.push({
      token: e.token,
      state,
      class: typeof e.class === 'string' ? e.class : 'session',
      pid: e.pid,
      at: Number.isNaN(at) ? 0 : at,
      beads,
      ...(tier !== undefined ? { tier } : {}),
      ...(typeof e.command === 'string' ? { command: e.command } : {}),
    });
  }
  return out;
}

/** How much of the log's end is read: the pane keeps hours, not the log's whole history. */
const TAIL_BYTES = 1024 * 1024;

/** The runs `logFile` ends with (those ending within `sinceMs` of `now`), oldest first. */
export function readFinishedRuns(logFile: string, now: number, sinceMs: number): FinishedRun[] {
  let text: string;
  try {
    const fd = fs.openSync(logFile, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const start = Math.max(0, size - TAIL_BYTES);
      const buf = Buffer.alloc(size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      text = buf.toString('utf8');
      if (start > 0) {
        text = text.slice(text.indexOf('\n') + 1); // the first line of a tail read is cut
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return [];
  }
  const out: FinishedRun[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') {
      continue;
    }
    let r: Record<string, unknown>;
    try {
      r = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const endedAt = Date.parse(String(r.at));
    if (
      Number.isNaN(endedAt) ||
      now - endedAt > sinceMs ||
      typeof r.tier !== 'string' ||
      typeof r.command !== 'string' ||
      typeof r.durationMs !== 'number' ||
      typeof r.passed !== 'number' ||
      typeof r.failed !== 'number' ||
      !Array.isArray(r.failingTests) ||
      r.rerunSkipped !== undefined
    ) {
      continue;
    }
    out.push({
      id: `${r.at as string}|${r.command}`,
      endedAt,
      tier: r.tier,
      command: r.command,
      source: typeof r.source === 'string' ? r.source : 'session',
      beads: Array.isArray(r.beads) ? r.beads.filter((b): b is string => typeof b === 'string') : [],
      durationMs: r.durationMs,
      passed: r.passed,
      failed: r.failed,
      failingTests: r.failingTests.filter((t): t is string => typeof t === 'string'),
      ...(Array.isArray(r.failures) ? { failures: failureDetails(r.failures) } : {}),
    });
  }
  return out;
}
