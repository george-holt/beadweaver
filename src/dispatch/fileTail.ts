import * as fs from 'fs';

/** The first window of a tail read; most questions about a transcript are answered by its last few rows. */
export const TAIL_START_BYTES = 64 * 1024;
/** A tail read never widens past this: a transcript whose last answer is further back than this reads as "no answer". */
export const TAIL_MAX_BYTES = 8 * 1024 * 1024;

/**
 * The last `bytes` of `file` as text, cut to whole lines (a window that starts mid-file drops its first, partial line),
 * and whether the window reaches the file's start. Reads only that window, so a 100 MB transcript costs what 64 KB does
 * (bw-szyr.4). Throws when the file cannot be opened, as `readFileSync` did.
 */
export function readTail(file: string, bytes: number): { text: string; whole: boolean } {
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    const start = Math.max(0, size - bytes);
    const buf = Buffer.allocUnsafe(size - start);
    let read = 0;
    while (read < buf.length) {
      const n = fs.readSync(fd, buf, read, buf.length - read, start + read);
      if (n === 0) {
        break;
      }
      read += n;
    }
    const text = buf.toString('utf8', 0, read);
    if (start === 0) {
      return { text, whole: true };
    }
    const firstNewline = text.indexOf('\n');
    return { text: firstNewline < 0 ? '' : text.slice(firstNewline + 1), whole: false };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * `answer` applied to the file's tail, widening the window (64 KB, doubling, up to {@link TAIL_MAX_BYTES}) until it
 * gives a defined result or the window holds the whole file. Undefined when no window gave one.
 */
export function fromTail<T>(file: string, answer: (text: string) => T | undefined, start: number = TAIL_START_BYTES, max: number = TAIL_MAX_BYTES): T | undefined {
  for (let bytes = start; ; bytes *= 2) {
    const { text, whole } = readTail(file, Math.min(bytes, max));
    const result = answer(text);
    if (result !== undefined || whole || bytes >= max) {
      return result;
    }
  }
}
