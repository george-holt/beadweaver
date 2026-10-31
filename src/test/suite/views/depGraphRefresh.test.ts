import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { DispatchStore } from '../../../dispatch/store';
import { DispatchPanel, DispatchPanelDeps } from '../../../views/dispatchPanel';
import { ProbeAct, ViewProbe } from '../../../views/dispatchPanelModel';
import { webviewErrors } from '../../../views/webviewErrors';
import { bead, blocks } from '../dispatch/model/fixture';
import { LIVE_SESSIONS, syntheticIssues } from '../dispatch/model/fixture';

/**
 * bw-mysd.3: the Dependencies view in the real page, measured through `probeView` (bw-mysd.2). A bd refresh posts a
 * new model every time; the view must lay out again only when what the layout reads changed, never swap the graph for
 * the "Laying out" placeholder while it does, and leave the bead you are looking at where it was on screen.
 */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(what: string, read: () => boolean | Promise<boolean>, timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await read())) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await sleep(50);
  }
}

/** Enough epics, each with a short chain, that the beads level is taller than the pane. */
function manyBeads(): Issue[] {
  const out: Issue[] = [];
  for (let e = 0; e < 12; e++) {
    out.push(bead(`bw-pe${e}`, { issueType: 'epic', priority: 3, createdAt: `2026-10-${String(e + 1).padStart(2, "0")}T00:00:00Z`, title: `Epic ${e}` }));
    for (let n = 0; n < 3; n++) {
      out.push(bead(`bw-pb${e}-${n}`, { parent: `bw-pe${e}`, dependencies: n > 0 ? blocks(`bw-pb${e}-${n - 1}`) : [] }));
    }
  }
  return out;
}

function harness() {
  let issues: Issue[] = [...syntheticIssues(), ...manyBeads()];
  const listeners: Array<() => void> = [];
  const store = new DispatchStore(
    { get: async () => issues, onDidChange: (cb) => (listeners.push(cb), { dispose: () => undefined }) },
    { liveSessions: () => [...LIVE_SESSIONS], onDidChange: () => undefined },
    () => ({ rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 }),
  );
  let readies = 0;
  const deps: DispatchPanelDeps = {
    store,
    extensionUri: vscode.Uri.file(ROOT),
    execute: async () => undefined,
    reveal: async () => true,
    reorderEpic: async () => ({ ok: true }),
    lastLookAt: { get: () => undefined, set: () => undefined },
    output: { error: () => undefined, show: () => undefined },
    warn: async () => undefined,
  };
  return {
    store,
    deps,
    get issues() {
      return issues;
    },
    setIssues: async (next: Issue[]) => {
      issues = next;
      listeners.forEach((l) => l());
      await store.refresh();
    },
    readies: () => readies,
    countReady: () => readies++,
  };
}

suite('dependency graph keeps your place (bw-mysd.3)', function () {
  this.timeout(120000);
  teardown(async () => {
    DispatchPanel.current?.panel.dispose();
    webviewErrors.clear();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(50);
  });

  /** The page on the Dependencies view at the beads level, past its first layout. */
  async function openBeadsLevel() {
    const h = harness();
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
    panel.showCentre('dependencies');
    await until('the dependencies view', async () => (await panel.probeView()).dep !== null);
    const probe = (act?: ProbeAct): Promise<ViewProbe> => panel.probeView(act);
    await probe({ click: '.dep-level-toggle button:last-child' });
    await until('the first beads layout', async () => ((await probe()).dep?.beadLayouts ?? 0) > 0 && (await probe()).dep?.anchor != null);
    return { ...h, panel, probe };
  }

  test('AC1: posting the same dependency data twice runs the layout once', async () => {
    const { setIssues, issues, probe } = await openBeadsLevel();
    const before = (await probe()).dep!;
    // A title shows on a card but moves nothing: the model posts again, the layout's inputs do not change.
    await setIssues(issues.map((i) => (i.id === 'bw-pb0-0' ? { ...i, title: 'Renamed' } : { ...i })));
    await sleep(800);
    await setIssues(issues.map((i) => ({ ...i })));
    await sleep(800);
    const after = (await probe()).dep!;
    assert.strictEqual(after.beadLayouts, before.beadLayouts, 'no second layout for unchanged layout inputs');
    assert.strictEqual(after.epicLayouts, before.epicLayouts);
  });

  test('AC2 and AC3: changed data keeps the graph drawn and the selected bead where it was', async () => {
    const { setIssues, issues, probe } = await openBeadsLevel();
    // Select a bead low in the graph and scroll so it is on screen; the selection is what the layout holds still.
    await probe({ click: '.dep-canvas .card[data-id="bw-pb9-0"]' });
    await until('the selection laid out', async () => (await probe()).dep?.anchor?.id === 'bw-pb9-0');
    await sleep(500);
    const scrolled = await probe({ scrollTop: 400 });
    assert.ok(scrolled.page && scrolled.page.top > 0, `premise: the pane scrolls: ${JSON.stringify(scrolled.page)}`);
    const before = await probe();
    const layouts = before.dep!.beadLayouts;
    assert.strictEqual(before.dep!.anchor?.id, 'bw-pb9-0', 'premise: the selected bead is the anchor');

    // A new epic whose beads block the first epic's: it becomes a band above it, so the cards below move.
    const extra = [bead('bw-new', { issueType: 'epic', priority: 0, createdAt: '2026-09-01T00:00:00Z', title: 'New first' }), ...[0, 1, 2, 3].map((n) => bead(`bw-nb${n}`, { parent: 'bw-new' }))];
    issues.find((i) => i.id === 'bw-pb0-0')!.dependencies = blocks('bw-nb0');
    await setIssues([...issues, ...extra]);
    await until('the re-layout', async () => ((await probe()).dep?.beadLayouts ?? 0) > layouts);
    await sleep(300);
    const after = await probe();

    assert.strictEqual(after.dep!.placeholders, 0, 'the placeholder was never drawn after the first layout');
    assert.strictEqual(after.dep!.anchor?.id, 'bw-pb9-0');
    assert.notStrictEqual(after.page!.top, before.page!.top, 'premise: the cards moved, so the pane had to scroll with them');
    assert.ok(Math.abs(after.dep!.anchor!.top - before.dep!.anchor!.top) <= 1, `the anchor moved from ${before.dep!.anchor!.top} to ${after.dep!.anchor!.top}`);
  });
});
