import * as assert from 'assert';
import * as fs from 'fs';
import { Module } from 'module';
import * as path from 'path';
import * as esbuildLib from 'esbuild';
import { h } from 'preact';
import { CapacityReading } from '../../../dispatch/capacity';
import { buildCapacityMeters } from '../../../views/dispatchPanelModel';
import { NOW } from '../dispatch/model/fixture';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const render = require('preact-render-to-string') as (vnode: unknown) => string;

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const PAGE = path.join(ROOT, 'webview', 'dispatch');

/** Compiles a webview module to in-memory CommonJS and loads it (dispatchPolish.test.ts's approach: webview/ is outside tsc's rootDir). */
function load(file: string): any {
  const entryFile = path.join(PAGE, file);
  const result = esbuildLib.buildSync({
    entryPoints: [entryFile],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    external: ['preact', 'preact/hooks', 'preact/jsx-runtime'],
    loader: { '.css': 'empty' },
    logLevel: 'silent',
  });
  const mod = new Module(entryFile, undefined);
  mod.filename = entryFile;
  (mod as any).paths = (Module as any)._nodeModulePaths(path.dirname(entryFile));
  (mod as any)._compile(result.outputFiles[0].text, entryFile);
  return mod.exports;
}

const { CapacityMeters, CapacityWarningRow } = load('capacityMeter.tsx');
const { LedgerRow } = load('components.tsx');
const { CapacityStatementRow, restoreStatementOpen } = load('capacityStatement.tsx');

const reading = (utilization: number, remainingMs: number) => ({ utilization, resetsAt: new Date(NOW + remainingMs).toISOString() });
const CAPACITY: CapacityReading = {
  window: reading(46, 2.5 * 60 * 60 * 1000),
  week: reading(62, 3.5 * 24 * 60 * 60 * 1000),
  observedAt: new Date(NOW).toISOString(),
  sessionId: 'probe-1',
};

const unescape = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const ledgerProps = (meters: unknown) => ({
  stateBar: [],
  capacityMeters: meters,
  pools: [],
  canSling: true,
  epicPinned: false,
  onPin: () => {},
  onHover: () => {},
  onClear: () => {},
  onSling: () => {},
  onGoTo: () => {},
  onCreateIssue: () => {},
});
const ledgerHtml = (meters: unknown) => render(h(LedgerRow, ledgerProps(meters)));

suite('the sidebar strip page: capacity meters (bw-hjrn.16)', () => {
  test('strip.tsx renders the shared CapacityMeters from its view’s capacityMeters, as the panel’s ledger row does', () => {
    const strip = fs.readFileSync(path.join(PAGE, 'strip.tsx'), 'utf8');
    assert.match(strip, /import \{ CapacityMeters(, CapacityWarningRow)? \} from '\.\/capacityMeter'/);
    assert.match(strip, /<CapacityMeters meters=\{capacityMeters\}( apiBudget=\{apiBudget\})? \/>/);
    const components = fs.readFileSync(path.join(PAGE, 'components.tsx'), 'utf8');
    assert.match(components, /<CapacityMeters meters=\{capacityMeters\}( apiBudget=\{apiBudget\})? \/>/);
  });

  test('with a reading: Window then Week, each with label, value, used and projected bar, and the as-of tooltip', () => {
    const meters = buildCapacityMeters(CAPACITY, NOW);
    const html = render(h(CapacityMeters, { meters }));
    const labels = [...html.matchAll(/<span class="capacity-meter-label">([^<]*)<\/span>/g)].map((m) => m[1]);
    assert.deepStrictEqual(labels, ['Window', 'Week']);
    for (const m of meters) {
      assert.ok(html.includes(`>${m.usedLabel}</span>`), `value "${m.usedLabel}"`);
      assert.ok(unescape(html).includes(`title="${m.tooltip}"`), `tooltip "${m.tooltip}"`);
      assert.ok(m.projection, 'the fixture is past the projection threshold');
      assert.ok(html.includes(`>${m.projection!.label}</span>`), `projection "${m.projection!.label}"`);
    }
    assert.strictEqual((html.match(/class="capacity-meter-used"/g) ?? []).length, 2, 'a used bar each');
    assert.strictEqual((html.match(/class="capacity-meter-projected"/g) ?? []).length, 2, 'a projected bar each');
  });

  test('with no reading: "No reading" and the panel’s "no capacity reading yet" tooltip instead of a zero bar', () => {
    const meters = buildCapacityMeters(undefined, NOW);
    const html = render(h(CapacityMeters, { meters }));
    assert.strictEqual((html.match(/<span class="capacity-meter-row2"[^>]*>No reading<\/span>/g) ?? []).length, 2);
    assert.match(html, /5-hour window: no capacity reading yet/);
    assert.match(html, /7-day window: no capacity reading yet/);
    assert.doesNotMatch(html, /capacity-meter-used"/, 'no used bar drawn');
    assert.doesNotMatch(html, /0% used/);
  });

  test('the strip’s meters are the panel’s own words: the same markup the ledger row renders', () => {
    for (const capacity of [CAPACITY, undefined]) {
      const meters = buildCapacityMeters(capacity, NOW);
      const strip = render(h(CapacityMeters, { meters }));
      assert.ok(ledgerHtml(meters).includes(strip), 'the ledger row contains the strip’s meter markup verbatim');
    }
  });
});

suite('the sidebar strip page: the weekly statement as a disclosure row (bw-yhzq)', () => {
  const STATEMENT = { row: 'Last week: 66% unused · about $15 of your plan', detail: ['5% beads · 24% other use · 5% reserve', 'This month: about $40 of your plan unused'] };
  const html = (open: boolean, statement = STATEMENT) => render(h(CapacityStatementRow, { statement, open, onToggle: () => {} }));

  test('starts collapsed: one button row with a chevron and the week and unused percent, no list', () => {
    const out = html(false);
    assert.match(out, /<button[^>]*class="capacity-statement-row"/);
    assert.match(out, /codicon-chevron-right/);
    assert.ok(out.includes('Last week: 66% unused'), out);
    assert.doesNotMatch(out, /<ul|<li/);
  });

  test('the row states its open state for screen readers and names what it controls', () => {
    assert.match(html(false), /aria-expanded="false"/);
    assert.match(html(true), /aria-expanded="true"/);
    assert.match(html(true), /aria-controls="capacity-statement-detail"/);
  });

  test('the row is a native button, so Enter and Space activate it as well as the pointer; click calls onToggle', () => {
    let toggled = 0;
    const vnode = CapacityStatementRow({ statement: STATEMENT, open: false, onToggle: () => toggled++ }) as any;
    const button = vnode.props.children[0];
    assert.strictEqual(button.type, 'button');
    button.props.onClick();
    assert.strictEqual(toggled, 1);
  });

  test('with a price the collapsed row ends the dollars "of your plan", in whole dollars', () => {
    const out = html(false);
    assert.ok(out.includes('about $15 of your plan'), out);
    assert.doesNotMatch(out, /\$\d+\.\d\d/);
  });

  test('with no price the collapsed row is the percent only and the prompt shows only when opened', () => {
    const noPrice = { row: 'Last week: 66% unused', detail: ['5% beads · 24% other use · 5% reserve', 'Set beadweaver.capacity.planMonthlyPrice to see the unused share as dollars of your plan.'] };
    assert.doesNotMatch(html(false, noPrice), /\$|Set beadweaver/);
    assert.ok(html(true, noPrice).includes('Set beadweaver.capacity.planMonthlyPrice'));
  });

  test('opened it adds exactly the two detail lines, and neither repeats the row’s percent or dollars', () => {
    const out = html(true);
    assert.strictEqual((out.match(/<li/g) ?? []).length, 2);
    assert.match(out, /codicon-chevron-down/);
    assert.ok(out.includes('5% beads · 24% other use · 5% reserve'));
    assert.ok(out.includes('This month: about $40 of your plan unused'));
    assert.strictEqual((out.match(/66% unused/g) ?? []).length, 1, 'the unused percent once');
    assert.strictEqual((out.match(/\$15\b/g) ?? []).length, 1, 'the unused dollars once');
  });

  test('the open choice comes back from persisted state; anything else is collapsed', () => {
    assert.strictEqual(restoreStatementOpen(true), true);
    for (const bad of [undefined, false, 'true', 1, null, {}]) {
      assert.strictEqual(restoreStatementOpen(bad), false, String(bad));
    }
  });

  test('strip.tsx renders the row from its view, persists the choice in webview state and starts from it', () => {
    const strip = fs.readFileSync(path.join(PAGE, 'strip.tsx'), 'utf8');
    assert.match(strip, /<CapacityStatementRow statement=\{capacityStatement\} open=\{statementOpen\} onToggle=\{toggleStatement\} \/>/);
    assert.match(strip, /restoreStatementOpen\(\(vscode\.getState\(\)/);
    assert.match(strip, /vscode\.setState\(\{[^}]*statementOpen: next/);
  });
});

suite('the sidebar strip page: the low-fuel row and the reserve zone (bw-hjrn.9)', () => {
  const WARNING = { text: 'Week runs out ~Wed 14:00 at this pace; resets Thu 09:00', hint: 'Nothing is stopped: sling less.', tooltip: 'An estimate.' };

  test('strip.tsx and the ledger row both render the shared CapacityWarningRow from their view’s capacityWarning', () => {
    assert.match(fs.readFileSync(path.join(PAGE, 'strip.tsx'), 'utf8'), /<CapacityWarningRow warning=\{capacityWarning\} \/>/);
    assert.match(fs.readFileSync(path.join(PAGE, 'components.tsx'), 'utf8'), /<CapacityWarningRow warning=\{capacityWarning\} \/>/);
  });

  test('the row shows its words and what to do, with an icon, not colour alone; the ledger row carries the same markup', () => {
    const row = render(h(CapacityWarningRow, { warning: WARNING }));
    assert.ok(row.includes(`>${WARNING.text}</span>`), row);
    assert.ok(row.includes(`>${WARNING.hint}</span>`), row);
    assert.match(row, /codicon-warning/);
    assert.match(row, /role="status"/);
    const meters = buildCapacityMeters(CAPACITY, NOW);
    assert.ok(render(h(LedgerRow, { ...ledgerProps(meters), capacityWarning: WARNING })).includes(row), 'the ledger row contains the strip’s row verbatim');
  });

  test('no warning, no row', () => {
    assert.strictEqual(render(h(CapacityWarningRow, { warning: undefined })), '');
    assert.doesNotMatch(ledgerHtml(buildCapacityMeters(CAPACITY, NOW)), /capacity-warning/);
  });

  test('a meter with a reserve draws the zone from its start, and names it in words for hover and screen readers', () => {
    const meters = buildCapacityMeters(CAPACITY, NOW, { windowPercent: 15, weekPercent: 10 });
    const html = unescape(render(h(CapacityMeters, { meters })));
    assert.match(html, /class="capacity-meter-reserve" style="left:\s?85%;?"/);
    assert.match(html, /class="capacity-meter-reserve" style="left:\s?90%;?"/);
    assert.ok(html.includes('The user\'s 15% reserve starts at 85%'), html);
    assert.ok(html.includes('The user\'s 10% reserve starts at 90%'), html);
    assert.doesNotMatch(render(h(CapacityMeters, { meters: buildCapacityMeters(CAPACITY, NOW) })), /capacity-meter-reserve/, 'no reserve given, no zone');
  });
});
