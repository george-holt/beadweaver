import * as assert from 'assert';
import * as fs from 'fs';
import { Module } from 'module';
import * as path from 'path';
import * as esbuildLib from 'esbuild';
import { h } from 'preact';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { buildDispatchView } from '../../../views/dispatchPanelModel';
import { NOW, bead, blocks } from '../dispatch/model/fixture';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const render = require('preact-render-to-string') as (vnode: unknown) => string;

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const ENTRY = path.join(ROOT, 'webview', 'dispatch', 'planner.tsx');

function loadPlanner(): any {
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

const { Planner } = loadPlanner();

/** The slot planner explains itself (bw-zbuj): what a slot is, why the batch is pre-filled, what Start does. */
suite('Planner copy (bw-zbuj)', () => {
  const issues = [
    bead('bw-r1', { parent: 'bw-e1' }),
    bead('bw-r2', { priority: 3 }),
    bead('bw-e1', { issueType: 'epic', title: 'Alpha' }),
    bead('bw-w1', { dependencies: blocks('bw-r1') }),
    bead('bw-run', { status: 'in_progress', labels: ['dispatch-running'] }),
    bead('bw-hm', { status: 'in_progress', labels: ['dispatch-needs-merge'] }),
  ];
  const prefs = (over: Partial<DispatchPrefs> = {}): DispatchPrefs => ({ rankMode: 'epic', cap: 4, gateLabels: [], staleAfterDays: 5, ...over });
  const view = (over: Partial<DispatchPrefs> = {}, list = issues) => buildDispatchView(deriveDispatch({ issues: list, liveSessions: new Set(), now: NOW }, prefs(over)), undefined);
  const html = (over: Partial<DispatchPrefs> = {}, list = issues) => render(h(Planner, { view: view(over, list), onPick: () => {}, onSling: () => {} })) as string;
  const text = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

  test('AC1/AC2: a sentence states the job, and the count names its unit', () => {
    const t = text(html());
    assert.match(t, /Choose which ready beads start in the free session slots, each in its own agent session\./);
    assert.match(t, /\d+ of \d+ session slots free/);
  });

  test('AC3: "opens" and "lands" no longer appear on the page; "Frees" does', () => {
    const t = text(html());
    assert.doesNotMatch(t, /\b(opens|lands)\b/i);
    assert.match(t, /Finishing this batch frees \d+ beads?/);
  });

  test('AC4: an unedited batch says Beadweaver suggested it, the top N by rank, and the rank mode', () => {
    const v = view();
    const t = text(html());
    assert.match(t, new RegExp(`Beadweaver suggested this batch: the top ${v.planner.batch.length} ready beads by rank \\(epic-first\\)`));
    assert.match(text(html({ rankMode: 'priority' })), /\(priority-first\)/);
  });

  test('AC5: the edited line and Reset sit together in the source', () => {
    const page = fs.readFileSync(ENTRY, 'utf8');
    assert.match(page, /The user edited this batch[\s\S]*?Reset to suggestion/);
  });

  test('AC6: the slot strip has a heading and each card a text status', () => {
    const t = text(html());
    assert.match(t, /Session slots/);
    assert.match(t, /Running/);
    assert.match(t, /In this batch/);
    assert.match(t, /Free/);
  });

  test('AC7: the held strip has a heading saying its beads are already dispatched and not in a running session', () => {
    assert.match(text(html()), /Held beads[\s\S]*already dispatched[\s\S]*not in a running session/i);
  });

  test('AC8: column headers, with Frees showing each candidate count', () => {
    const s = html();
    const heads = [...s.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]);
    assert.deepStrictEqual(heads, ['Rank', 'Priority', 'Bead', 'Epic', 'Frees', 'In batch']);
    const row = /<tr[^>]*>(?:(?!<\/tr>)[\s\S])*bw-r1[\s\S]*?<\/tr>/.exec(s)![0];
    assert.match(text(row), /\b1\b[\s\S]*Remove/);
  });

  test('AC9: a full batch says so and the disabled Add buttons point at the line', () => {
    const s = html({ cap: 3 }, [...issues, bead('bw-r3', { priority: 4 })]); // one running leaves 2 free slots; 3 ready beads, so one stays an Add
    assert.match(text(s), /The batch is full\. Remove a bead to make room for another\./);
    const id = /id="([^"]+)"[^>]*>The batch is full/.exec(s)![1];
    assert.match(s, new RegExp(`aria-describedby="${id}"`));
  });

  test('AC10: Start N sessions (singular for one), disabled with a visible reason when empty', () => {
    assert.match(text(html({ cap: 2 })), /Start 1 session\b(?!s)/);
    assert.match(text(html()), /Start 2 sessions/);
    const none = text(html({}, [bead('bw-e1', { issueType: 'epic' })]));
    assert.match(none, /Start 0 sessions/);
    assert.match(none, /No ready bead to start\./);
    assert.match(text(html({ cap: 3 }, [...issues, bead('bw-r3', { priority: 4 })])), /Start 2 sessions/);
  });

  test('AC11: zero free slots says all session slots are in use and when one frees', () => {
    assert.match(text(html({ cap: 2 }, [...issues, bead('bw-run2', { status: 'in_progress', labels: ['dispatch-running'] })])), /All session slots are in use\. A slot frees when a running session ends\./);
  });

  test('AC13: the valve heading is literal, with a sentence', () => {
    const t = text(html());
    assert.match(t, /Held beads that free the most work/);
    assert.match(t, /Finishing these unblocks waiting beads without starting a session/);
    assert.doesNotMatch(t, /release valve/i);
  });

  test('AC14: with no ready beads the page says why and names one next action', () => {
    assert.match(text(html({}, [bead('bw-e1', { issueType: 'epic' })])), /No ready beads: every open bead is waiting, held or running\. Next: open the Dispatch panel and clear what blocks a bead\./);
  });

  test('AC15: a polite live region announces the batch', () => {
    const s = html();
    assert.match(s, /role="status"[^>]*aria-live="polite"|aria-live="polite"[^>]*role="status"/);
    assert.match(text(s), /Batch: \d+ of \d+ slots filled/);
  });

  test('AC16: no "you"/"your" in the page strings; no hard-coded colours in planner.css', () => {
    assert.doesNotMatch(text(html()), /\byou(r|rs)?\b/i);
    const css = fs.readFileSync(path.join(ROOT, 'webview', 'dispatch', 'planner.css'), 'utf8');
    assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  });
});
