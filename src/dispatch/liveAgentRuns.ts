/**
 * The agent's runs that are going right now, by bead (bw-dnek): read straight from the run directory on each store
 * refresh, so a command the agent started in the background still counts. Synchronous and cheap on purpose (the store's
 * refresh is not async at this point): only the wrapper's own records are opened (`<stamp>-session-<rand>.json`), and
 * only those touched in the last day, so a project with hundreds of old runs reads a handful of files.
 */

import * as fs from 'fs';
import { promises as fsp } from 'fs';
import * as path from 'path';
import { LIVE_RUN_MS, type RunRecord } from './runRecord';
import { agentRunsInProgress, isAgentRun } from './sessionRuns';

/** How much of the end of an agent run's log is read to find what it said of a test: a runner prints its per-test lines through the run, so a big log is cut to its tail. */
const LOG_TAIL_BYTES = 1024 * 1024;

/**
 * The logs of the agent's runs for `beads`, by path (bw-dnek): what "what the session saw" is read from. Unreadable logs are
 * left out, which reads as the test not being named there.
 */
export async function readAgentLogs(records: readonly RunRecord[], beads: ReadonlySet<string>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const r of records) {
    if (!isAgentRun(r) || !r.beads.some((b) => beads.has(b))) {
      continue;
    }
    try {
      const handle = await fsp.open(r.log, 'r');
      try {
        const { size } = await handle.stat();
        const start = Math.max(0, size - LOG_TAIL_BYTES);
        const buf = Buffer.alloc(size - start);
        await handle.read(buf, 0, buf.length, start);
        out.set(r.log, buf.toString('utf8'));
      } finally {
        await handle.close();
      }
    } catch {
      // no log (pruned, or never written): the run names nothing
    }
  }
  return out;
}

export function liveAgentRuns(runsDir: string | undefined, now: number = Date.now()): Map<string, number> {
  if (!runsDir) {
    return new Map();
  }
  let names: string[];
  try {
    names = fs.readdirSync(runsDir).filter((n) => n.endsWith('.json') && n.includes('-session-'));
  } catch {
    return new Map();
  }
  const records: RunRecord[] = [];
  for (const name of names) {
    const file = path.join(runsDir, name);
    try {
      if (now - fs.statSync(file).mtimeMs >= LIVE_RUN_MS) {
        continue;
      }
      const r = JSON.parse(fs.readFileSync(file, 'utf8')) as RunRecord;
      if (r.state === 'running') {
        records.push(r);
      }
    } catch {
      // a record being written, or unreadable: not counted this time
    }
  }
  return agentRunsInProgress(records, now);
}
