import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { buildLifecycle, BUILT_IN_CHECKS, CHECKPOINTS, DEFAULT_LIFECYCLE_SETTINGS, gateMode, LIFECYCLE_GATE_IDS } from '../../gates/lifecycleModel';
import { renderGatesPage } from '../../views/gatesHtml';
import { EVENT_MERGED, EVENT_MERGE_GATE } from '../../dispatch/validations';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const labels = (l: ReturnType<typeof buildLifecycle>, gate: string): string[] => l.gates.find((g) => g.id === gate)!.entries.map((e) => e.label);

suite('gates: lifecycle model', () => {
  test('a project with no settings yields the five gates with today\'s modes', () => {
    const l = buildLifecycle();
    assert.deepStrictEqual(l.gates.map((g) => g.id), [...LIFECYCLE_GATE_IDS]);
    assert.deepStrictEqual(l.gates.map((g) => g.id), ['plan', 'launch', 'merge', 'afterMerge', 'close']);
    const mode = Object.fromEntries(l.gates.map((g) => [g.id, gateMode(g)]));
    assert.deepStrictEqual(mode, { plan: 'human-before', launch: 'automatic', merge: 'human-before', afterMerge: 'automatic', close: 'human-before' });
    const close = l.gates.find((g) => g.id === 'close')!;
    assert.deepStrictEqual(close.entries.map((e) => [e.label, e.mode]), [['Bead close', 'automatic'], ['Epic close', 'human-before']]);
    assert.deepStrictEqual(buildLifecycle(DEFAULT_LIFECYCLE_SETTINGS), l);
  });

  test('AC1: the Permission rules row says in plain words that only the user\'s Merge puts work on main', () => {
    const row = BUILT_IN_CHECKS.find((e) => e.label === 'Permission rules')!;
    assert.strictEqual(row.detail, 'Agents can’t merge their own work into main or mark it Done; only the user’s Merge does that. Edits stay in the bead’s own copy of the code; anything else asks the user');
    assert.ok(!/bd close/.test(row.detail));
  });

  test('validations table entries list under Merge (bead.merge-gate) and After merge (bead.merged)', () => {
    const l = buildLifecycle({
      validations: [
        { name: 'unit', commands: ['npm test'], trigger: 'event', on: EVENT_MERGE_GATE },
        { name: 'e2e', commands: ['npm run e2e'], trigger: 'event', on: EVENT_MERGED },
        { name: 'nightly', commands: ['npm run all'], trigger: 'cron', schedule: '0 3 * * *' },
      ],
      mergePath: 'queue',
      onPostMergeFailure: 'revert',
    });
    assert.ok(labels(l, 'merge').includes('unit') && !labels(l, 'merge').includes('e2e'));
    assert.ok(labels(l, 'afterMerge').includes('e2e') && !labels(l, 'afterMerge').includes('unit'));
    assert.ok(!labels(l, 'merge').includes('nightly') && !labels(l, 'afterMerge').includes('nightly'), 'only event entries are gate entries');
    const unit = l.gates.find((g) => g.id === 'merge')!.entries.find((e) => e.label === 'unit')!;
    assert.deepStrictEqual([unit.type, unit.mode], ['check', 'automatic']);
  });

  test("mergePath 'pr' shows the PR review at Merge; the queue path does not", () => {
    const base = { validations: [], onPostMergeFailure: 'revert' as const };
    assert.ok(labels(buildLifecycle({ ...base, mergePath: 'pr' }), 'merge').includes('PR review'));
    assert.ok(!labels(buildLifecycle({ ...base, mergePath: 'queue' }), 'merge').includes('PR review'));
  });

  test('onPostMergeFailure shows under After merge', () => {
    const fix = buildLifecycle({ validations: [], mergePath: 'queue', onPostMergeFailure: 'fixForward' });
    assert.ok(labels(fix, 'afterMerge').includes('On red main: fix forward'));
    assert.ok(labels(buildLifecycle(), 'afterMerge').includes('On red main: revert'));
  });

  test('the model\'s checkpoints are the rows of docs/design/gates.md "Today", in order and by name', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs', 'design', 'gates.md'), 'utf8');
    const today = doc.slice(doc.indexOf('### The checkpoints'), doc.indexOf('### Not checked today'));
    const rows = [...today.matchAll(/^\| (C\d+) \| \*\*([^*]+)\*\*/gm)].map((m) => ({ id: m[1], name: m[2] }));
    assert.ok(rows.length > 0, 'found the table rows');
    assert.deepStrictEqual(CHECKPOINTS.map((c) => ({ id: c.id, name: c.name })), rows);
    const l = buildLifecycle();
    assert.deepStrictEqual(l.checkpoints.map((c) => c.id), rows.map((r) => r.id));
    // every checkpoint sits in exactly one stage
    assert.deepStrictEqual(l.stages.flatMap((s) => s.checkpoints), rows.map((r) => r.id));
  });

  test('the built-in checks match the numbered items in the "what is checked" cell of C3, C4, C5 and C7', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs', 'design', 'gates.md'), 'utf8');
    const today = doc.slice(doc.indexOf('### The checkpoints'), doc.indexOf('### Not checked today'));
    const itemsIn = (id: string): number => {
      const row = today.split('\n').find((l) => l.startsWith(`| ${id} |`));
      assert.ok(row, `found the ${id} row`);
      const what = row.split(' | ')[2];
      const numbers = [...what.matchAll(/(?:^|\s)(\d+)\. /g)].map((m) => Number(m[1]));
      assert.deepStrictEqual(numbers, numbers.map((_, i) => i + 1), `${id}'s items are numbered 1..n`);
      return Math.max(numbers.length, 1);
    };
    const l = buildLifecycle();
    const built = l.stages.flatMap((s) => s.builtIn);
    for (const id of ['C3', 'C4', 'C5', 'C7']) {
      assert.strictEqual(built.filter((c) => c.checkpoint === id).length, itemsIn(id), `${id} lists one built-in check per item in the spec`);
    }
    assert.ok(built.every((c) => ['C3', 'C4', 'C5', 'C7'].includes(c.checkpoint)), 'no check claims a checkpoint the test does not cover');
    for (const c of built) {
      assert.strictEqual(l.checkpoints.find((k) => k.id === c.checkpoint)!.stage, c.stage, `${c.label} is on its checkpoint's stage`);
    }
  });
});

suite('gates: html', () => {
  const html = renderGatesPage(buildLifecycle({ validations: [{ name: 'unit', commands: ['npm test'], trigger: 'event', on: EVENT_MERGE_GATE }], mergePath: 'pr', onPostMergeFailure: 'revert' }));

  const ICON = /<span class="icon" aria-hidden="true"><svg [^>]*>.*?<\/svg><\/span>/;
  const WORD = /<span class="word">(Approval|Automatic)<\/span>/;
  const stageHtml = (id: string): string => {
    const from = html.indexOf(`data-stage="${id}"`);
    const next = html.indexOf('<li class="stage"', from);
    return html.slice(from, next === -1 ? undefined : next);
  };

  test('every entry renders who checks as a word and an icon, and every stage has at least one', () => {
    const l = buildLifecycle();
    for (const g of l.gates) {
      const sections = html.split(`data-gate="${g.id}"`).slice(1).map((s) => s.slice(0, s.indexOf('</section>')));
      assert.ok(sections.length > 0, `${g.id} is drawn`);
      for (const r of sections.flatMap((s) => s.match(/<li class="entry">.*?<\/li>/g) ?? [])) {
        assert.ok(ICON.test(r) && WORD.test(r), `${g.id} entry shows an icon and a word`);
      }
    }
    for (const s of l.stages) {
      const entries = stageHtml(s.id).match(/<li class="entry">.*?<\/li>/g) ?? [];
      assert.ok(entries.length > 0 && entries.every((r) => ICON.test(r) && WORD.test(r)), `${s.id} shows its checks, automatic ones included`);
    }
  });

  test('every stage is drawn the same: no stage is emphasised by who checks', () => {
    assert.ok(!/gated|border-width: 2px; border-color: var\(--vscode-focusBorder\)/.test(html));
    assert.ok(stageHtml('session').includes('Built-in checks') && stageHtml('verify').includes('Built-in checks'));
  });

  test('approvals sit at Ready to merge, automatic checks at Merge, and a validation shows its commands', () => {
    assert.ok(stageHtml('ready').includes('Merge approval') && !stageHtml('ready').includes('<code>unit</code>'));
    assert.ok(stageHtml('merge').includes('<code>unit</code>') && stageHtml('merge').includes('<code>npm test</code>') && stageHtml('merge').includes('PR review'));
  });

  test('the page needs no key: no legend, and no raw mode names as labels', () => {
    assert.ok(!/legend/i.test(html) && !/Human before/.test(html));
  });

  test('the page has no edit controls and runs no script', () => {
    assert.ok(!/<(input|button|select|textarea|form|script)\b/i.test(html));
    assert.ok(!/contenteditable|onclick/i.test(html));
  });

  test('every region has a unique accessible name that includes its stage label (bw-cjst)', () => {
    const defaults = renderGatesPage(buildLifecycle());
    const l = buildLifecycle();
    const names: string[] = [];
    for (const s of l.stages) {
      const from = defaults.indexOf(`data-stage="${s.id}"`);
      const next = defaults.indexOf('<li class="stage"', from);
      const chunk = defaults.slice(from, next === -1 ? undefined : next);
      for (const m of chunk.matchAll(/<section class="gate"[^>]*aria-label="([^"]*)"/g)) {
        assert.ok(m[1].includes(s.label), `"${m[1]}" includes its stage label "${s.label}"`);
        names.push(m[1]);
      }
    }
    assert.ok(names.length > l.stages.length, 'regions were found');
    assert.deepStrictEqual(names.filter((n, i) => names.indexOf(n) !== i), [], 'no two regions share a name');
  });

  test('draws every stage in order with its checkpoints, and the validation names, escaped', () => {
    const l = buildLifecycle();
    assert.deepStrictEqual([...html.matchAll(/data-stage="([^"]+)"/g)].map((m) => m[1]), l.stages.map((s) => s.id));
    for (const c of CHECKPOINTS) {
      assert.ok(new RegExp(`data-checkpoints="([^"]* )?${c.id}( [^"]*)?"`).test(html), `${c.id} is on a stage`);
    }
    assert.ok(html.includes('<code>unit</code>') && html.includes('PR review'));
    const evil = renderGatesPage(buildLifecycle({ validations: [{ name: '<b>x</b>', commands: ['c'], trigger: 'event', on: EVENT_MERGE_GATE }], mergePath: 'queue', onPostMergeFailure: 'revert' }));
    assert.ok(!evil.includes('<b>x</b>') && evil.includes('&lt;b&gt;x&lt;/b&gt;'));
  });
});
