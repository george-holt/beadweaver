import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { ActionLatency, LatencySample } from '../../../metrics/actionLatency';
import { CatalogueLatency, DECISION_LATENCY, DECISION_LATENCY_EXEMPT, messageLatencyGaps, setCatalogueLatency } from '../../../metrics/catalogueLatency';
import { DECISION_MESSAGES, DecisionActions, DecisionPanel } from '../../../views/decisionPanel';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');

const READY: Issue = {
  id: 'bw-lat',
  title: 'Timed',
  status: 'in_progress',
  priority: 1,
  issueType: 'task',
  dependencies: [],
  labels: ['dispatch-needs-merge'],
  acceptanceCriteria: '1. [review] looks right',
};

suite('decision screen actions are timed (bw-pupa)', () => {
  let t = 0;
  let samples: LatencySample[] = [];
  let pending: Map<string, string>;
  let recorder: CatalogueLatency;
  let panel: DecisionPanel | undefined;

  const actions = (over: Partial<DecisionActions> = {}): DecisionActions => ({
    merge: async () => ({ queued: true }),
    reject: async () => ({ rejected: true, shown: true }),
    acceptAndDefer: async () => ({ queued: true, followUpId: 'fx-1' }),
    showSession: async () => ({ shown: true, resumed: false }),
    setAside: async (_id, onConfirmed) => {
      onConfirmed?.();
      return { setAside: true, kind: 'later' };
    },
    pickDecision: async () => ({ sent: true }),
    discussDecision: async () => ({ sent: true }),
    decisionDetail: async () => undefined,
    ...over,
  });

  const open = (a: DecisionActions): DecisionPanel =>
    (panel = DecisionPanel.show(READY.id, { backend: { show: async () => READY }, actions: a, report: () => undefined }, new vscode.EventEmitter<void>().event));

  setup(() => {
    t = 0;
    samples = [];
    pending = new Map();
    const latency = new ActionLatency({
      sink: { append: (s) => void samples.push(s), flush: async () => undefined },
      now: () => t,
      setTimer: () => 1,
      clearTimer: () => undefined,
      build: { commit: 'abc1234', dirty: false },
    });
    recorder = new CatalogueLatency(latency, (id) => pending.get(id));
    setCatalogueLatency(recorder);
  });
  teardown(() => {
    panel?.panel.dispose();
    setCatalogueLatency(undefined);
  });

  const sent: Array<[Record<string, unknown>, string]> = [
    [{ type: 'merge' }, 'beadweaver.mergeBead'],
    [{ type: 'reject', reason: 'no' }, 'beadweaver.decision.reject'],
    [{ type: 'acceptAndDefer', deferred: [1], reason: 'later' }, 'beadweaver.decision.acceptAndDefer'],
    [{ type: 'setAside' }, 'beadweaver.setAsideBead'],
  ];
  for (const [message, action] of sent) {
    test(`AC1 ${String(message.type)} writes one sample naming the action and the bead`, async () => {
      await open(actions()).handleMessage(message);
      assert.deepStrictEqual(samples.map((s) => [s.action, s.beadId, s.outcome]), [[action, READY.id, 'ok']]);
    });
  }

  test('AC1 a refused action ends its sample failed with the reason', async () => {
    await open(actions({ reject: async () => ({ rejected: false, reason: 'not-ready', message: 'not ready' }) })).handleMessage({ type: 'reject', reason: 'x' });
    assert.deepStrictEqual(samples.map((s) => [s.outcome, s.reason]), [['failed', 'not ready']]);
  });

  test('AC1 a thrown action ends its sample failed', async () => {
    const boom = async () => {
      throw new Error('boom');
    };
    await open(actions({ acceptAndDefer: boom })).handleMessage({ type: 'acceptAndDefer', deferred: [1], reason: 'x' });
    assert.deepStrictEqual(samples.map((s) => [s.outcome, s.reason]), [['failed', 'boom']]);
  });

  test("AC1 Set aside's clock starts once the user has answered, and a cancelled one writes nothing", async () => {
    const p = open(
      actions({
        setAside: async (_id, onConfirmed) => {
          t += 60_000; // the user answering the prompt
          onConfirmed?.();
          t += 40;
          return { setAside: true, kind: 'later' };
        },
      }),
    );
    await p.handleMessage({ type: 'setAside' });
    assert.strictEqual(samples[0].elapsedMs, 40);
    p.panel.dispose();
    samples.length = 0;
    await open(actions({ setAside: async () => ({ setAside: false, reason: 'cancelled', message: 'Set aside cancelled' }) })).handleMessage({ type: 'setAside' });
    assert.deepStrictEqual(samples, []);
  });

  test('AC2 a Merge is held open until the bead shows as merged', async () => {
    const p = DecisionPanel.show(
      READY.id,
      {
        backend: { show: async () => READY },
        actions: actions(),
        report: () => undefined,
        // The same registry the recorder reads, as in the extension.
        pending: {
          start: (id: string) => (pending.set(id, 'merge'), true),
          failedAction: () => undefined,
          fail: (id: string) => void pending.delete(id),
        } as never,
      },
      new vscode.EventEmitter<void>().event,
    );
    panel = p;
    await p.handleMessage({ type: 'merge' });
    recorder.snapshot();
    assert.strictEqual(samples.length, 0, 'queued, not yet merged');
    t += 5000;
    pending.delete(READY.id);
    recorder.snapshot();
    assert.strictEqual(samples.length, 1);
    assert.strictEqual(samples[0].marks.actual.completedMs, 5000);
  });

  test('AC3 parity: every decision screen message is timed or exempt with a reason', () => {
    assert.deepStrictEqual(messageLatencyGaps(DECISION_MESSAGES, DECISION_LATENCY, DECISION_LATENCY_EXEMPT), []);
    const listed = new Set<string>(DECISION_MESSAGES);
    assert.deepStrictEqual([...Object.keys(DECISION_LATENCY), ...DECISION_LATENCY_EXEMPT.map((e) => e.command)].filter((m) => !listed.has(m)), [], 'no stale entry');
  });

  test('AC3 parity: an added message with neither fails the check', () => {
    const gaps = messageLatencyGaps([...DECISION_MESSAGES, 'fakeButton'], DECISION_LATENCY, DECISION_LATENCY_EXEMPT);
    assert.strictEqual(gaps.length, 1);
    assert.match(gaps[0], /fakeButton: no latency definition/);
  });

  test('AC3 parity: every message the page posts is on the list the panel accepts', () => {
    const listed = new Set<string>(DECISION_MESSAGES);
    const posted = ['decisionHtml.ts', 'pageState.ts'].flatMap((f) => {
      const src = fs.readFileSync(path.join(ROOT, 'src', 'views', f), 'utf8');
      return [...src.matchAll(/(?:postMessage\(|const msg = )\{ type: '(\w+)'/g)].map((m) => m[1]);
    });
    assert.ok(posted.includes('merge') && posted.includes('reload'), 'the scan found the posts');
    assert.deepStrictEqual(posted.filter((m) => !listed.has(m)), []);
  });
});
