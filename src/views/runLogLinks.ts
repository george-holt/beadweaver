/**
 * Links in a run log (bw-ubrt): a file path followed by a line number (`src/a.ts:12:5`, `C:\x\a.ts:3`) names a file in the
 * repo. `resolve` maps the text's path to an existing absolute file (or undefined), so a timestamp or a name that is not a
 * file is never linked. Pure, no `vscode` import.
 */

export interface LogLink {
  /** Offsets of the whole `path:line[:column]` text. */
  start: number;
  end: number;
  file: string;
  line: number;
  column?: number;
}

const LINK = /((?:[A-Za-z]:)?[\w@.\\/-]*[\w@-]\.[A-Za-z][A-Za-z0-9]*):(\d+)(?::(\d+))?/g;

export function findLogLinks(text: string, resolve: (candidate: string) => string | undefined): LogLink[] {
  const out: LogLink[] = [];
  for (const m of text.matchAll(LINK)) {
    const file = resolve(m[1]);
    if (file === undefined) {
      continue;
    }
    out.push({
      start: m.index,
      end: m.index + m[0].length,
      file,
      line: Number(m[2]),
      ...(m[3] !== undefined ? { column: Number(m[3]) } : {}),
    });
  }
  return out;
}
