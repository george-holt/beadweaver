import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { STATE_PRESENTATION } from '../../dispatch/model/dispatch';
import { BOARD_COLUMNS } from '../../views/planningModel';

/**
 * On-screen "gate" means one thing (bw-uvke.15, docs/design/gates.md, docs/design/conventions.md "Gate vocabulary"): a point
 * in the lifecycle where work is checked with a chosen mode. The merge guard hook, the merge checks (`gateCommands`), the
 * capacity hold and the eligibility "needs setup" state each get their own word. Internal names stay; this reads the string
 * literals of the view models and the dispatch strings that reach a screen and refuses any other "gate".
 */
const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, 'src');

/**
 * The Gates page and panel are the lifecycle gates themselves: "gate" is the right word there. So are the editor's host flow
 * (gatesEditHost.ts) and the bead panel (beadPanelHtml.ts), whose "Gates for this bead…" section is the same lifecycle gate
 * edited per bead (bw-uvke.6); beadPanelHtml.ts has no other "gate" string.
 */
const LIFECYCLE_FILES = new Set(['gatesHtml.ts', 'gatesPanel.ts', 'gatesEditHost.ts', 'beadPanelHtml.ts']);

/** Literals that are identifiers, not words a person reads: model keys, ids, import paths. */
const INTERNAL = new Set(['gated', 'ready-gated', 'gate-label', 'beadweaver.gates', 'bead.merge-gate']);

const filesToScan = (): string[] => {
  const views = fs.readdirSync(path.join(SRC, 'views')).filter((f) => f.endsWith('.ts') && !LIFECYCLE_FILES.has(f)).map((f) => path.join(SRC, 'views', f));
  const dispatch = ['model/dispatch.ts', 'autoRevert.ts', 'waitQueue.ts'].map((f) => path.join(SRC, 'dispatch', f));
  return [...views, ...dispatch];
};

/** Every string literal on a code line that says gate/gates/gated as a word, outside comments, imports and `${}` code. */
const gateLiterals = (file: string): Array<{ line: number; text: string }> => {
  const out: Array<{ line: number; text: string }> = [];
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((raw, i) => {
    const t = raw.trim();
    if (t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('import ') || /\bfrom\s+['"]/.test(t)) { return; }
    for (const m of raw.replace(/\$\{[^}]*\}/g, '').matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`\n]*)`/g)) {
      const text = m[1] ?? m[2] ?? m[3] ?? '';
      if (/\bgate[sd]?\b/i.test(text) && !INTERNAL.has(text)) { out.push({ line: i + 1, text }); }
    }
  });
  return out;
};

suite('vocabulary: "gate" is only the lifecycle gate (bw-uvke.15)', () => {
  test('no user-facing string outside the Gates page says "gate"', () => {
    const found = filesToScan().flatMap((f) => gateLiterals(f).map((g) => `${path.relative(ROOT, f)}:${g.line}: ${g.text}`));
    assert.deepStrictEqual(found, []);
  });

  test('the presentation tables use the new words', () => {
    assert.strictEqual(STATE_PRESENTATION.gated.word, 'Needs setup');
    assert.ok(BOARD_COLUMNS.some((l) => l.label === 'Ready, needs setup'));
  });

  test('conventions.md names the on-screen words beside the internal names', () => {
    const text = fs.readFileSync(path.join(ROOT, 'docs', 'design', 'conventions.md'), 'utf8');
    for (const [word, internal] of [['merge guard', 'merge-gate.js'], ['merge checks', 'gateCommands'], ['held for capacity', 'capacityGate'], ['Needs setup', 'gated']]) {
      assert.ok(text.includes(word) && text.includes(internal), `${word} beside ${internal}`);
    }
  });
});
