import * as assert from 'assert';
import { Module } from 'module';
import * as path from 'path';
import * as esbuildLib from 'esbuild';
import { h } from 'preact';
import { ALL_BOARD } from '../../../views/planningModel';
import { PlanningView, SortDirection, SortKey, buildPlanningView } from '../../../views/planningPanelModel';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const render = require('preact-render-to-string') as (vnode: unknown) => string;

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const ENTRY = path.join(ROOT, 'webview', 'planning', 'progress.tsx');

function loadProgress(): any {
  const result = esbuildLib.buildSync({
    entryPoints: [ENTRY],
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
  const mod = new Module(ENTRY, undefined);
  mod.filename = ENTRY;
  (mod as any).paths = (Module as any)._nodeModulePaths(path.dirname(ENTRY));
  (mod as any)._compile(result.outputFiles[0].text, ENTRY);
  return mod.exports;
}

const { Progress } = loadProgress();

suite('Planning Progress tab sort buttons (bw-tjpj)', () => {
  const base = buildPlanningView(
    { epics: [], noEpic: { title: 'No epic', closed: false, done: 0, inProgress: 0, blocked: 0, ready: 0, total: 0, percentDone: 0, burnup: [] }, buckets: new Map() },
    false,
    'priority',
    { candidates: [], slots: 1 },
    { columns: [], filter: ALL_BOARD, epicOptions: [], typeOptions: [], ids: [] },
  );
  const buttons = (sort: SortKey, sortDirection: SortDirection): string[] => {
    const view: PlanningView = { ...base, sort, sortDirection };
    const html = render(h(Progress, { view, onIncludeClosed: () => {}, onSort: () => {}, onOpen: () => {} }));
    return html.match(/<button[^]*?<\/button>/g) ?? [];
  };

  for (const [direction, arrow, word] of [['asc', 'codicon-arrow-up', 'ascending'], ['desc', 'codicon-arrow-down', 'descending']] as const) {
    test(`the active button shows an ${arrow} arrow and is named ${word}; the others show neither`, () => {
      const [priority, percent, activity] = buttons('percentDone', direction);
      assert.ok(percent.includes(`aria-label="Percent done, ${word}"`), percent);
      assert.ok(percent.includes(arrow), percent);
      assert.ok(/<span[^>]*aria-hidden="true"/.test(percent), percent);
      for (const other of [priority, activity]) {
        assert.ok(!/codicon|aria-label|ascending|descending/.test(other), other);
      }
    });
  }
});
