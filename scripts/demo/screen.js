'use strict';

/*
 * A small terminal screen for tests of the scripted sessions (bw-cajp): the sessions redraw in place (cursor up, erase to the end
 * of the screen, cursor right), so what a viewer sees is not the sequence of bytes written. This plays the bytes the sessions use
 * -- \r \n, CSI A B C, J, K, and SGR (dropped) -- and returns the screen as lines. Not a general emulator.
 */

/** The screen after `bytes`, as an array of right-trimmed lines (trailing empty lines dropped). */
function screenOf(bytes) {
  const rows = [[]];
  let y = 0;
  let x = 0;
  const row = () => (rows[y] ??= []);
  for (let i = 0; i < bytes.length; i++) {
    const ch = bytes[i];
    if (ch === '\x1b') {
      const m = /^\x1b\[([0-9;?]*)([A-Za-z])/.exec(bytes.slice(i));
      if (!m) continue;
      i += m[0].length - 1;
      const n = Number.parseInt(m[1], 10) || 1;
      if (m[2] === 'A') y = Math.max(0, y - n);
      else if (m[2] === 'B') y += n;
      else if (m[2] === 'C') x += n;
      else if (m[2] === 'D') x = Math.max(0, x - n);
      else if (m[2] === 'J') {
        row().length = Math.min(row().length, x);
        rows.length = y + 1;
      } else if (m[2] === 'K') row().length = Math.min(row().length, x);
      continue;
    }
    if (ch === '\r') x = 0;
    else if (ch === '\n') {
      y += 1;
      row();
    } else {
      const r = row();
      while (r.length < x) r.push(' ');
      r[x++] = ch;
    }
  }
  const lines = rows.map((r) => (r ?? []).join('').replace(/\s+$/, ''));
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

module.exports = { screenOf };
