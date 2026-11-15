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
}

// eslint-disable-next-line @typescript-eslint/no-var-requires
const testSlot = require('../../scripts/test-slot.js') as {
  slotDir(opts?: { env?: NodeJS.ProcessEnv }): string;
  slotCount(env?: NodeJS.ProcessEnv): number;
  projectPriority(env: NodeJS.ProcessEnv | undefined, project: string): 'sessions' | 'balanced' | 'merging';
};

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
 * The live lock (`slot-<n>.lock`) and wait (`wait-*.json`) files of `project` in `dir`. `tierOf` names a bead's tier
 * from the live progress files (a lock records no tier of its own).
 */
export function readSlotEntries(dir: string, project: string, tierOf: (bead: string) => string | undefined = () => undefined): SlotEntry[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out: SlotEntry[] = [];
  for (const name of names.sort()) {
    const state = /^slot-\d+\.lock$/.test(name) ? 'running' : /^wait-.*\.json$/.test(name) ? 'waiting' : undefined;
    if (!state) {
      continue;
    }
    let e: Record<string, unknown>;
    try {
      e = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (typeof e.pid !== 'number' || typeof e.token !== 'string' || e.project !== project || !alive(e.pid)) {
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
    });
  }
  return out;
}
