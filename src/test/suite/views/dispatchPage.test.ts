import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchStore } from '../../../dispatch/store';
import { CENTRE_VIEWS } from '../../../views/centreView';
import { DispatchPanel, DispatchPanelDeps } from '../../../views/dispatchPanel';
import { webviewErrors } from '../../../views/webviewErrors';
import { LIVE_SESSIONS, bead, blocks, syntheticIssues } from '../dispatch/model/fixture';

/**
 * bw-eekz: the real Dispatch page (dist/webview/dispatch.js, built by pretest) in a real webview, unlike
 * dispatchPanel.test.ts, whose page never loads. The host cannot click the page, so errors are provoked through
 * what it can send: a model the page cannot render, and one its message handler cannot read.
 */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(what: string, read: () => boolean, timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!read()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await sleep(50);
  }
}

function harness() {
  let issues: Issue[] = syntheticIssues();
  let failing = false;
  const listeners: Array<() => void> = [];
  const store = new DispatchStore(
    {
      get: async () => {
        if (failing) {
          throw new Error('bd is gone');
        }
        return issues;
      },
      onDidChange: (cb) => (listeners.push(cb), { dispose: () => undefined }) },
    { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
    () => ({ rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 }),
  );
  const lines: string[] = [];
  let readies = 0;
  const deps: DispatchPanelDeps = {
    store,
    extensionUri: vscode.Uri.file(ROOT),
    execute: async () => undefined,
    reveal: async () => true,
    reorder: async () => ({ ok: true }),
    lastLookAt: { get: () => undefined, set: () => undefined },
    output: { error: (line) => void lines.push(line), show: () => undefined },
    warn: async () => undefined,
  };
  const setIssues = async (next: Issue[]) => {
    issues = next;
    listeners.forEach((l) => l());
    await store.refresh();
  };
  const failReads = (on: boolean) => {
    failing = on;
  };
  return { store, deps, lines, setIssues, failReads, readies: () => readies, countReady: () => readies++ };
}

/** The real page, open and past its `ready`. */
async function openPage(h = harness()) {
  await h.store.refresh();
  const panel = DispatchPanel.show(h.deps);
  const handle = panel.handleMessage.bind(panel);
  panel.handleMessage = async (m: unknown) => {
    if ((m as { type?: unknown } | null)?.type === 'ready') {
      h.countReady();
    }
    return handle(m);
  };
  await until("the page's ready", () => h.readies() > 0);
  return { ...h, panel };
}

suite('the real Dispatch page reports its errors (bw-eekz)', function () {
  this.timeout(90000);
  teardown(async () => {
    DispatchPanel.current?.panel.dispose();
    webviewErrors.clear();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(50);
  });

  test('AC1: a model the page cannot render is reported with its stack, from the error boundary', async () => {
    const { panel, lines } = await openPage();
    await panel.panel.webview.postMessage({ type: 'model', view: { ids: [], beads: [] } });
    await until('a webviewError line', () => lines.length > 0);
    assert.match(lines[0], /^webviewError \(Dispatch, view now, centre \w+, from render\): /, `caught by the error boundary: ${lines[0]}`);
    assert.match(lines[0], /\n.*\bat\b/, `a stack follows the message: ${lines[0]}`);
    assert.strictEqual(panel.webviewErrorCount, lines.length);
    assert.strictEqual(lines.length, 1, `one report, not one per re-render: ${lines.join('\n---\n')}`);
  });

  test('AC2: an uncaught error in the page\'s message handler is reported', async () => {
    const { panel, lines } = await openPage();
    await panel.panel.webview.postMessage({ type: 'model' });
    await until('a webviewError line', () => lines.length > 0);
    assert.match(lines[0], /^webviewError \(Dispatch, view now, centre \w+, from error\): .*reading 'ids'/, lines[0]);
    assert.match(lines[0], /\n.*\bat\b/, `a stack follows the message: ${lines[0]}`);
  });

  test('AC4: switching every centre view while the store data changes records no webviewError', async () => {
    const h = harness();
    const { panel, lines, setIssues } = await openPage(h);
    const all = syntheticIssues();
    for (const [n, { id }] of CENTRE_VIEWS.entries()) {
      panel.showCentre(id);
      await setIssues(n % 2 === 0 ? all.slice(0, Math.max(1, all.length - n - 1)) : all);
      await sleep(150);
      h.store.select(all[n % all.length].id);
      await sleep(150);
    }
    // A round trip the page answers only once it has handled everything sent before it: an epic spotlight,
    // then a probe of its viewport. Then a beat for the render that follows, whose errors would post after it.
    panel.spotlight({ epic: h.store.model!.epics[0].id });
    await panel.probeView();
    await sleep(500);
    assert.deepStrictEqual(lines, []);
    assert.strictEqual(webviewErrors.count(), 0);
  });
});

suite('Dispatch page: probeView (bw-mysd.2)', function () {
  this.timeout(90000);
  teardown(async () => {
    DispatchPanel.current?.panel.dispose();
    webviewErrors.clear();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(50);
  });

  test('the page answers probeView with its viewport', async () => {
    const { panel } = await openPage();
    const probe = await panel.probeView();
    assert.strictEqual(probe.type, 'viewProbe');
    assert.ok(probe.page, 'the page pane is on screen');
    assert.ok(probe.centre, 'a centre is reported');
    assert.ok(probe.zoom > 0);
    assert.strictEqual(probe.stale, false);
  });

  test('bw-rdad AC6: the real page draws one tablist in order Now..Beads, and a cross-tab nudge lands on the right tab', async () => {
    const { panel } = await openPage();
    let probe = await panel.probeView();
    assert.deepStrictEqual(probe.tabs.labels, ['Now', 'Graph', 'Dependencies', 'Focus', 'Matrix', 'Beads']);
    assert.strictEqual(probe.tabs.selected, 'Now');
    assert.strictEqual(probe.tabs.tablists, 1);
    // A cross-tab nudge (the host's showCentre, as the Planning panel's "open Dispatch" sends it) goes straight to that tab.
    panel.showCentre('matrix');
    for (let n = 0; n < 100 && probe.tabs.selected !== 'Matrix'; n++) {
      await sleep(50);
      probe = await panel.probeView();
    }
    assert.strictEqual(probe.tabs.selected, 'Matrix');
    assert.strictEqual(probe.tabs.toggles, 0, 'no second view toggle on any tab');
    // A click on a tab selects it.
    probe = await panel.probeView({ click: '[role="tab"][data-tab="graph"]' });
    assert.strictEqual(probe.tabs.selected, 'Graph');
    assert.strictEqual(probe.tabs.toggles, 0, 'nor in the Graph\'s frozen header');
  });

  test('a stale post leaves the probed centre and scroll unchanged', async () => {    const h = harness();
    const { panel, store, failReads } = await openPage(h);
    await sleep(300);
    const before = await panel.probeView();
    failReads(true);
    await store.refresh();
    await until('a stale post', () => panel.posted?.type === 'model' && panel.posted.stale !== undefined);
    await sleep(300);
    const after = await panel.probeView();
    assert.strictEqual(after.stale, true, 'the page shows the kept view marked stale');
    assert.deepStrictEqual({ ...after, nonce: 0, stale: false }, { ...before, nonce: 0, stale: false });
  });
});

suite('Dispatch page: graph keeps your place (bw-mysd.4)', function () {
  this.timeout(90000);
  teardown(async () => {
    DispatchPanel.current?.panel.dispose();
    webviewErrors.clear();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(50);
  });

  /** The graph, laid out and probed once. */
  async function openGraph() {
    const h = harness();
    const opened = await openPage(h);
    opened.panel.showCentre('graph');
    let probe = await opened.panel.probeView();
    for (let n = 0; n < 100 && probe.graph === null; n++) {
      await sleep(100);
      probe = await opened.panel.probeView();
    }
    assert.ok(probe.graph, 'the graph is drawn');
    await sleep(500);
    return opened;
  }

  const moreBeads = (n: number) => [...syntheticIssues(), ...Array.from({ length: n }, (_, i) => bead(`bw-more${i}`, { parent: 'bw-e1', priority: 0 }))];

  test('AC2: a zoom survives a model that changes the layout height', async () => {
    const { panel, setIssues } = await openGraph();
    const idle = await panel.probeView();
    const zoomed = await panel.probeView({ zoomDeltaY: -300 });
    assert.notStrictEqual(zoomed.zoom, idle.zoom, 'the Ctrl+wheel zoomed the graph');
    await setIssues(moreBeads(12));
    await sleep(800);
    const after = await panel.probeView();
    assert.strictEqual(after.zoom, zoomed.zoom, 'the zoom is the reader\'s, not a refit');
  });

  test('AC3: a focused card that changes lane is still the document.activeElement', async () => {
    const { panel, setIssues } = await openGraph();
    const focused = await panel.probeView({ focus: '.card' });
    const id = focused.focus?.dataId;
    assert.ok(id, `a card took focus: ${JSON.stringify(focused.focus)}`);
    const moved = syntheticIssues().map((i) => (i.id === id ? { ...i, status: 'in_progress', labels: ['dispatch-needs-input'] } : i));
    await setIssues(moved);
    await sleep(800);
    const after = await panel.probeView();
    assert.strictEqual(after.focus?.dataId, id, 'the card is still focused after its lane changed');
  });
});

suite('Dispatch page: Show Bead… and view switches keep the selected bead in view (bw-umqu)', function () {
  this.timeout(90000);
  teardown(async () => {
    DispatchPanel.current?.panel.dispose();
    webviewErrors.clear();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(50);
  });

  /** Polls until the page's focused card is `id`; the last probe's focus is the failure message. */
  async function focusedOn(panel: DispatchPanel, id: string, what: string): Promise<void> {
    let probe = await panel.probeView();
    for (let n = 0; n < 120 && probe.focus?.dataId !== id; n++) {
      await sleep(100);
      probe = await panel.probeView();
    }
    assert.strictEqual(probe.focus?.dataId, id, `${what}: focus is ${JSON.stringify(probe.focus)}`);
  }

  /** The graph drawn, then every epic collapsed with the toolbar toggle. */
  async function collapsedGraph() {
    const opened = await openPage();
    opened.panel.showCentre('graph');
    let probe = await opened.panel.probeView();
    for (let n = 0; n < 100 && probe.graph === null; n++) {
      await sleep(100);
      probe = await opened.panel.probeView();
    }
    await sleep(500);
    await opened.panel.probeView({ click: '.fold-toggle[data-action="collapse"]' });
    await sleep(800);
    const after = await opened.panel.probeView();
    assert.strictEqual(after.focus?.dataId ?? '', '', 'premise: nothing is focused while every epic is collapsed');
    return opened;
  }

  test('AC1: Show Bead… on a bead inside a collapsed epic opens the epic and focuses its card (Graph)', async () => {
    const { panel, store } = await collapsedGraph();
    store.select('bw-x1');
    panel.reveal('bw-x1');
    await focusedOn(panel, 'bw-x1', 'the Graph, epic bw-e2 was collapsed');
  });

  test('AC1: the same on the Dependencies view, which shares the collapsed list', async () => {
    const { panel, store } = await collapsedGraph();
    store.select('bw-x1');
    panel.showCentre('dependencies');
    await focusedOn(panel, 'bw-x1', 'Dependencies, epic bw-e2 was collapsed');
  });

  test('AC2: switching Graph, Dependencies and Graph again keeps the selected bead focused', async () => {
    const { panel, store } = await openPage();
    store.select('bw-x1');
    panel.showCentre('graph');
    await focusedOn(panel, 'bw-x1', 'Graph');
    panel.showCentre('dependencies');
    await focusedOn(panel, 'bw-x1', 'Dependencies after Graph');
    panel.showCentre('graph');
    await focusedOn(panel, 'bw-x1', 'Graph after Dependencies');
  });
});

suite('Dispatch page: no epic column on any centre tab (bw-qsau)', function () {
  this.timeout(90000);
  teardown(async () => {
    DispatchPanel.current?.panel.dispose();
    webviewErrors.clear();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(50);
  });

  test('AC1: the epic column, its splitter and the narrow-width dropdown are not drawn on Graph, Dependencies, Focus, Matrix or Beads', async () => {
    const { panel } = await openPage();
    for (const centre of ['graph', 'dependencies', 'focus', 'matrix', 'list'] as const) {
      panel.showCentre(centre);
      await sleep(300);
      const probe = await panel.probeView();
      assert.strictEqual(probe.tabs.selected !== null, true, `premise: a tab is selected on ${centre}`);
      assert.strictEqual(probe.epicColumnParts, 0, `no .epic-col, .col-splitter, .epic-select or .epic-list on ${centre} (selected tab ${probe.tabs.selected})`);
    }
  });
});

suite('Dispatch page: Focus keeps your place (bw-mysd.6)', function () {
  this.timeout(90000);
  teardown(async () => {
    DispatchPanel.current?.panel.dispose();
    webviewErrors.clear();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(50);
  });

  /** The Focus view with a bead selected, its mini-map laid out. */
  async function openFocus() {
    const opened = await openPage();
    opened.panel.showCentre('focus');
    const all = syntheticIssues();
    opened.store.select('bw-xblk'); // a bead with a blocker, so Focus has a centre and neighbours
    let probe = await opened.panel.probeView({ focus: '.mm-mark' });
    for (let n = 0; n < 100 && probe.focus?.dataId === undefined; n++) {
      await sleep(100);
      probe = await opened.panel.probeView({ focus: '.mm-mark' });
    }
    assert.ok(probe.focus?.dataId, `a mini-map mark took focus: ${JSON.stringify(probe.focus)}`);
    return { ...opened, all, mark: probe.focus.dataId };
  }

  test('keeps your place: a focused mini-map mark is still focused after a refresh that changes the map', async () => {
    const { panel, setIssues, all, mark } = await openFocus();
    // A new bead and a renamed one: the map's inputs change, so it lays out again -- behind the old drawing.
    await setIssues([...all.map((i) => (i.id === all[1].id ? { ...i, title: 'Renamed' } : { ...i })), bead('bw-focus-new', { parent: 'bw-e1', priority: 0 })]);
    await sleep(1000);
    const after = await panel.probeView();
    assert.strictEqual(after.focus?.dataId, mark, 'the mark kept focus through the re-layout');
  });

  test('keeps your place: a focused Focus-board node is still focused after an unrelated refresh', async () => {
    const { panel, setIssues, all } = await openFocus();
    const focused = await panel.probeView({ focus: '.focus-board .row' });
    const id = focused.focus?.dataId;
    assert.ok(id, `a Focus node took focus: ${JSON.stringify(focused.focus)}`);
    await setIssues(all.map((i) => ({ ...i })));
    await sleep(800);
    const after = await panel.probeView();
    assert.strictEqual(after.focus?.dataId, id, 'the node kept focus');
  });
});

// bw-uktu: the Graph opens at full size and only Fit shrinks it; a resize, a new scope and Show done keep the zoom.
suite('Dispatch page: the graph opens at full size and keeps the zoom (bw-uktu)', function () {
  this.timeout(120000);
  teardown(async () => {
    DispatchPanel.current?.panel.dispose();
    webviewErrors.clear();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(50);
  });

  /** Six columns of two beads, each blocked by both beads of the column before: about 2,900px wide, and no run that folds. */
  const ladder = (): Issue[] => {
    const col = (n: number) => [`bw-lad${n}a`, `bw-lad${n}b`];
    return Array.from({ length: 6 }, (_, n) => col(n).map((id) => bead(id, { parent: 'bw-e1', dependencies: n === 0 ? [] : blocks(...col(n - 1)) }))).flat();
  };

  async function openGraph(issues: Issue[]) {
    const h = harness();
    await h.setIssues(issues);
    const opened = await openPage(h);
    opened.panel.showCentre('graph');
    let probe = await opened.panel.probeView();
    for (let n = 0; n < 100 && probe.graph === null; n++) {
      await sleep(100);
      probe = await opened.panel.probeView();
    }
    assert.ok(probe.graph, 'the graph is drawn');
    await sleep(800);
    return opened;
  }

  test('AC1: a graph far wider than the pane opens at 1x and scrolls sideways', async () => {
    const { panel } = await openGraph([...syntheticIssues(), ...ladder()]);
    const opened = await panel.probeView();
    assert.strictEqual(opened.zoom, 1, 'the cards are at full size');
    const scrolled = await panel.probeView({ click: '.card[data-id="bw-lad5a"]' });
    assert.ok((scrolled.graph?.left ?? 0) > 0, `selecting the last column's card scrolled the graph sideways: ${JSON.stringify(scrolled.graph)}`);
  });

  test('AC2: a pane resize keeps the zoom', async () => {
    const { panel } = await openGraph([...syntheticIssues(), ...ladder()]);
    const zoomed = await panel.probeView({ zoomDeltaY: -300 });
    assert.notStrictEqual(zoomed.zoom, 1, 'premise: the Ctrl+wheel zoomed the graph');
    await vscode.commands.executeCommand('workbench.action.toggleSidebarVisibility');
    try {
      await sleep(800);
      const after = await panel.probeView();
      assert.notStrictEqual(after.centre?.x, zoomed.centre?.x, 'premise: the pane changed width');
      assert.strictEqual(after.zoom, zoomed.zoom, 'the zoom is the reader\'s, not a refit');
    } finally {
      await vscode.commands.executeCommand('workbench.action.toggleSidebarVisibility');
    }
  });

  test('AC2: a new scope keeps the zoom', async () => {
    const { panel } = await openGraph([...syntheticIssues(), ...ladder()]);
    const zoomed = await panel.probeView({ zoomDeltaY: -300 });
    assert.notStrictEqual(zoomed.zoom, 1, 'premise: the Ctrl+wheel zoomed the graph');
    await panel.handleMessage({ type: 'showInGraph', id: 'bw-lad2a' });
    await sleep(1200);
    const after = await panel.probeView();
    assert.strictEqual(after.zoom, zoomed.zoom, 'the zoom is the reader\'s, not a refit');
  });

  test('AC2: Show done keeps the zoom', async () => {
    const { panel } = await openGraph([...syntheticIssues(), ...ladder()]);
    const zoomed = await panel.probeView({ zoomDeltaY: -300 });
    assert.notStrictEqual(zoomed.zoom, 1, 'premise: the Ctrl+wheel zoomed the graph');
    await panel.probeView({ click: '.show-done input' });
    await sleep(1200);
    const after = await panel.probeView();
    assert.strictEqual(after.zoom, zoomed.zoom, 'the zoom is the reader\'s, not a refit');
  });

  test('AC3: Fit still shrinks a graph wider than the pane to its width', async () => {
    const { panel } = await openGraph([...syntheticIssues(), ...ladder()]);
    const fitted = await panel.probeView({ click: 'button.fit' });
    await sleep(300);
    const after = await panel.probeView();
    assert.ok(after.zoom < 1 && after.zoom >= 0.3, `Fit drew the graph at ${after.zoom}x (answered ${fitted.zoom}x)`);
  });
});
