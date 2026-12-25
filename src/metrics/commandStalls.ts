/**
 * Stalls that hold up bd and git commands at once (bw-gsgx, docs/design/delivery-metrics.md "Command stalls").
 *
 * When a bd and a git command have both been in flight for over `STALL_MS`, with no command finishing quickly
 * meanwhile, the monitor records what they could have been waiting on: the Dolt server's response time to a trivial
 * query, the time a small disk write takes, and how long the extension host's own loop was blocked (the lateness of
 * the monitor's one-second tick). One line per stall in `<home>/metrics/command-stalls/YYYY-MM-DD.jsonl`; the likeliest
 * cause is judged by the report (scripts/metrics/commandStalls.js), so the record holds only what was measured.
 * No `vscode` import: clock, probes and home are injectable.
 */

import * as fs from 'fs';
import * as path from 'path';
import { pruneLatency } from './actionLatency';
import { BuildIdentity, buildIdentity, WriterIdentity } from './deployLog';

/** Both kinds must have waited this long. */
export const STALL_MS = 10_000;
/** A command that finishes faster than this shows that not everything is stalled. */
const QUICK_MS = 2000;
/** A stall that comes back within this long of the last one is the same stall. */
const SAME_STALL_MS = 30_000;
const TICK_MS = 1000;
/** A tick later than this is a blocked loop; less is timer jitter. */
const JITTER_MS = 500;
/** Blocks older than this are forgotten. */
const BLOCK_MEMORY_MS = 60 * 60 * 1000;
const MAX_COMMANDS = 20;

export type CommandKind = 'bd' | 'git';

/** `ms` is how long the probe waited for its answer; `error` (no answer) and `refused` (an answer saying no) say what it got. */
export type ProbeResult = { ms: number; error?: string; refused?: string } | { skipped: string };

export interface StalledCommand {
  kind: CommandKind;
  /** The verb and subcommand only: arguments can hold the user's text. */
  command: string;
  ageMs: number;
}

export interface CommandStallRecord {
  v: 1;
  at: string;
  /** How long both kinds had been waiting when the stall was seen. */
  stallMs: number;
  commands: StalledCommand[];
  dolt: ProbeResult;
  disk: ProbeResult;
  mainLoop: { blockedMs: number };
  commit?: string;
  dirty?: boolean;
  session?: string;
  version?: string;
  workspace?: string;
}

export interface CommandStallOptions {
  home: string;
  probeDolt: () => Promise<ProbeResult>;
  probeDisk: () => Promise<ProbeResult>;
  /** Milliseconds since the epoch. */
  now?: () => number;
  build?: BuildIdentity;
  instance?: WriterIdentity;
  onError?: (message: string) => void;
}

/** `<home>/metrics/command-stalls`. */
export function commandStallsDir(home: string): string {
  return path.join(home, 'metrics', 'command-stalls');
}

/** `git -C dir worktree add <path>` -> `git worktree add`. */
function commandName(kind: CommandKind, args: readonly string[]): string {
  let i = 0;
  while (kind === 'git' && (args[i] === '-C' || args[i] === '-c')) {
    i += 2;
  }
  const words = args.slice(i, i + 2).filter((a, n) => n === 0 || /^[a-z][a-z-]*$/.test(a));
  return [kind, ...words].join(' ');
}

/** Commands that wait on a remote by design: slow ones say nothing about this computer. */
const NETWORK = /^(git (fetch|push|pull|ls-remote|clone)|bd (dolt (push|pull)|sync))\b/;

interface InFlight {
  kind: CommandKind;
  command: string;
  startMs: number;
}

export class CommandStallMonitor {
  private readonly inFlight = new Set<InFlight>();
  private readonly now: () => number;
  private readonly build: BuildIdentity | undefined;
  private blocks: Array<{ from: number; to: number }> = [];
  private lastTick: number;
  private lastQuick = -Infinity;
  private lastStalled = -Infinity;
  private timer: NodeJS.Timeout | undefined;
  private chain: Promise<void> = Promise.resolve();
  private prunedFor = '';

  constructor(private readonly opts: CommandStallOptions) {
    this.now = opts.now ?? (() => Date.now());
    this.build = opts.build ?? buildIdentity();
    this.lastTick = this.now();
  }

  start(): void {
    if (this.timer) {
      return;
    }
    this.lastTick = this.now();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** A command started; call the result when it ends. */
  begin(kind: CommandKind, args: readonly string[]): () => void {
    const command = commandName(kind, args);
    if (NETWORK.test(command)) {
      return () => undefined;
    }
    const entry: InFlight = { kind, command, startMs: this.now() };
    this.inFlight.add(entry);
    return () => {
      // Judged while this command still counts: after a blocked loop, commands can end before the late tick runs.
      this.evaluate();
      this.inFlight.delete(entry);
      if (this.now() - entry.startMs < QUICK_MS) {
        this.lastQuick = this.now();
      }
    };
  }

  tick(): void {
    const now = this.now();
    if (now - this.lastTick - TICK_MS > JITTER_MS) {
      this.blocks.push({ from: this.lastTick + TICK_MS, to: now });
    }
    this.lastTick = now;
    this.blocks = this.blocks.filter((b) => b.to > now - BLOCK_MEMORY_MS);
    this.evaluate();
  }

  /** Resolves once every stall seen so far is on disk (or its write failed). */
  flush(): Promise<void> {
    return this.chain;
  }

  private evaluate(): void {
    const now = this.now();
    const oldest = (kind: CommandKind): number => Math.max(-1, ...[...this.inFlight].filter((c) => c.kind === kind).map((c) => now - c.startMs));
    const stallMs = Math.min(oldest('bd'), oldest('git'));
    if (stallMs <= STALL_MS || now - this.lastQuick < STALL_MS) {
      return;
    }
    const isNew = now - this.lastStalled > SAME_STALL_MS;
    this.lastStalled = now;
    if (isNew) {
      this.record(now, stallMs);
    }
  }

  /** Loop time lost to blocks within [`from`, `now`], counting a block the tick has not reported yet. */
  private blockedSince(from: number, now: number): number {
    const overdue = now - this.lastTick - TICK_MS > JITTER_MS ? [{ from: this.lastTick + TICK_MS, to: now }] : [];
    return [...this.blocks, ...overdue].reduce((sum, b) => sum + Math.max(0, Math.min(b.to, now) - Math.max(b.from, from)), 0);
  }

  private record(now: number, stallMs: number): void {
    const commands = [...this.inFlight]
      .map((c) => ({ kind: c.kind, command: c.command, ageMs: now - c.startMs }))
      .sort((a, b) => b.ageMs - a.ageMs)
      .slice(0, MAX_COMMANDS);
    const blockedMs = this.blockedSince(now - stallMs, now);
    // The probes start now, while the commands are still waiting.
    const dolt = guard(this.opts.probeDolt);
    const disk = guard(this.opts.probeDisk);
    this.chain = this.chain.then(async () => {
      const record: CommandStallRecord = {
        v: 1,
        at: new Date(now).toISOString(),
        stallMs,
        commands,
        dolt: await dolt,
        disk: await disk,
        mainLoop: { blockedMs },
        commit: this.build?.commit,
        dirty: this.build?.dirty,
        session: this.opts.instance?.session,
        version: this.opts.instance?.version,
        workspace: this.opts.instance?.workspace,
      };
      await this.append(record);
    });
  }

  private async append(record: CommandStallRecord): Promise<void> {
    const dir = commandStallsDir(this.opts.home);
    const day = record.at.slice(0, 10);
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.appendFile(path.join(dir, `${day}.jsonl`), `${JSON.stringify(record)}\n`);
      if (this.prunedFor !== day) {
        this.prunedFor = day;
        await pruneLatency(dir, new Date(record.at));
      }
    } catch (err) {
      this.opts.onError?.(`command stall: could not record: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

function guard(probe: () => Promise<ProbeResult>): Promise<ProbeResult> {
  return new Promise<ProbeResult>((resolve) => resolve(probe())).catch((e: unknown) => ({ ms: 0, error: e instanceof Error ? e.message : String(e) }));
}

let installed: CommandStallMonitor | undefined;

export function setCommandStallMonitor(monitor: CommandStallMonitor | undefined): void {
  installed = monitor;
}

/** Runs one bd or git command under the installed monitor, if any. */
export async function watchCommand<T>(kind: CommandKind, args: readonly string[], run: () => Promise<T>): Promise<T> {
  const end = installed?.begin(kind, args);
  if (!end) {
    return run();
  }
  try {
    return await run();
  } finally {
    end();
  }
}
