import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

/** The repo root, from `out/test/suite/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src');

const WRITE_FNS = ['writeFileSync', 'mkdirSync', 'copyFileSync', 'appendFileSync', 'rmSync', 'renameSync', 'writeFile', 'mkdir', 'copyFile', 'appendFile', 'rm', 'rename'];
const WRITE_CALL = new RegExp(`\\bfs(?:\\.promises)?\\.(${WRITE_FNS.join('|')})\\s*\\(`, 'g');

/** Every .ts file under `src/`, except src/test/** (fixtures may legitimately touch a fake home). */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    const rel = path.relative(SRC, p);
    if (e.isDirectory()) {
      if (rel === 'test') continue;
      out.push(...sourceFiles(p));
    } else if (e.isFile() && e.name.endsWith('.ts')) {
      out.push(p);
    }
  }
  return out;
}

/** The text of the call's first top-level argument, given the index of its opening `(`. */
function firstArg(text: string, openParenIndex: number): string {
  let depth = 0;
  const start = openParenIndex + 1;
  for (let i = openParenIndex; i < text.length; i++) {
    const c = text[i];
    if (c === '(' || c === '[' || c === '{') {
      depth++;
    } else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0 && c === ')') return text.slice(start, i);
    } else if (c === ',' && depth === 1) {
      return text.slice(start, i);
    }
  }
  return text.slice(start);
}

// Clean install: the extension writes nothing under ~/.claude or CLAUDE_CONFIG_DIR (docs/decisions.md,
// "Clean install: isolate dispatched sessions from ~/.claude, detect the rest", bw-jmec). os.homedir()
// and CLAUDE_CONFIG_DIR are read in a few places to generate exclusion lists or resolve a path to READ
// (src/dispatch/commandShadow.ts, src/views/sessionOutputView.ts) or passed as a content argument to a
// generator whose result is written elsewhere (src/extension.ts's isolationSettingsFile, written under
// globalStorageUri) -- only a write whose destination argument itself references the home/config dir is
// the violation this checks for.
suite('the extension writes nothing under ~/.claude or CLAUDE_CONFIG_DIR (clean install isolation, bw-jmec, bw-tvqe.15)', () => {
  test('no write call\'s destination argument references os.homedir() or CLAUDE_CONFIG_DIR', () => {
    for (const file of sourceFiles(SRC)) {
      const text = fs.readFileSync(file, 'utf8');
      WRITE_CALL.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = WRITE_CALL.exec(text))) {
        const openParen = m.index + m[0].length - 1;
        const dest = firstArg(text, openParen);
        assert.ok(
          !/os\.homedir\(\)|CLAUDE_CONFIG_DIR/.test(dest),
          `${path.relative(ROOT, file)}: fs.${m[1]}'s destination references the home/config dir: ${dest.trim()}`
        );
      }
    }
  });
});
