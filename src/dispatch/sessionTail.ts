/**
 * The tail of a dispatched session's terminal output, kept so a session that ends with no transcript still leaves
 * something to read (bw-anmf). No `vscode` import: extension.ts feeds it from the terminal's shell execution stream.
 */

import * as fs from 'fs';
import * as path from 'path';

/** Escape sequences a terminal stream carries: CSI, OSC (BEL or ST terminated) and two-character escapes. */
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g;

export function stripAnsi(s: string): string {
  return s.replace(ANSI, '');
}

/** The last `max` characters appended, so a long session holds a bounded amount of memory. */
export class OutputTail {
  private buffer = '';
  constructor(private readonly max = 16384) {}

  append(chunk: string): void {
    this.buffer = (this.buffer + chunk).slice(-this.max);
  }

  text(): string {
    return this.buffer;
  }
}

/** Saves `text` (escapes stripped) as `<dir>/<beadId>.log`; the path, or undefined when blank or unwritable. */
export function writeSessionLog(dir: string, beadId: string, text: string): string | undefined {
  const clean = stripAnsi(text);
  if (clean.trim() === '') {
    return undefined;
  }
  try {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${beadId}.log`);
    fs.writeFileSync(file, clean, 'utf8');
    return file;
  } catch {
    return undefined;
  }
}
