import * as assert from 'assert';
import { Module } from 'module';
import * as path from 'path';
import * as esbuildLib from 'esbuild';
import { h } from 'preact';
import { DependencyView } from '../../../views/dependencyViewModel';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const render = require('preact-render-to-string') as (vnode: unknown) => string;

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const DEP_GRAPH_FILE = path.join(ROOT, 'webview', 'dispatch', 'depGraph.tsx');

/**
 * `webview/dispatch/depGraph.tsx` bundled to CommonJS and loaded, as depBeadEdges.test.ts does for its sibling. Its
 * stylesheet is empty, and the layout loader (which reads `document.currentScript` at load) is a stub: the markup
 * rendered here is the first paint, before any layout has run.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function loadDepGraph(): any {
  const result = esbuildLib.buildSync({
    entryPoints: [DEP_GRAPH_FILE],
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
  const mod = new Module(DEP_GRAPH_FILE, undefined);
  mod.filename = DEP_GRAPH_FILE;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (mod as any).paths = (Module as any)._nodeModulePaths(path.dirname(DEP_GRAPH_FILE));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  // The layout loader reads `document.currentScript` when it loads; there is no page here, so it finds none.
  const g = globalThis as { document?: unknown };
  const had = g.document;
  g.document = { currentScript: null };
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (mod as any)._compile(result.outputFiles[0].text, DEP_GRAPH_FILE);
  } finally {
    g.document = had;
  }
  return mod.exports;
}

const EMPTY: DependencyView = { groups: [], groupLines: [], beads: [], lines: [] } as unknown as DependencyView;

suite('DepGraph: the beads level is the only level (bw-zcgp)', () => {
  test('first paint is the beads level: no level switch and no layout toggle', () => {
    const { DepGraph } = loadDepGraph();
    const beads = render(h(DepGraph, { epics: [], dependencies: EMPTY }));
    assert.ok(beads.includes('Laying out the beads'), `premise: it is the beads level: ${beads}`);
    assert.ok(!beads.includes('dep-level-toggle'), `a level switch is still drawn: ${beads}`);
    assert.ok(!beads.includes('dep-layout-toggle'), `a layout toggle is still drawn: ${beads}`);
  });

  test('a saved state from the epics level still opens at the beads level', () => {
    const { DepGraph } = loadDepGraph();
    const beads = render(h(DepGraph, { epics: [], dependencies: EMPTY, saved: { level: 'epics', scale: 1 } }));
    assert.ok(beads.includes('Laying out the beads'), `not the beads level: ${beads}`);
    assert.ok(!beads.includes('Laying out the epics'), `the epics level was drawn: ${beads}`);
  });
});
