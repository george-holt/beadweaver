/**
 * The session-end log (bw-vwjf, docs/design/dispatch-views.md "Session-end log"): one JSON line per session end,
 * appended under the extension's global storage, so a session that vanished mid-tool-call (exit 137, bw-dnqf) can be
 * explained afterwards. It prunes itself: the code that appends also drops records older than RETENTION_DAYS and,
 * past MAX_BYTES, the oldest ones, at most once per PRUNE_INTERVAL_MS. Nothing else needs to clean it.
 * No `vscode` import; the filesystem is a port so tests run on a temp directory or in memory.
 */

import * as fs from 'fs';
import * as path from 'path';

/** Who ended the session: the Stop verb, a new session replacing it, its terminal closing, or its process/command exiting. */
export type SessionEndCause = 'stop' | 'replace' | 'window-close' | 'process-exit';

export interface SessionEndRecord {
  bead: string;
  /** The Claude session id the dispatcher recorded on the bead (`dispatch_session`); absent when unknown. */
  session?: string;
  /** ISO time of the end. */
  at: string;
  /** The exit code when VS Code reported one. */
  code?: number;
  /** The signal, when the exit was a signal (a code over 128 is also read as 128 + signal number). */
  signal?: string;
  cause: SessionEndCause;
}

export const SESSION_END_LOG_FILE = 'session-ends.jsonl';
export const RETENTION_DAYS = 14;
export const MAX_BYTES = 256 * 1024;
export const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

export interface SessionEndLogFile {
  append(line: string): void;
  read(): string;
  write(content: string): void;
}

export function nodeSessionEndLogFile(file: string): SessionEndLogFile {
  return {
    append: (line) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, line);
    },
    read: () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''),
    write: (content) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    },
  };
}

/** Signal names for the exit codes a shell reports for a signalled child (128 + n). */
const SIGNALS: Record<number, string> = { 129: 'SIGHUP', 130: 'SIGINT', 131: 'SIGQUIT', 134: 'SIGABRT', 137: 'SIGKILL', 143: 'SIGTERM' };

export class SessionEndLog {
  private lastPrune: number | undefined;

  constructor(
    private readonly file: SessionEndLogFile,
    private readonly now: () => number = Date.now,
    private readonly warn: (message: string) => void = () => undefined,
    private readonly limits: { days: number; bytes: number } = { days: RETENTION_DAYS, bytes: MAX_BYTES },
  ) {}

  /** Append one record, then prune if the interval has passed (the first append of a run always prunes). Never throws. */
  record(r: { bead: string; session?: string; code?: number; cause: SessionEndCause }): void {
    const rec: SessionEndRecord = { bead: r.bead, at: new Date(this.now()).toISOString(), cause: r.cause };
    if (r.session !== undefined) {
      rec.session = r.session;
    }
    if (r.code !== undefined) {
      rec.code = r.code;
      const signal = SIGNALS[r.code];
      if (signal !== undefined) {
        rec.signal = signal;
      }
    }
    try {
      this.file.append(`${JSON.stringify(rec)}\n`);
      if (this.lastPrune === undefined || this.now() - this.lastPrune >= PRUNE_INTERVAL_MS) {
        this.prune();
      }
    } catch (e) {
      this.warn(`session-end log: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Drop records older than the retention, then the oldest ones until the file fits the size cap. */
  prune(): void {
    this.lastPrune = this.now();
    const cutoff = this.now() - this.limits.days * 24 * 60 * 60 * 1000;
    const raw = this.file.read();
    let lines = raw.split('\n').filter((l) => l.trim() !== '');
    const before = lines.length;
    lines = lines.filter((l) => {
      try {
        return Date.parse((JSON.parse(l) as SessionEndRecord).at) >= cutoff;
      } catch {
        return false; // an unreadable line is dropped, not carried forever
      }
    });
    let size = lines.reduce((n, l) => n + Buffer.byteLength(l) + 1, 0);
    while (size > this.limits.bytes && lines.length > 1) {
      size -= Buffer.byteLength(lines[0]) + 1;
      lines.shift();
    }
    if (lines.length !== before) {
      this.file.write(lines.map((l) => `${l}\n`).join(''));
    }
  }

  /** Every record still in the log, oldest first. */
  records(): SessionEndRecord[] {
    return this.file
      .read()
      .split('\n')
      .filter((l) => l.trim() !== '')
      .flatMap((l) => {
        try {
          return [JSON.parse(l) as SessionEndRecord];
        } catch {
          return [];
        }
      });
  }
}
