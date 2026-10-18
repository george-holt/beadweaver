import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

/**
 * bw-tkss: the extension host has no console on Windows, so a child process started without
 * `windowsHide: true` opens a visible console window that steals focus (about 200 a few minutes
 * during a scripted capture). A source scan, because the failure is only visible on a desktop.
 */
const SRC = path.resolve(__dirname, '..', '..', '..', 'src');
const SPAWNERS = ['execFile', 'execFileSync', 'execSync', 'spawn', 'spawnSync'];

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      return e.name === 'test' ? [] : sourceFiles(p);
    }
    return e.name.endsWith('.ts') ? [p] : [];
  });
}

/** The text of the balanced `( ... )` that opens at `open`, or undefined if it never closes. */
function balanced(text: string, open: number): string | undefined {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') {
      depth++;
    } else if (text[i] === ')' && --depth === 0) {
      return text.slice(open, i + 1);
    }
  }
  return undefined;
}

export function unhiddenSpawns(file: string, text: string): string[] {
  const m = /import\s*\{([^}]*)\}\s*from\s*'(?:node:)?child_process'/.exec(text);
  if (!m) {
    return [];
  }
  const imported = m[1].split(',').map((s) => s.trim().split(/\s+as\s+/).pop()!);
  const found: string[] = [];
  for (const name of SPAWNERS.filter((s) => imported.includes(s))) {
    for (const call of text.matchAll(new RegExp(`(?<![\\w.])${name}\\(`, 'g'))) {
      const args = balanced(text, call.index! + name.length);
      const isMethodDefinition = args !== undefined && /^\s*\{/.test(text.slice(call.index! + name.length + args.length));
      if (args !== undefined && !isMethodDefinition && !/windowsHide\s*:\s*true/.test(args)) {
        found.push(`${path.relative(SRC, file)}:${text.slice(0, call.index).split('\n').length} ${name}(${args.slice(1, 50).replace(/\s+/g, ' ')}…`);
      }
    }
  }
  return found;
}

suite('child processes hide their Windows console (bw-tkss)', () => {
  test('every non-test src/ spawn sets windowsHide: true', () => {
    const missing = sourceFiles(SRC).flatMap((f) => unhiddenSpawns(f, fs.readFileSync(f, 'utf8')));
    assert.deepStrictEqual(missing, []);
  });

  test('the scan flags a spawn without the flag and accepts one with it', () => {
    const bad = `import { execFile } from 'child_process';\nexecFile('bd', args, { cwd }, cb);`;
    const good = `import { execFile } from 'child_process';\nexecFile('bd', args, { cwd, windowsHide: true }, cb);`;
    assert.strictEqual(unhiddenSpawns('x.ts', bad).length, 1);
    assert.deepStrictEqual(unhiddenSpawns('x.ts', good), []);
    const method = `import { spawn } from 'child_process';\nconst r = {\n  spawn(command, cwd) {\n    return 1;\n  },\n};`;
    assert.deepStrictEqual(unhiddenSpawns('x.ts', method), []);
  });
});
