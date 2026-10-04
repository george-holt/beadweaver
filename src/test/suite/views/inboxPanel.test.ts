import * as assert from 'assert';
import * as vm from 'vm';
import * as vscode from 'vscode';
import { Issue, IssueBackend } from '../../../backend/types';
import { renderInbox } from '../../../views/inboxHtml';
import { buildInbox } from '../../../views/inboxModel';
import { INBOX_VIEW_TYPE, InboxDeps, InboxPanel, gitBranchDiff } from '../../../views/inboxPanel';

const bead = (id: string, over: Partial<Issue>): Issue => ({
  id, title: `Title ${id}`, status: 'in_progress', priority: 1, issueType: 'task', dependencies: [], updatedAt: '2026-10-03T11:59:00Z', ...over,
});
const QUESTION = bead('bw-in', { labels: ['dispatch-needs-input'], metadata: { question: 'Which port?' } });
const MERGE = bead('bw-mg', { labels: ['dispatch-needs-merge'], metadata: { summary: 'built it', git_branch: 'bead/bw-mg' } });
const FAILED = bead('bw-fl', { labels: ['dispatch-failed'], metadata: { failure_reason: 'x' } });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const html = (issues: Issue[], nonce?: string, clear?: string[]) => renderInbox(buildInbox(issues), nonce, clear);

suite('renderInbox: interactive (with a nonce)', () => {
  test('a needs-input item gets an answer box and send button carrying its id; other categories do not', () => {
    const h = html([QUESTION, MERGE, FAILED], 'n0nce');
    assert.strictEqual(h.match(/<textarea/g)?.length, 1);
    assert.ok(/<textarea[^>]*data-answer-for="bw-in"/.test(h), h);
    assert.ok(/<button[^>]*data-send="bw-in"/.test(h), h);
  });

  test('a ready-to-merge item with a branch gets an open-diff button; without a branch it does not', () => {
    assert.ok(/<button[^>]*data-diff="bw-mg"/.test(html([MERGE], 'n')));
    const noBranch = bead('bw-nb', { labels: ['dispatch-needs-merge'], metadata: { summary: 's' } });
    assert.ok(!html([noBranch], 'n').includes('data-diff='));
  });

  test('CSP allows only the nonce-tagged script and the script is valid JavaScript', () => {
    const h = html([QUESTION], 'abc123');
    assert.ok(h.includes(`script-src 'nonce-abc123'`));
    const script = /<script nonce="abc123">([\s\S]*)<\/script>/.exec(h)![1];
    assert.doesNotThrow(() => new vm.Script(script));
    assert.ok(!/https?:\/\//.test(h), 'no remote URLs');
  });

  test('ids from the store are escaped in attributes', () => {
    const evil = bead('x"><img src=a>', { labels: ['dispatch-needs-input'], metadata: { question: 'q' } });
    const h = html([evil], 'n');
    assert.ok(!h.includes('<img src=a>'));
  });

  test('drafts to clear after an answer are carried as data on the body', () => {
    assert.ok(html([QUESTION], 'n', ['bw-in']).includes('data-clear="bw-in"'));
  });

  test('without a nonce the page stays static: no script, no controls', () => {
    const h = html([QUESTION, MERGE]);
    assert.ok(!/<script|<textarea|<button/.test(h));
  });
});

function fakeBackend(issues: Issue[]): { backend: IssueBackend; notes: { id: string; text: string }[] } {
  const notes: { id: string; text: string }[] = [];
  const backend = {
    list: async () => issues,
    appendNotes: async (id: string, text: string) => {
      notes.push({ id, text });
      const i = issues.find((x) => x.id === id)!;
      i.notes = `${i.notes ?? ''}\n${text}`;
    },
    show: async (id: string) => issues.find((x) => x.id === id)!,
  } as unknown as IssueBackend;
  return { backend, notes };
}

interface Harness {
  deps: InboxDeps;
  changed: vscode.EventEmitter<void>;
  notes: { id: string; text: string }[];
  diffs: { branch: string }[];
  opened: string[];
  errors: string[];
  loads: () => number;
}

function harness(issues: Issue[], over: Partial<InboxDeps> = {}): Harness {
  const { backend, notes } = fakeBackend(issues);
  const changed = new vscode.EventEmitter<void>();
  const diffs: { branch: string }[] = [];
  const opened: string[] = [];
  const errors: string[] = [];
  let loads = 0;
  const deps: InboxDeps = {
    load: async () => (loads++, backend.list()),
    getBackend: () => backend,
    onChange: changed.event,
    readDiff: async (branch) => (diffs.push({ branch }), `diff of ${branch}`),
    showText: async (text) => void opened.push(text),
    showError: (m) => void errors.push(m),
    inbox: (issues) => buildInbox(issues),
    ...over,
  };
  return { deps, changed, notes, diffs, opened, errors, loads: () => loads };
}

suite('InboxPanel', () => {
  teardown(() => {
    InboxPanel.current?.panel.dispose();
  });

  test('opens in an editor tab, a second show reuses it', async () => {
    const h = harness([QUESTION]);
    const a = InboxPanel.show(h.deps);
    const b = InboxPanel.show(h.deps);
    assert.strictEqual(a, b);
    await sleep(100);
    const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { viewType?: string })?.viewType?.endsWith(INBOX_VIEW_TYPE));
    assert.strictEqual(tabs.length, 1);
  });

  test('renders the live beads into the webview, with scripts enabled', async () => {
    const p = InboxPanel.show(harness([QUESTION]).deps);
    await sleep(50);
    assert.ok(p.panel.webview.html.includes('Which port?'));
    assert.ok(p.panel.webview.html.includes('data-answer-for="bw-in"'));
  });

  test('re-reads and re-renders on a change event', async () => {
    const issues = [QUESTION];
    const h = harness(issues);
    const p = InboxPanel.show(h.deps);
    await sleep(50);
    issues.push(bead('bw-new', { labels: ['dispatch-failed'], metadata: { failure_reason: 'boom' } }));
    h.changed.fire();
    await sleep(50);
    assert.ok(p.panel.webview.html.includes('boom'));
  });

  test('a failing read renders a message instead of throwing', async () => {
    const h = harness([], { load: async () => { throw new Error('bd is gone'); } });
    const p = InboxPanel.show(h.deps);
    await sleep(50);
    assert.ok(p.panel.webview.html.includes('bd is gone'));
  });

  test('answer message appends to the notes of that bead and re-renders', async () => {
    const h = harness([QUESTION]);
    const p = InboxPanel.show(h.deps);
    await sleep(50);
    const before = h.loads();
    await p.handleMessage({ type: 'answer', id: 'bw-in', text: 'Use 8080' });
    assert.strictEqual(h.notes.length, 1);
    assert.strictEqual(h.notes[0].id, 'bw-in');
    assert.ok(h.notes[0].text.includes('Use 8080'));
    await sleep(50);
    assert.ok(h.loads() > before, 're-read after the write');
    assert.ok(p.panel.webview.html.includes('data-clear="bw-in"'), 'draft cleared on the re-render');
  });

  test('an answer for an id that is not a needs-input item is refused and writes nothing', async () => {
    const h = harness([QUESTION, FAILED]);
    const p = InboxPanel.show(h.deps);
    await sleep(50);
    await p.handleMessage({ type: 'answer', id: 'bw-fl', text: 'hi' });
    await p.handleMessage({ type: 'answer', id: 'nope', text: 'hi' });
    assert.strictEqual(h.notes.length, 0);
    assert.strictEqual(h.errors.length, 2);
  });

  test('a failed write is reported and does not clear the draft', async () => {
    const h = harness([QUESTION]);
    (h.deps.getBackend() as unknown as { appendNotes: () => Promise<void> }).appendNotes = async () => { throw new Error('bd note failed'); };
    const p = InboxPanel.show(h.deps);
    await sleep(50);
    await p.handleMessage({ type: 'answer', id: 'bw-in', text: 'x' });
    assert.ok(h.errors.some((e) => e.includes('bd note failed')));
    assert.ok(!p.panel.webview.html.includes('data-clear='));
  });

  test('an empty answer is reported and nothing is written', async () => {
    const h = harness([QUESTION]);
    const p = InboxPanel.show(h.deps);
    await sleep(50);
    await p.handleMessage({ type: 'answer', id: 'bw-in', text: '  ' });
    assert.strictEqual(h.notes.length, 0);
    assert.strictEqual(h.errors.length, 1);
  });

  test('diff message reads the branch recorded on the bead (not one the page supplies) and shows it', async () => {
    const h = harness([MERGE]);
    const p = InboxPanel.show(h.deps);
    await sleep(50);
    await p.handleMessage({ type: 'diff', id: 'bw-mg', branch: '--output=evil' });
    assert.deepStrictEqual(h.diffs, [{ branch: 'bead/bw-mg' }]);
    assert.deepStrictEqual(h.opened, ['diff of bead/bw-mg']);
  });

  test('diff for an item that is not ready-to-merge is refused', async () => {
    const h = harness([QUESTION]);
    const p = InboxPanel.show(h.deps);
    await sleep(50);
    await p.handleMessage({ type: 'diff', id: 'bw-in' });
    assert.strictEqual(h.diffs.length, 0);
    assert.strictEqual(h.errors.length, 1);
  });

  test('malformed messages are ignored', async () => {
    const h = harness([QUESTION]);
    const p = InboxPanel.show(h.deps);
    await sleep(50);
    await p.handleMessage(undefined);
    await p.handleMessage({ type: 'answer', id: 5, text: {} });
    assert.strictEqual(h.notes.length, 0);
  });

  test('disposing clears current and stops listening', async () => {
    const h = harness([QUESTION]);
    const p = InboxPanel.show(h.deps);
    await sleep(50);
    p.panel.dispose();
    assert.strictEqual(InboxPanel.current, undefined);
    const before = h.loads();
    h.changed.fire();
    await sleep(50);
    assert.strictEqual(h.loads(), before);
  });
});

suite('gitBranchDiff', () => {
  test('refuses branch names that could be read as options or contain odd characters', async () => {
    const read = gitBranchDiff('.');
    assert.strictEqual(await read('--output=x'), undefined);
    assert.strictEqual(await read('a b'), undefined);
    assert.strictEqual(await read(''), undefined);
  });
});

suite('beadweaver.openInbox command', () => {
  test('is contributed and registered', async () => {
    assert.ok((await vscode.commands.getCommands(true)).includes('beadweaver.openInbox'));
    const ext = vscode.extensions.getExtension('george-holt.beadweaver');
    const cmds = (ext?.packageJSON.contributes.commands as { command: string }[]).map((c) => c.command);
    assert.ok(cmds.includes('beadweaver.openInbox'));
  });
});
