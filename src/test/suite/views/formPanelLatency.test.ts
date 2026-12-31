import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Issue, IssueBackend } from '../../../backend/types';
import { PendingAsk } from '../../../dispatch/permissionBroker';
import { ActionLatency, LatencySample } from '../../../metrics/actionLatency';
import {
  ASK_FORM_LATENCY,
  ASK_FORM_LATENCY_EXEMPT,
  BEAD_PANEL_LATENCY,
  BEAD_PANEL_LATENCY_EXEMPT,
  CatalogueLatency,
  MessageLatency,
  LatencyExemption,
  messageLatencyGaps,
  setCatalogueLatency,
} from '../../../metrics/catalogueLatency';
import { ASK_FORM_MESSAGES, AskFormPanel } from '../../../views/askFormPanel';
import { BEAD_PANEL_MESSAGES, BeadPanel } from '../../../views/beadPanel';
import { IssueActionsBackend } from '../../../views/issueActions';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');

const ISSUE: Issue = { id: 'bw-form', title: 'Old', status: 'open', priority: 2, issueType: 'task', dependencies: [] };
const FIELDS = {
  title: 'Old',
  issueType: 'task',
  priority: 2,
  status: 'open',
  assignee: '',
  description: '',
  acceptanceCriteria: '',
  design: '',
  notes: '',
  labels: [] as string[],
  parent: '',
  dependencies: [] as { dependsOnId: string; type: string }[],
};

const posted = (files: string[]): string[] =>
  files.flatMap((f) => [...fs.readFileSync(path.join(ROOT, 'src', 'views', f), 'utf8').matchAll(/postMessage\(\{ type: '(\w+)'/g)].map((m) => m[1]));

suite('bead form and ask form writes are timed (bw-pupa)', () => {
  let t = 0;
  let samples: LatencySample[] = [];
  const panels: vscode.WebviewPanel[] = [];

  setup(() => {
    t = 0;
    samples = [];
    const latency = new ActionLatency({
      sink: { append: (s) => void samples.push(s), flush: async () => undefined },
      now: () => t,
      setTimer: () => 1,
      clearTimer: () => undefined,
      build: { commit: 'abc1234', dirty: false },
    });
    setCatalogueLatency(new CatalogueLatency(latency));
  });
  teardown(() => {
    panels.splice(0).forEach((p) => p.dispose());
    setCatalogueLatency(undefined);
  });

  const beadPanel = async (actions: Partial<IssueActionsBackend> = {}) => {
    const sent: { type?: string; requestId?: number }[] = [];
    const backend = new Proxy({}, { get: (_o, k) => (k === 'show' ? async () => ISSUE : async () => []) }) as IssueBackend;
    const actionsBackend = new Proxy(actions, { get: (o, k) => (o as Record<string, unknown>)[k as string] ?? (async () => (k === 'dependents' ? [] : undefined)) }) as IssueActionsBackend;
    const p = BeadPanel.show(ISSUE.id, () => backend, new vscode.EventEmitter<void>().event, { backend: actionsBackend, refresh: () => {} });
    panels.push(p.panel);
    await new Promise((r) => setTimeout(r, 60));
    (p.panel.webview as unknown as { postMessage: (m: unknown) => void }).postMessage = (m) => void sent.push(m as { type?: string });
    return { p, sent };
  };
  const summary = () => samples.map((s) => [s.action, s.beadId, s.outcome]);

  test('a bead form save writes one sample naming the action and the bead', async () => {
    const { p } = await beadPanel();
    await p.handleMessage({ type: 'save', id: ISSUE.id, fields: { ...FIELDS, title: 'New' } });
    assert.deepStrictEqual(summary(), [['beadweaver.beadForm.save', ISSUE.id, 'ok']]);
  });

  test('a save that bd refuses ends failed', async () => {
    const { p } = await beadPanel({
      updateText: async () => {
        throw new Error('bd said no');
      },
    });
    await p.handleMessage({ type: 'save', id: ISSUE.id, fields: { ...FIELDS, title: 'New' } });
    assert.deepStrictEqual(summary(), [['beadweaver.beadForm.save', ISSUE.id, 'failed']]);
  });

  test('an added comment writes a sample', async () => {
    const { p } = await beadPanel();
    await p.handleMessage({ type: 'addComment', id: ISSUE.id, text: 'hello' });
    assert.deepStrictEqual(summary(), [['beadweaver.beadForm.addComment', ISSUE.id, 'ok']]);
  });

  const deleting = async (confirmed: boolean) => {
    const { p, sent } = await beadPanel({
      dependents: async () => [{ id: 'bw-child', type: 'parent-child' }],
      delete: async () => void (t += 40),
    });
    const done = p.handleMessage({ type: 'delete', id: ISSUE.id });
    await new Promise((r) => setTimeout(r, 30));
    t += 60_000; // the user answering the confirm
    await p.handleMessage({ type: 'confirmResult', requestId: sent.find((m) => m.type === 'confirm')!.requestId, confirmed });
    await done;
  };

  test("a delete's clock starts once the user has confirmed", async () => {
    await deleting(true);
    assert.deepStrictEqual(summary(), [['beadweaver.deleteIssue', ISSUE.id, 'ok']]);
    assert.strictEqual(samples[0].elapsedMs, 40);
  });

  test('a delete the user declines writes nothing', async () => {
    await deleting(false);
    assert.deepStrictEqual(samples, []);
  });

  const ask: PendingAsk = {
    beadId: ISSUE.id,
    sessionId: 's1',
    toolName: 'AskUserQuestion',
    input: { questions: [{ question: 'Which?', multiSelect: false, options: [{ label: 'a' }] }] },
    toolUseId: 't1',
  };

  test('an ask form answer writes one sample; a refused submit writes none', async () => {
    void AskFormPanel.show(ask, [{ question: 'Which?', multiSelect: false, options: [{ label: 'a' }] }]);
    const p = AskFormPanel.of(ask)!;
    panels.push(p.panel);
    await p.handleMessage({ type: 'submit', picks: [{ picked: [] }] });
    assert.deepStrictEqual(samples, []);
    await p.handleMessage({ type: 'submit', picks: [{ picked: ['a'] }] });
    assert.deepStrictEqual(summary(), [['beadweaver.askForm.submit', ISSUE.id, 'ok']]);
  });

  const forms: Array<[string, readonly string[], Readonly<Record<string, MessageLatency>>, readonly LatencyExemption[], string[]]> = [
    ['bead form', BEAD_PANEL_MESSAGES, BEAD_PANEL_LATENCY, BEAD_PANEL_LATENCY_EXEMPT, ['beadForm.ts', 'beadLookupScript.ts', 'beadPanelHtml.ts']],
    ['ask form', ASK_FORM_MESSAGES, ASK_FORM_LATENCY, ASK_FORM_LATENCY_EXEMPT, ['askFormHtml.ts']],
  ];
  for (const [name, messages, definitions, exempt, pages] of forms) {
    test(`parity: every ${name} message is timed or exempt with a reason, and an added one fails`, () => {
      assert.deepStrictEqual(messageLatencyGaps(messages, definitions, exempt), []);
      const listed = new Set(messages);
      assert.deepStrictEqual([...Object.keys(definitions), ...exempt.map((e) => e.command)].filter((m) => !listed.has(m)), [], 'no stale entry');
      assert.match(messageLatencyGaps([...messages, 'fake'], definitions, exempt).join(), /^fake: no latency definition/);
      assert.ok(posted(pages).length > 0, 'the scan found the posts');
      assert.deepStrictEqual(posted(pages).filter((m) => !listed.has(m)), []);
    });
  }
});
