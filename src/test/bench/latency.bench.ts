import * as fs from 'fs';
import * as vscode from 'vscode';
import { Issue } from '../../backend/types';
import { LatencySample } from '../../metrics/actionLatency';
import { PendingAsk } from '../../dispatch/permissionBroker';
import { AskFormPanel } from '../../views/askFormPanel';
import { BeadPanel } from '../../views/beadPanel';
import { DecisionPanel } from '../../views/decisionPanel';
import { CommandDeps, registerDispatchCommands } from '../../views/dispatchCommands';
import { answerAskCommand, openBeadCommand } from '../../views/formCommands';
import { FakeIssueBackend } from '../fakes/fakeBackend';
import { pageOf, unwire, wire } from '../suite/metrics/formRig';
import { closeAll, rig, sleep, until } from '../suite/metrics/stateRig';

/**
 * bw-pjwd.7: the latency bench. Each starter action runs BW_BENCH_RUNS times (default 7) on a fixture store in this
 * extension host, and every sample the recorder writes goes to BW_BENCH_RAW for scripts/bench/latency.js, which takes
 * the medians and judges them against thresholds.json. Not a `.test.js`: `npm test` never loads it.
 *
 * The store is a FakeIssueBackend seeded with one bead (the same fixture the Sling/Hold suite uses), the panels, the
 * strip and the two native trees are the real classes wired as `activate` wires them (stateRig.ts). A webview page
 * cannot run in an extension host, so the form pages are the paint script run against a fake window (formRig.ts):
 * the form numbers cover the host's work (command to built page to its paint ack and responsive report), not the
 * browser's own rendering.
 */

const RUNS = Math.max(1, Number(process.env.BW_BENCH_RUNS) || 7);
const RAW = process.env.BW_BENCH_RAW;

const samples: LatencySample[] = [];
/** The native-row confirmations, one per run; folded to one entry per (view, bead) when written. */
const confirmations: { method: string; view: string; beadId: string; ok: boolean; detail: string }[] = [];

const readyBead = (id: string, labels: string[]): Issue => ({ id, title: `T ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], labels });

function capture(): { handler(id: string): (...a: any[]) => unknown; restore(): void } {
  const handlers = new Map<string, (...a: any[]) => unknown>();
  const original = vscode.commands.registerCommand;
  (vscode.commands as any).registerCommand = (id: string, fn: (...a: any[]) => unknown) => (handlers.set(id, fn), { dispose: () => handlers.delete(id) });
  return { handler: (id) => handlers.get(id)!, restore: () => void ((vscode.commands as any).registerCommand = original) };
}

/** Opens a form's page and lets it ack and report responsive at once (the fake window has no render time). */
async function settle(owner: { panel: vscode.WebviewPanel }): Promise<void> {
  await sleep(0);
  const page = pageOf(owner);
  page.load();
  page.advance(400);
}

/** Runs `body` with a fresh recorder wired to the paint listeners; its samples are appended to `samples`. */
async function withForms(body: (forms: ReturnType<typeof wire>['forms'], got: LatencySample[]) => Promise<void>): Promise<void> {
  const got: LatencySample[] = [];
  const { forms } = wire(got);
  try {
    await body(forms, got);
    await until('the form sample', () => got.length >= 1, 10000);
    samples.push(...got);
  } finally {
    unwire();
    AskFormPanel.disposeAll();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
}

/**
 * Runs one rig iteration, once more if it stalls waiting on a paint ack (bw-mxky). On GitHub Actions the very first
 * Dispatch webview of a fresh VS Code sometimes never acks the sling's result (2 of 4 runs on 2026-12-09, both the
 * first Sling iteration, with the other views confirmed; the same host then passes Hold, and 7 slings take about 2s
 * on a developer machine). The ack is the bench's probe, not the product: a stall is printed, never silently hidden,
 * and a second stall in a row still fails the run.
 */
async function withRetry(what: string, attempt: () => Promise<void>): Promise<void> {
  try {
    await attempt();
  } catch (err) {
    if (!/^timed out waiting for /.test(String((err as Error)?.message))) {
      throw err;
    }
    console.log(`[bench] ${what} stalled, retrying once: ${(err as Error).message}`);
    await attempt();
  }
}

suite('latency bench (bw-pjwd.7)', function () {
  this.timeout(10 * 60 * 1000);

  suiteTeardown(() => {
    if (!RAW) {
      throw new Error('BW_BENCH_RAW is not set: run this through `npm run bench:latency`');
    }
    // One confirmation per (view, bead): confirmed only if every run confirmed it.
    const folded = [...new Set(confirmations.map((c) => `${c.view}\u0000${c.beadId}`))].map((key) => {
      const mine = confirmations.filter((c) => `${c.view}\u0000${c.beadId}` === key);
      return { ...mine[0], ok: mine.every((c) => c.ok), runs: mine.length, detail: mine.find((c) => !c.ok)?.detail ?? mine[0].detail };
    });
    fs.writeFileSync(RAW, JSON.stringify({ samples, confirmations: folded }));
  });

  test(`Merge... (mergeReviewBead) x${RUNS}`, async () => {
    for (let i = 0; i < RUNS; i++) {
      await withForms(async (forms) => {
        const backend = new FakeIssueBackend();
        backend.seed(readyBead('bw-d1', ['dispatch-needs-merge']));
        const deps = { openDecision: (id: string) => void DecisionPanel.show(id, { backend, actions: {} as never, report: () => undefined }, new vscode.EventEmitter<void>().event), latency: forms } as unknown as CommandDeps;
        const cap = capture();
        try {
          registerDispatchCommands(deps);
        } finally {
          cap.restore();
        }
        await cap.handler('beadweaver.mergeReviewBead')('bw-d1');
        await settle(DecisionPanel.of('bw-d1')!);
      });
    }
  });

  test(`Open details (openBead) x${RUNS}`, async () => {
    for (let i = 0; i < RUNS; i++) {
      await withForms(async (forms) => {
        const backend = new FakeIssueBackend();
        backend.seed(readyBead('bw-b1', []));
        const show = (id: string) => BeadPanel.show(id, () => backend, new vscode.EventEmitter<void>().event, { backend: backend as never, refresh: () => undefined });
        openBeadCommand({ latency: forms, isOpen: BeadPanel.isOpen, open: show })({ id: 'bw-b1' });
        await settle(show('bw-b1'));
      });
    }
  });

  test(`Answer (answerAsk) x${RUNS}`, async () => {
    for (let i = 0; i < RUNS; i++) {
      await withForms(async (forms) => {
        const ask: PendingAsk = { beadId: 'bw-a1', sessionId: 's', toolUseId: 't1', toolName: 'Bash', input: { command: 'ls' } };
        const run = answerAskCommand({
          latency: forms,
          pendingAsk: () => ask,
          isOpen: (a) => AskFormPanel.of(a) !== undefined,
          respond: async (a) => void AskFormPanel.showPermission(a, { choices: ['Allow once', 'Deny'], prefixes: [] }),
          gone: () => undefined,
        });
        await run('bw-a1');
        await settle(AskFormPanel.of(ask)!);
      });
    }
  });

  test(`Sling (launchBead) x${RUNS}, with the Active Beads row confirmed`, async () => {
    for (let i = 0; i < RUNS; i++) {
      await withRetry(`Sling run ${i + 1}`, () => slingOnce());
    }
    async function slingOnce(): Promise<void> {
      const r = await rig();
      try {
        r.expandNoEpic();
        await r.command('launchBead')({ id: 'bw-a' });
        await until('the sling sample', () => r.samples.length === 1, 30000);
        samples.push(...r.samples);
        // Native tree confirmation by the extension-host test API (bw-pjwd.7 AC3): the recorder times the row fetch
        // (a proxy); this asks the provider for the rendered row itself and checks what a user would see.
        const node = r.activeBeads.find('bw-a');
        const parent = node ? r.activeBeads.getParent(node) : undefined;
        const item = node ? (r.activeBeads.getTreeItem(node) as vscode.TreeItem) : undefined;
        const label = typeof item?.label === 'string' ? item.label : item?.label?.label;
        const underWorking = parent !== undefined && 'id' in parent && parent.id === 'active.working';
        const pendingMark = String(item?.description ?? '').includes('Starting');
        confirmations.push({
          method: 'tree-provider getTreeItem',
          view: 'activeBeads',
          beadId: 'bw-a',
          ok: Boolean(node && underWorking && !pendingMark),
          detail: node ? `row "${label ?? ''}" under ${parent && 'id' in parent ? parent.id : 'no group'}, description "${item?.description ?? ''}"` : 'no row for the bead',
        });
      } finally {
        r.dispose();
        await closeAll();
      }
    }
  });

  test(`Hold and Release hold x${RUNS}`, async () => {
    for (let i = 0; i < RUNS; i++) {
      const r = await rig();
      try {
        r.expandNoEpic();
        for (const [name, n] of [['holdBead', 1], ['releaseHoldBead', 2]] as const) {
          await r.command(name)({ id: 'bw-a' });
          await until(`the ${name} sample`, () => r.samples.length === n, 30000);
        }
        samples.push(...r.samples);
      } finally {
        r.dispose();
        await closeAll();
      }
    }
  });
});
