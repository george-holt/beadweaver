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

const { CapacityMeters } = load('capacityMeter.tsx');
const { LedgerRow } = load('components.tsx');

const reading = (utilization: number, remainingMs: number) => ({ utilization, resetsAt: new Date(NOW + remainingMs).toISOString() });
const CAPACITY: CapacityReading = {
  window: reading(46, 2.5 * 60 * 60 * 1000),
  week: reading(62, 3.5 * 24 * 60 * 60 * 1000),
  observedAt: new Date(NOW).toISOString(),
  sessionId: 'probe-1',
};

const unescape = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const ledgerHtml = (meters: unknown) =>
  render(
    h(LedgerRow, {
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
    }),
  );

suite('the sidebar strip page: capacity meters (bw-hjrn.16)', () => {
  test('strip.tsx renders the shared CapacityMeters from its view’s capacityMeters, as the panel’s ledger row does', () => {
    const strip = fs.readFileSync(path.join(PAGE, 'strip.tsx'), 'utf8');
    assert.match(strip, /import \{ CapacityMeters \} from '\.\/capacityMeter'/);
    assert.match(strip, /<CapacityMeters meters=\{capacityMeters\} \/>/);
    const components = fs.readFileSync(path.join(PAGE, 'components.tsx'), 'utf8');
    assert.match(components, /<CapacityMeters meters=\{capacityMeters\} \/>/);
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
