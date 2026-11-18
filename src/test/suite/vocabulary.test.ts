import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { STATE_PRESENTATION, VISIBLE_GROUP_LABEL } from '../../dispatch/model/dispatch';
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

/**
 * The waiting group is named "Needs the user", never "Needs you" / "Waiting on you" (bw-bymr, docs/design/conventions.md
 * "Vocabulary", the party-naming rule bw-bztz forbids "you" on screen). The pattern is case-insensitive and covers the count
 * ("N need you") too. actionCatalogue.ts is skipped: its strings are developer-facing reasons for a lint, not a screen.
 */
const OLD_WAITING_WORDS = /\b(needs?|waiting on|waits on|waiting for) you\b/i;
const NOT_SCREENS = new Set(['actionCatalogue.ts']);

const waitingFilesToScan = (): string[] => {
  const ts = (dir: string, ext: string): string[] => fs.readdirSync(dir).filter((f) => f.endsWith(ext) && !NOT_SCREENS.has(f)).map((f) => path.join(dir, f));
  return [
    ...ts(path.join(SRC, 'views'), '.ts'),
    path.join(SRC, 'dispatch', 'model', 'dispatch.ts'),
    ...ts(path.join(ROOT, 'webview', 'dispatch'), '.tsx'),
    path.join(ROOT, 'package.json'),
  ];
};

/** Every string literal on a code line (outside comments and imports) that uses an old waiting word. */
const oldWaitingLiterals = (file: string): Array<{ line: number; text: string }> => {
  const out: Array<{ line: number; text: string }> = [];
  const isJson = file.endsWith('.json');
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((raw, i) => {
    const t = raw.trim();
    if (!isJson && (t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('import ') || /\bfrom\s+['"]/.test(t))) { return; }
    for (const m of raw.replace(/\$\{[^}]*\}/g, '').matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`\n]*)`/g)) {
      const text = m[1] ?? m[2] ?? m[3] ?? '';
      if (OLD_WAITING_WORDS.test(text)) { out.push({ line: i + 1, text }); }
    }
  });
  return out;
};

suite('vocabulary: the waiting group says "Needs the user", never "Needs you" (bw-bymr)', () => {
  test('no view model, webview or manifest string says Needs you / Need you / Waiting on you', () => {
    const found = waitingFilesToScan().flatMap((f) => oldWaitingLiterals(f).map((g) => `${path.relative(ROOT, f)}:${g.line}: ${g.text}`));
    assert.deepStrictEqual(found, []);
  });

  test('the shipped words are the Vocabulary section\'s', () => {
    assert.strictEqual(STATE_PRESENTATION['needs-input'].word, 'Waiting on the user');
    assert.strictEqual(VISIBLE_GROUP_LABEL.waitingOnYou, 'Waiting on the user');
  });

  test('the guard scan fails on an old word', () => {
    assert.ok(OLD_WAITING_WORDS.test('Needs you') && OLD_WAITING_WORDS.test('2 need you') && OLD_WAITING_WORDS.test('Waiting on you · Question'));
    assert.ok(!OLD_WAITING_WORDS.test('Needs the user') && !OLD_WAITING_WORDS.test('2 need the user'));
  });
});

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
