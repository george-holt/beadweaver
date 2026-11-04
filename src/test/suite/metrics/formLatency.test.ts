import * as assert from 'assert';
import * as vscode from 'vscode';
import { BackendError, Issue } from '../../../backend/types';
import { ActionLatency, LatencySample } from '../../../metrics/actionLatency';
import { formDigest, FormLatency, parseFormDigest } from '../../../metrics/formLatency';
import { injectPaintScript, setPaintListener, setResponsiveListener } from '../../../metrics/paintTrace';
import { PendingAsk } from '../../../dispatch/permissionBroker';
import { AskFormPanel } from '../../../views/askFormPanel';
import { BeadPanel } from '../../../views/beadPanel';
import { DecisionPanel } from '../../../views/decisionPanel';
import { CommandDeps, registerDispatchCommands } from '../../../views/dispatchCommands';
import { answerAskCommand, openBeadCommand } from '../../../views/formCommands';
import { FakeIssueBackend } from '../../fakes/fakeBackend';

/**
 * bw-pjwd.4: opening a form is timed. The panels and commands run from this suite's own module copy (the extension's
 * bundle is a different one), so the suite wires its own recorder to the paint and responsive listeners, exactly as
 * `activate` does. A webview cannot run in the extension host, so the page's injected script is run
 * against a small fake window (as paintTrace.test.ts does) and its messages are handed to the panel's PaintChannel.
 */

const sleep = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** The page of a panel: runs the injected paint script from the panel's html against a fake window. */
function pageOf(owner: { panel: vscode.WebviewPanel }) {
  const channel = (owner as unknown as { paint: { onMessage(m: unknown): boolean } }).paint;
  const html = owner.panel.webview.html;
  const src = /<script[^>]*>(\(function\(win,htmlId\)[\s\S]*?)<\/script>/.exec(html)?.[1];
  assert.ok(src, 'the page carries the paint script (latency mode is on)');
  let now = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const touched: string[] = [];
  const win: Record<string, unknown> = {
    acquireVsCodeApi: () => ({ postMessage: (m: unknown) => channel.onMessage(m) }),
    requestAnimationFrame: (f: () => void) => f(),
    performance: { now: () => now },
    setTimeout: (fn: () => void, ms: number) => timers.push({ at: now + ms, fn }),
    clearTimeout: (h: number) => {
      if (timers[h - 1]) {
        timers[h - 1].fn = () => undefined;
      }
    },
    PerformanceObserver: function () {
      return { observe: () => undefined };
    },
    document: new Proxy({}, { get: (_t, k) => (touched.push(String(k)), undefined) }),
    addEventListener: (t: string, l: (e: unknown) => void) => void (listeners[t] ??= []).push(l),
  };
  new Function('window', src!)(win);
  return {
    win,
    touched,
    /** The page finished loading: it acks its html, with its digest. */
    load: () => (listeners.load ?? []).forEach((l) => l({})),
    /** Time passes in the page; its quiet timer fires. */
    advance: (ms: number) => {
      now += ms;
      for (const t of timers.splice(0).sort((a, b) => a.at - b.at)) {
        if (t.at <= now) {
          t.fn();
        } else {
          timers.push(t);
        }
      }
    },
  };
}

/** A recorder into `samples`, on the paint and responsive listeners as `activate` wires them (extension.ts). */
function wire(samples: LatencySample[]): { recorder: ActionLatency; forms: FormLatency } {
  const recorder = new ActionLatency({ sink: { append: (s) => void samples.push(s), flush: async () => undefined } });
  const forms = new FormLatency(recorder);
  setPaintListener((e) => forms.onPaint(e.panel, e.digest));
  setResponsiveListener((e) => forms.onResponsive(e.panel));
  return { recorder, forms };
}
const unwire = (): void => {
  setPaintListener(undefined);
  setResponsiveListener(undefined);
};

suite('form latency (bw-pjwd.4)', () => {
  let samples: LatencySample[];
  let recorder: ActionLatency;
  let forms: FormLatency;

  setup(async () => {
    samples = [];
    ({ recorder, forms } = wire(samples));
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });
  teardown(async () => {
    unwire();
    AskFormPanel.disposeAll();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  const readyBead = (id: string): Issue => ({ id, title: `T ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], labels: ['dispatch-needs-merge'] });

  /** The three panels' pages, once opened, ack their html with the real digest, and then report responsive. */
  const settle = async (owner: { panel: vscode.WebviewPanel }) => {
    await sleep(30);
    const page = pageOf(owner);
    page.load();
    page.advance(400);
    return page;
  };

  test('AC1 form latency: Merge… (mergeReviewBead) writes one ok sample with perceived, actual and responsive times and the decision view', async () => {
    const backend = new FakeIssueBackend();
    backend.seed(readyBead('bw-d1'));
    const deps = { openDecision: (id: string) => void DecisionPanel.show(id, { backend, actions: {} as never, report: () => undefined }, new vscode.EventEmitter<void>().event), latency: forms } as unknown as CommandDeps;
    const registered = new Map<string, (...a: unknown[]) => unknown>();
    const original = vscode.commands.registerCommand;
    (vscode.commands as unknown as { registerCommand: unknown }).registerCommand = (id: string, fn: (...a: unknown[]) => unknown) => (registered.set(id, fn), { dispose: () => undefined });
    try {
      registerDispatchCommands(deps);
    } finally {
      (vscode.commands as unknown as { registerCommand: unknown }).registerCommand = original;
    }
    await registered.get('beadweaver.mergeReviewBead')!('bw-d1');
    assert.strictEqual(samples.length, 0, 'nothing is recorded before the form shows');
    await settle(DecisionPanel.of('bw-d1')!);
    assert.strictEqual(samples.length, 1);
    const s = samples[0];
    assert.deepStrictEqual([s.action, s.beadId, s.outcome, s.class], ['beadweaver.mergeReviewBead', 'bw-d1', 'ok', 'local form']);
    assert.ok(typeof s.marks.perceived.shownMs === 'number' && typeof s.marks.actual.shownMs === 'number' && typeof s.marks.actual.responsiveMs === 'number', JSON.stringify(s.marks));
    assert.deepStrictEqual(s.views.map((v) => v.view), ['decision']);
  });

  test('AC1 form latency: Open details (openBead) writes one ok sample with the bead view', async () => {
    const backend = new FakeIssueBackend();
    backend.seed({ ...readyBead('bw-b1'), labels: [] });
    const open = (id: string) => BeadPanel.show(id, () => backend, new vscode.EventEmitter<void>().event, { backend: backend as never, refresh: () => undefined });
    openBeadCommand({ latency: forms, isOpen: BeadPanel.isOpen, open })({ id: 'bw-b1' });
    await settle(BeadPanel.show('bw-b1', () => backend, new vscode.EventEmitter<void>().event, { backend: backend as never, refresh: () => undefined }));
    assert.strictEqual(samples.length, 1);
    const s = samples[0];
    assert.deepStrictEqual([s.action, s.beadId, s.outcome], ['beadweaver.openBead', 'bw-b1', 'ok']);
    assert.ok(typeof s.marks.perceived.shownMs === 'number' && typeof s.marks.actual.shownMs === 'number' && typeof s.marks.actual.responsiveMs === 'number', JSON.stringify(s.marks));
    assert.deepStrictEqual(s.views.map((v) => v.view), ['bead']);
  });

  test('AC1 form latency: Answer (answerAsk) writes one ok sample with the askForm view', async () => {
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
    assert.strictEqual(samples.length, 1);
    const s = samples[0];
    assert.deepStrictEqual([s.action, s.beadId, s.outcome], ['beadweaver.answerAsk', 'bw-a1', 'ok']);
    assert.ok(typeof s.marks.perceived.shownMs === 'number' && typeof s.marks.actual.shownMs === 'number' && typeof s.marks.actual.responsiveMs === 'number', JSON.stringify(s.marks));
    assert.deepStrictEqual(s.views.map((v) => v.view), ['askForm']);
  });

  test('AC1 form latency: a placeholder render (loaded:false) does not close the sample; the real content does', () => {
    forms.begin('beadweaver.openBead', 'bead', 'bead', 'bw-ph');
    forms.onPaint('bead', JSON.stringify(formDigest('bw-ph', 'bead', false)));
    forms.onResponsive('bead');
    assert.strictEqual(samples.length, 0, 'a placeholder is not the real content');
    forms.onPaint('bead', JSON.stringify(formDigest('bw-ph', 'bead')));
    assert.strictEqual(samples.length, 0, 'shown, but responsive has not been reported for the real content');
    forms.onResponsive('bead');
    assert.deepStrictEqual(samples.map((s) => [s.beadId, s.outcome]), [['bw-ph', 'ok']]);
  });

  test('AC1 form latency: a digest for another bead or another form does not satisfy the sample', () => {
    forms.begin('beadweaver.openBead', 'bead', 'bead', 'bw-x1');
    forms.onPaint('bead', JSON.stringify(formDigest('bw-other', 'bead')));
    forms.onPaint('bead', JSON.stringify(formDigest('bw-x1', 'decision')));
    forms.onPaint('bead', 'not json');
    forms.onResponsive('bead');
    assert.strictEqual(samples.length, 0);
    assert.strictEqual(recorder.openCount, 1);
    forms.onPaint('bead', JSON.stringify(formDigest('bw-x1', 'bead')));
    forms.onResponsive('bead');
    assert.strictEqual(samples.length, 1);
  });

  test('AC1 form latency: the digest round-trips and a malformed one is not a digest', () => {
    assert.deepStrictEqual(parseFormDigest(JSON.stringify(formDigest('bw-1', 'message', true, 'oops'))), { beadId: 'bw-1', kind: 'message', loaded: true, error: 'oops' });
    for (const bad of [undefined, '', '{', '{"beadId":1}', 'null', '{"beadId":"a","kind":"b"}']) {
      assert.strictEqual(parseFormDigest(bad), undefined, String(bad));
    }
  });

  test('AC1 form latency: a form already open is only focused, so opening it again records nothing', async () => {
    const backend = new FakeIssueBackend();
    backend.seed({ ...readyBead('bw-re'), labels: [] });
    const open = (id: string) => BeadPanel.show(id, () => backend, new vscode.EventEmitter<void>().event, { backend: backend as never, refresh: () => undefined });
    const cmd = openBeadCommand({ latency: forms, isOpen: BeadPanel.isOpen, open });
    cmd('bw-re');
    await settle(BeadPanel.show('bw-re', () => backend, new vscode.EventEmitter<void>().event, { backend: backend as never, refresh: () => undefined }));
    assert.strictEqual(samples.length, 1);
    cmd('bw-re');
    assert.strictEqual(recorder.openCount, 0, 'no sample is left open waiting for a paint that will not come');
    assert.strictEqual(samples.length, 1);
  });

  test('AC2 form latency: Open details for a missing bead records failed when the page shows its error', async () => {
    const backend = new FakeIssueBackend();
    const open = (id: string) => BeadPanel.show(id, () => backend, new vscode.EventEmitter<void>().event, { backend: backend as never, refresh: () => undefined });
    openBeadCommand({ latency: forms, isOpen: BeadPanel.isOpen, open })('bw-missing');
    await settle(BeadPanel.of('bw-missing')!);
    assert.strictEqual(samples.length, 1);
    const s = samples[0];
    assert.deepStrictEqual([s.action, s.beadId, s.outcome], ['beadweaver.openBead', 'bw-missing', 'failed']);
    assert.strictEqual(s.reason, 'bw-missing was deleted.');
    assert.strictEqual(s.marks.actual.failedMs, s.elapsedMs);
  });

  test('AC2 form latency: Merge… for a missing bead records failed with the reason the decision form shows', async () => {
    const backend = new FakeIssueBackend();
    const deps = { openDecision: (id: string) => void DecisionPanel.show(id, { backend, actions: {} as never, report: () => undefined }, new vscode.EventEmitter<void>().event), latency: forms } as unknown as CommandDeps;
    const registered = new Map<string, (...a: unknown[]) => unknown>();
    const original = vscode.commands.registerCommand;
    (vscode.commands as unknown as { registerCommand: unknown }).registerCommand = (id: string, fn: (...a: unknown[]) => unknown) => (registered.set(id, fn), { dispose: () => undefined });
    try {
      registerDispatchCommands(deps);
    } finally {
      (vscode.commands as unknown as { registerCommand: unknown }).registerCommand = original;
    }
    await registered.get('beadweaver.mergeReviewBead')!('bw-gone');
    await settle(DecisionPanel.of('bw-gone')!);
    assert.deepStrictEqual(samples.map((s) => [s.action, s.beadId, s.outcome, s.reason]), [['beadweaver.mergeReviewBead', 'bw-gone', 'failed', new BackendError('command-failed', 'no such issue bw-gone').message]]);
  });

  test('AC2 form latency: Answer for an ask that is no longer pending records failed with the message it shows', async () => {
    const shown: string[] = [];
    await answerAskCommand({ latency: forms, pendingAsk: () => undefined, isOpen: () => false, respond: async () => undefined, gone: (m) => void shown.push(m) })('bw-nope');
    assert.strictEqual(shown.length, 1);
    assert.deepStrictEqual(samples.map((s) => [s.action, s.beadId, s.outcome, s.reason]), [['beadweaver.answerAsk', 'bw-nope', 'failed', shown[0]]]);
  });

  test('AC2 form latency: an ask form that cannot open ends the sample failed with the error', async () => {
    const ask: PendingAsk = { beadId: 'bw-a2', sessionId: 's', toolUseId: 't2', toolName: 'Bash', input: { command: 'ls' } };
    await assert.rejects(
      answerAskCommand({ latency: forms, pendingAsk: () => ask, isOpen: () => false, respond: async () => { throw new Error('bd is down'); }, gone: () => undefined })('bw-a2'),
      /bd is down/,
    );
    assert.deepStrictEqual(samples.map((s) => [s.beadId, s.outcome, s.reason]), [['bw-a2', 'failed', 'bd is down']]);
  });
});

suite('form latency observational (bw-pjwd.4)', () => {
  setup(async () => {
    wire([]);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });
  teardown(async () => {
    unwire();
    AskFormPanel.disposeAll();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  const sameEvent = new vscode.EventEmitter<void>().event;

  const panels = async (): Promise<[string, { panel: vscode.WebviewPanel }, string][]> => {
    const backend = new FakeIssueBackend();
    backend.seed({ id: 'bw-o1', title: 'T', status: 'open', priority: 2, issueType: 'task', dependencies: [], labels: ['dispatch-needs-merge'] });
    const ask: PendingAsk = { beadId: 'bw-o1', sessionId: 's', toolUseId: 't9', toolName: 'Bash', input: { command: 'ls' } };
    void AskFormPanel.showPermission(ask, { choices: ['Allow once', 'Deny'], prefixes: [] });
    return [
      ['decision', DecisionPanel.show('bw-o1', { backend, actions: {} as never, report: () => undefined }, sameEvent), 'decision'],
      ['bead', BeadPanel.show('bw-o1', () => backend, sameEvent, { backend: backend as never, refresh: () => undefined }), 'bead'],
      ['askForm', AskFormPanel.of(ask)!, 'ask'],
    ];
  };

  test('AC3 observational: decision, bead and ask pages state their digest as a constant and the page script never touches the document', async () => {
    for (const [view, owner, kind] of await panels()) {
      await sleep(40);
      const page = pageOf(owner);
      const posted: { digest?: string }[] = [];
      const channel = (owner as unknown as { paint: { onMessage(m: unknown): boolean } }).paint;
      const original = channel.onMessage.bind(channel);
      channel.onMessage = (m) => (posted.push(m as { digest?: string }), original(m));
      page.load();
      page.advance(400);
      const ack = posted.find((m) => (m as { type?: string }).type === 'bwPaintAck');
      assert.deepStrictEqual(parseFormDigest(ack?.digest), { beadId: 'bw-o1', kind, loaded: true }, view);
      assert.deepStrictEqual(page.touched, [], `${view}: the page script read or wrote nothing on the document`);
    }
  });

  test('AC3 observational: a digest cannot close the injected script tag, whatever the page says', () => {
    const html = '<html><head><script nonce="abc">1</script></head></html>';
    const out = injectPaintScript(html, 'bead#1', JSON.stringify(formDigest('bw-1', 'message', true, '</script><b>x</b>')));
    assert.strictEqual((out.match(/<\/script>/g) ?? []).length, 2, 'the injected tag and the original: no extra closing tag');
    const stated = /bwPaintDigest=function\(\)\{return (.*?);\};/.exec(out)?.[1];
    assert.strictEqual(parseFormDigest(JSON.parse(stated!))?.error, '</script><b>x</b>');
  });
});
