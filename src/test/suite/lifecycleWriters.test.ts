import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * lifecycle-writers (bw-aekv, epic bw-brap, docs/design/architecture.md): `src/dispatch/lifecycle.ts` is the only code that
 * writes a bead's `dispatch-*` label; `src/backend/**` implements the writes it calls. This scans the non-test files under
 * src/ for a call to `addLabel`/`removeLabel`/`relabel`, or an `addLabels`/`removeLabels` change, that names a dispatch-*
 * label (one of conventions.ts's constants, `isDispatchLabel`, or a literal), and names each one outside those places.
 * A new write goes through `transition` (or one of lifecycle.ts's helpers), with its edge in the table, not an exception here.
 */
const ROOT = path.resolve(__dirname, '..', '..', '..');

/** Files allowed to write dispatch-* labels, relative to src/, '/'-separated: lifecycle.ts, and the backend directory. */
function mayWrite(rel: string): boolean {
  return rel === 'dispatch/lifecycle.ts' || rel.startsWith('backend/');
}

function tsFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== 'test') { tsFiles(p, out); }
    } else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) {
      out.push(p);
    }
  }
  return out;
}

/** The names conventions.ts exports for a `dispatch-*` label (LABEL_RUNNING, LEGACY_LABEL_FAILED, ...). */
export function dispatchLabelConstants(srcDir: string): string[] {
  const text = fs.readFileSync(path.join(srcDir, 'dispatch', 'conventions.ts'), 'utf8');
  return [...text.matchAll(/export const (\w+)\s*=\s*'dispatch-[^']*'/g)].map((m) => m[1]);
}

/** Blanks comments, keeping offsets and line breaks, so a call mentioned in prose is not a call. */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\/|(^|[^:'"`])\/\/[^\n]*/g, (m, lead: string | undefined) => (lead ?? '') + m.slice((lead ?? '').length).replace(/[^\n]/g, ' '));
}

/** The text from `open` (just after a `(` or `[`) to its matching close, or to the end of the line when unbalanced. */
function balanced(text: string, open: number): string {
  let depth = 1;
  for (let i = open; i < text.length; i++) {
    if ('([{'.includes(text[i])) { depth++; }
    if (')]}'.includes(text[i]) && --depth === 0) { return text.slice(open, i); }
  }
  return text.slice(open);
}

const CALL = /\b(addLabel|removeLabel|relabel)\s*\(|\b(addLabels|removeLabels)\s*:\s*\[/g;

/** Every direct dispatch-* label write in a non-test file of `srcDir` outside lifecycle.ts and src/backend. */
export function lifecycleWriterViolations(srcDir: string): string[] {
  const names = dispatchLabelConstants(srcDir);
  const named = new RegExp(`\\b(${[...names, 'isDispatchLabel'].join('|')})\\b|['"\`]dispatch-`);
  const bad: string[] = [];
  for (const file of tsFiles(srcDir)) {
    const rel = path.relative(srcDir, file).split(path.sep).join('/');
    if (mayWrite(rel)) { continue; }
    const text = withoutComments(fs.readFileSync(file, 'utf8'));
    for (const m of text.matchAll(CALL)) {
      const args = balanced(text, m.index! + m[0].length);
      const hit = named.exec(args);
      if (hit) {
        const line = text.slice(0, m.index).split('\n').length;
        bad.push(`${rel}:${line} writes a dispatch-* label directly (${m[1] ?? m[2]} with ${hit[1] ?? 'a dispatch-* literal'}); use transition() in dispatch/lifecycle.ts`);
      }
    }
  }
  return bad;
}

suite('lifecycle-writers (bw-aekv)', () => {
  test('no file but dispatch/lifecycle.ts and backend/** writes a dispatch-* label', () => {
    assert.deepStrictEqual(lifecycleWriterViolations(path.join(ROOT, 'src')), []);
  });

  test('the dispatch-* constants are found in conventions.ts, so the check is not vacuous', () => {
    const names = dispatchLabelConstants(path.join(ROOT, 'src'));
    for (const n of ['LABEL_RUNNING', 'LABEL_WAITING', 'LABEL_MERGING', 'LABEL_NEEDS_MERGE']) {
      assert.ok(names.includes(n), `${n} missing from ${names.join(', ')}`);
    }
  });

  test('planted-write fixture: a file outside lifecycle.ts and backend writing a dispatch-* label is caught', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-lifecycle-writers-'));
    try {
      for (const d of ['dispatch', 'backend', 'views']) { fs.mkdirSync(path.join(dir, d)); }
      fs.writeFileSync(path.join(dir, 'dispatch', 'conventions.ts'), "export const LABEL_RUNNING = 'dispatch-running';\nexport const LABEL_HOLD = 'hold';\n");
      const write = (rel: string, body: string) => fs.writeFileSync(path.join(dir, rel), body);
      // Allowed: the transition module and the backend.
      write('dispatch/lifecycle.ts', 'await backend.relabel(id, LABEL_RUNNING, []);\n');
      write('backend/b.ts', 'await this.removeLabel(id, LABEL_RUNNING);\n');
      // Not a dispatch label, a comment, a plumbing pass-through: fine.
      write('dispatch/ok.ts', "// await backend.addLabel(id, LABEL_RUNNING)\nawait backend.addLabel(id, LABEL_HOLD);\nrelabel: (id, add, remove) => real.relabel(id, add, remove),\n");
      // Violations: each call shape.
      write('dispatch/bad1.ts', 'await backend.addLabel(id, LABEL_RUNNING);\n');
      write('views/bad2.ts', "\nawait backend.removeLabel(id, 'dispatch-waiting');\n");
      write('dispatch/bad3.ts', 'await backend.relabel(id, LABEL_RUNNING, labels.filter(isDispatchLabel));\n');
      write('dispatch/bad4.ts', 'await backend.update(id, { addLabels: [LABEL_RUNNING], status: "open" });\n');
      assert.deepStrictEqual(
        lifecycleWriterViolations(dir).map((v) => v.replace(/ \(.*$/, '')),
        [
          'dispatch/bad1.ts:1 writes a dispatch-* label directly',
          'dispatch/bad3.ts:1 writes a dispatch-* label directly',
          'dispatch/bad4.ts:1 writes a dispatch-* label directly',
          'views/bad2.ts:2 writes a dispatch-* label directly',
        ],
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
