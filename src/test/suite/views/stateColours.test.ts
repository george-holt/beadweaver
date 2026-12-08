import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { STATE_PRESENTATION, WAITING_REASON_PRESENTATION, stateIconOf } from '../../../dispatch/model/dispatch';
import { STATE_COLOURS, stateCssBlock, stateCssVar, stateToken, tokenCss } from '../../../dispatch/model/stateColours';
import { PRESENTATION } from '../../../views/needsYouModel';

/**
 * One colour per state (bw-hfze.7, docs/design/conventions.md "State colours"): the table in `stateColours.ts` is the
 * only source; the doc prints it, the stylesheets define `--st-*` from it, and the tree icons read it.
 */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

suite('state colours (bw-hfze.7)', () => {
  test('no colour means two things: every token and every icon is on exactly one row', () => {
    const tokens = STATE_COLOURS.map((c) => c.token);
    assert.deepStrictEqual(tokens, [...new Set(tokens)], 'a theme token is on two rows');
    const keys = STATE_COLOURS.map((c) => c.key);
    assert.deepStrictEqual(keys, [...new Set(keys)], 'a key is on two rows');
  });

  test('every state row has a non-colour cue and a surface list', () => {
    for (const c of STATE_COLOURS) {
      assert.ok(c.icon !== '', `${c.key} has no icon`);
      assert.ok(c.surfaces !== '', `${c.key} names no surface`);
    }
  });

  test('conventions.md prints the table: one row per entry with its token, icon and surfaces', () => {
    const doc = read('docs/design/conventions.md');
    const at = doc.indexOf('## State colours');
    assert.ok(at >= 0, 'conventions.md has no "State colours" section');
    const section = doc.slice(at, doc.indexOf('\n## ', at + 5) === -1 ? undefined : doc.indexOf('\n## ', at + 5));
    for (const c of STATE_COLOURS) {
      const row = section.split('\n').find((l) => l.startsWith('|') && l.includes(`\`${c.token}\``));
      assert.ok(row, `no row for ${c.word} (${c.token})`);
      assert.ok(row.includes(c.word), `${c.token} row does not say ${c.word}`);
      assert.ok(row.includes(`\`${c.icon}\``), `${c.word} row does not name its icon ${c.icon}`);
      assert.ok(row.includes(c.surfaces), `${c.word} row does not list its surfaces`);
    }
  });

  test('the tier-1 state words are all rows', () => {
    const words = STATE_COLOURS.filter((c) => c.kind === 'state').map((c) => c.word);
    for (const w of ['Needs the user', 'Working', 'Queued', 'Ready', 'Waiting on other beads', 'Done']) {
      assert.ok(words.includes(w), `no row for ${w}`);
    }
  });

  test('each stylesheet that colours state defines --st-* from the table, verbatim', () => {
    for (const css of ['webview/dispatch/dispatch.css', 'webview/dispatch/strip.css', 'webview/planning/planning.css']) {
      const text = read(css);
      for (const c of STATE_COLOURS) {
        const decl = `${stateCssVar(c.key)}: ${tokenCss(c.token)};`;
        assert.ok(text.includes(decl), `${css} does not define ${decl}`);
      }
    }
    assert.ok(stateCssBlock().includes('--st-needs-user: var(--vscode-charts-orange);'));
  });

  test('tree icons: every Needs the user reason is in the Needs the user colour, and no other state uses it', () => {
    const needs = stateToken('needs-user');
    const reasons = Object.keys(WAITING_REASON_PRESENTATION).filter((r) => r !== 'ready-to-merge') as Array<'question' | 'blocked' | 'checks-failed' | 'criteria-unmet' | 'conflict' | 'permission' | 'ai-review'>;
    for (const reason of reasons) {
      assert.strictEqual(stateIconOf({ state: 'needs-input', waitingReason: reason }).color, needs, reason);
    }
    assert.strictEqual(STATE_PRESENTATION['awaiting-merge'].color, needs);
    assert.strictEqual(STATE_PRESENTATION.review.color, needs);
    assert.strictEqual(STATE_PRESENTATION['in-session'].color, stateToken('working'));
    assert.strictEqual(STATE_PRESENTATION.queued.color, stateToken('queued'));
    assert.strictEqual(STATE_PRESENTATION.ready.color, stateToken('ready'));
    assert.strictEqual(STATE_PRESENTATION.waiting.color, stateToken('waiting'));
    assert.strictEqual(STATE_PRESENTATION.gated.color, stateToken('needs-setup'));
    const rows = Object.entries(STATE_PRESENTATION).filter(([, p]) => p.color === needs).map(([s]) => s);
    for (const s of rows) {
      assert.ok(['session-lost', 'runner-offline', 'needs-input', 'failed', 'awaiting-merge', 'review'].includes(s), `${s} wears the Needs the user colour`);
    }
  });

  test('a gated bead is Needs setup on every surface: its Needs the user row and its card, not grey or uncoloured', () => {
    // The 2026-12-08 screenshots showed demo-idea1 (needs-design) uncoloured in the sidebar and grey on the Now card,
    // while the state bar painted Needs planning yellow: one state, three colours.
    assert.strictEqual(PRESENTATION['gate-label'].color, stateToken('needs-setup'));
    const css = read('webview/dispatch/dispatch.css');
    assert.match(css, /\.card\.state-gated\s*\{[^}]*--kc:\s*var\(--st-needs-setup\);/);
  });
});
