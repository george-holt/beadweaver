import * as assert from 'assert';
import type { ResolvedBead } from '../../../views/beadMentions';
import * as vscode from 'vscode';
import { CreateIssueInput, Issue } from '../../../backend/types';
import type { CapacityCost } from '../../../dispatch/capacityCost';
import { billSection } from '../../../views/decisionHtml';
import { SCOPE_OPTION_ADD, SCOPE_OPTION_DEFER, SCOPE_OPTION_DROP } from '../../../dispatch/conventions';
import { PendingAsk } from '../../../dispatch/permissionBroker';
import { ASK_FORM_VIEW_TYPE, AskFormPanel, ScopeAskDeps } from '../../../views/askFormPanel';
import { renderAskForm, renderPermissionForm } from '../../../views/askFormHtml';
import { AskQuestion, parseQuestions } from '../../../views/askPrompt';
import { settledAt } from '../waitFor';

// bw-kahf: a dispatched session's AskUserQuestion answered in one webview form instead of a quick pick per question.

const INPUT = {
  questions: [
    {
      question: 'Which database?',
      header: 'DB',
      multiSelect: false,
      options: [
        { label: 'sqlite', description: 'a file next to the app', preview: 'db.sqlite <&>' },
        { label: '<b>postgres</b>', description: 'a server' },
      ],
    },
    { question: 'Which checks?', header: 'Checks', multiSelect: true, options: [{ label: 'lint' }, { label: 'unit' }] },
  ],
};
const ask = (toolUseId = 'toolu_q'): PendingAsk => ({ beadId: 'bw-q', sessionId: 's', toolUseId, toolName: 'AskUserQuestion', input: INPUT });
const questions = (): AskQuestion[] => parseQuestions(INPUT)!;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const formTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { viewType?: string })?.viewType?.endsWith(ASK_FORM_VIEW_TYPE));

suite('renderAskForm (bw-kahf)', () => {
  const html = renderAskForm(ask(), questions(), 'N0NCE');

  test('every question at once: a radio group for a single-select, checkboxes for a multi-select, each with an Other field', () => {
    assert.match(html, /<input type="radio" name="q0" value="sqlite"/);
    assert.match(html, /<input type="checkbox" name="q1" value="lint"/);
    assert.match(html, /<input type="checkbox" name="q1" value="unit"/);
    assert.match(html, /data-other="0"/);
    assert.match(html, /data-other="1"/);
    assert.ok(html.indexOf('Which database?') < html.indexOf('Which checks?'));
  });

  test('shows the header, each option description and preview, and the bead that asks', () => {
    assert.ok(html.includes('a file next to the app'));
    assert.ok(html.includes('a server'));
    assert.match(html, /<pre[^>]*>db\.sqlite &lt;&amp;&gt;<\/pre>/);
    assert.ok(html.includes('>DB<'));
    assert.ok(html.includes('bw-q'));
  });

  test('escapes the session text, labels included', () => {
    assert.ok(!html.includes('<b>postgres</b>'));
    assert.ok(html.includes('value="&lt;b&gt;postgres&lt;/b&gt;"'));
  });

  test('one nonce-tagged script under a CSP that allows only it; the script posts submit and shows an error it is sent', () => {
    assert.match(html, /script-src 'nonce-N0NCE'/);
    assert.match(html, /default-src 'none'/);
    assert.strictEqual((html.match(/<script/g) ?? []).length, 1);
    assert.match(html, /<script nonce="N0NCE">/);
    assert.match(html, /type: 'submit'/);
    assert.match(html, /id="error"/);
  });
});

suite('AskFormPanel (bw-kahf)', () => {
  teardown(() => AskFormPanel.disposeAll());

  test('opens an editor tab for the ask; asking again for the same ask reuses the tab and the answer', async () => {
    const first = AskFormPanel.show(ask(), questions());
    const second = AskFormPanel.show(ask(), questions());
    assert.strictEqual(await settledAt(() => formTabs().length, 1), 1);
    assert.ok(AskFormPanel.of(ask())!.panel.webview.html.includes('Which checks?'));
    await AskFormPanel.of(ask())!.handleMessage({ type: 'submit', picks: [{ picked: ['sqlite'] }, { picked: ['unit'] }] });
    assert.deepStrictEqual(await first, { 'Which database?': 'sqlite', 'Which checks?': 'unit' });
    assert.deepStrictEqual(await second, { 'Which database?': 'sqlite', 'Which checks?': 'unit' });
  });

  test('a valid submit resolves with the answers and closes the tab', async () => {
    const answered = AskFormPanel.show(ask(), questions());
    await AskFormPanel.of(ask())!.handleMessage({ type: 'submit', picks: [{ picked: [], other: 'mysql' }, { picked: ['lint', 'unit'] }] });
    assert.deepStrictEqual(await answered, { 'Which database?': 'mysql', 'Which checks?': 'lint, unit' });
    assert.strictEqual(AskFormPanel.of(ask()), undefined);
    // The tab list updates asynchronously, and the previous test's disposed tab may not be gone yet either:
    // a fixed sleep(100) here saw 2 !== 0 under load (bw-sqjc).
    assert.strictEqual(await settledAt(() => formTabs().length, 0), 0);
  });

  test('an invalid submit is refused back to the page and resolves nothing', async () => {
    let settled = false;
    void AskFormPanel.show(ask(), questions()).then(() => (settled = true));
    const p = AskFormPanel.of(ask())!;
    const posted: unknown[] = [];
    p.post = (m) => void posted.push(m);
    await p.handleMessage({ type: 'submit', picks: [{ picked: [] }, { picked: ['unit'] }] });
    await p.handleMessage({ type: 'submit', picks: 'nonsense' });
    await p.handleMessage({ type: 'other' });
    await sleep(20);
    assert.deepStrictEqual(posted, [
      { type: 'error', message: 'Answer "Which database?".' },
      { type: 'error', message: 'Answer "Which database?".' },
    ]);
    assert.strictEqual(settled, false);
    assert.ok(AskFormPanel.of(ask()));
  });

  test('closing the tab resolves undefined: nothing is answered', async () => {
    const answered = AskFormPanel.show(ask(), questions());
    AskFormPanel.of(ask())!.panel.dispose();
    assert.strictEqual(await answered, undefined);
  });

  test('closeGone closes the forms of asks no longer pending, and leaves the others', async () => {
    const gone = AskFormPanel.show(ask('toolu_gone'), questions());
    void AskFormPanel.show(ask('toolu_kept'), questions());
    AskFormPanel.closeGone([ask('toolu_kept')]);
    assert.strictEqual(await gone, undefined);
    assert.strictEqual(AskFormPanel.of(ask('toolu_gone')), undefined);
    assert.ok(AskFormPanel.of(ask('toolu_kept')));
  });
});

// bw-jmqz.6: a mid-work Scope ask forks to the decision-style screen instead of the plain form.
const SCOPE_TEXT = 'Add a dark-mode toggle to settings too?';
const scopeInput = (question = SCOPE_TEXT) => ({
  questions: [{ question, header: 'Scope', multiSelect: false, options: [{ label: SCOPE_OPTION_ADD }, { label: SCOPE_OPTION_DEFER }, { label: SCOPE_OPTION_DROP }] }],
});
const scopeAsk = (toolUseId = 'toolu_scope'): PendingAsk => ({ beadId: 'bw-s', sessionId: 's', toolUseId, toolName: 'AskUserQuestion', input: scopeInput() });
const scopeQuestions = (question = SCOPE_TEXT): AskQuestion[] => parseQuestions(scopeInput(question))!;

function fakeIssue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'in_progress', priority: 2, issueType: 'task', dependencies: [], ...over };
}

function scopeDeps(bead: Issue, epic?: Issue): ScopeAskDeps & { creates: CreateIssueInput[] } {
  const creates: CreateIssueInput[] = [];
  return {
    creates,
    backend: {
      async show(id: string): Promise<Issue> {
        if (id === bead.id) return bead;
        if (epic && id === epic.id) return epic;
        throw new Error(`no such issue: ${id}`);
      },
      async create(input: CreateIssueInput): Promise<Issue> {
        creates.push(input);
        return fakeIssue('bw-follow', { title: input.title, parent: input.parent });
      },
    },
  };
}

suite('scopeAsk: the Scope ask forks to the decision screen (bw-jmqz.6)', () => {
  teardown(() => AskFormPanel.disposeAll());

  test('a Scope ask with deps opens the decision-style screen: customer value, bill and the three options, no Other field', async () => {
    const bead = fakeIssue('bw-s', { description: 'Customer value: a user who wants dark mode everywhere.\n\nBody.' });
    const deps = scopeDeps(bead);
    void AskFormPanel.show(scopeAsk(), scopeQuestions(), deps);
    await new Promise((r) => setTimeout(r, 20)); // let the async showScope settle before reading html
    const html = AskFormPanel.of(scopeAsk())!.panel.webview.html;
    assert.ok(html.includes('Customer value'), 'customer value section');
    assert.ok(html.includes('a user who wants dark mode everywhere'), 'customer value text');
    assert.ok(html.includes('<h2>Costs</h2>') && !html.includes('btn-explain-cost'), 'Costs heading, with no Explain control the screen cannot wire');
    assert.ok(html.includes(SCOPE_TEXT), 'the scope, stated in the question');
    assert.ok(html.includes(`value="${SCOPE_OPTION_ADD}"`), 'Add option');
    assert.ok(html.includes(`value="${SCOPE_OPTION_DEFER}"`), 'Defer option');
    assert.ok(html.includes(`value="${SCOPE_OPTION_DROP}"`), 'Drop option');
    assert.ok(!html.includes('data-other'), 'no free-text Other field');
  });

  test('a plan bead\'s Bill shows the same share here as on the decision screen, and "calibrating" with no rate (bw-erbt)', async () => {
    const usage = JSON.stringify({ total_cost_usd: 3.27, input_tokens: 1_000_000, output_tokens: 1_000_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, per_model: {} });
    const bead = fakeIssue('bw-s', { metadata: { billing_mode: 'plan', dispatch_usage: usage } });
    const cost: CapacityCost = {
      window: { basisCount: 4, perMillionTokens: 6, ownUse: 0, ownUseIntervals: 0 },
      week: { basisCount: 4, perMillionTokens: 1.5, ownUse: 0, ownUseIntervals: 0 },
    };
    void AskFormPanel.show(scopeAsk(), scopeQuestions(), { ...scopeDeps(bead), capacityCost: async () => cost });
    await new Promise((r) => setTimeout(r, 20));
    const html = AskFormPanel.of(scopeAsk())!.panel.webview.html;
    assert.ok(html.includes(billSection(bead, cost)), 'the very section the decision screen renders');
    assert.ok(html.includes('about 3% (based on 4 beads)') && html.includes('about 12% (based on 4 beads)'), 'a stated percentage');
    assert.ok(!html.includes('not enough readings'));
    AskFormPanel.disposeAll();
    void AskFormPanel.show(scopeAsk(), scopeQuestions(), scopeDeps(bead));
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual((AskFormPanel.of(scopeAsk())!.panel.webview.html.match(/calibrating/g) ?? []).length, 2);
  });

  test('any other ask -- wrong header, or not the fixed three options -- keeps the plain form, even with deps given', async () => {
    const deps = scopeDeps(fakeIssue('bw-s'));
    const wrongHeader = parseQuestions({ questions: [{ question: 'x', header: 'Other', multiSelect: false, options: [{ label: SCOPE_OPTION_ADD }, { label: SCOPE_OPTION_DEFER }, { label: SCOPE_OPTION_DROP }] }] })!;
    void AskFormPanel.show({ ...scopeAsk('toolu_a'), input: { questions: wrongHeader } }, wrongHeader, deps);
    const html1 = AskFormPanel.of(scopeAsk('toolu_a'))!.panel.webview.html;
    assert.ok(html1.includes('data-other'), 'plain form, Other field present');

    const wrongOptions = parseQuestions({ questions: [{ question: 'x', header: 'Scope', multiSelect: false, options: [{ label: SCOPE_OPTION_ADD }, { label: 'Something else' }] }] })!;
    void AskFormPanel.show({ ...scopeAsk('toolu_b'), input: { questions: wrongOptions } }, wrongOptions, deps);
    const html2 = AskFormPanel.of(scopeAsk('toolu_b'))!.panel.webview.html;
    assert.ok(html2.includes('data-other'), 'plain form, Other field present');

    assert.deepStrictEqual(deps.creates, []);
  });

  test('Add to this bead answers with its own label and creates nothing', async () => {
    const deps = scopeDeps(fakeIssue('bw-s'));
    const answered = AskFormPanel.show(scopeAsk(), scopeQuestions(), deps);
    await new Promise((r) => setTimeout(r, 20));
    await AskFormPanel.of(scopeAsk())!.handleMessage({ type: 'submit', choice: SCOPE_OPTION_ADD });
    assert.deepStrictEqual(await answered, { [SCOPE_TEXT]: SCOPE_OPTION_ADD });
    assert.deepStrictEqual(deps.creates, []);
  });

  test('Drop answers with its own label and creates nothing', async () => {
    const deps = scopeDeps(fakeIssue('bw-s'));
    const answered = AskFormPanel.show(scopeAsk(), scopeQuestions(), deps);
    await new Promise((r) => setTimeout(r, 20));
    await AskFormPanel.of(scopeAsk())!.handleMessage({ type: 'submit', choice: SCOPE_OPTION_DROP });
    assert.deepStrictEqual(await answered, { [SCOPE_TEXT]: SCOPE_OPTION_DROP });
    assert.deepStrictEqual(deps.creates, []);
  });

  test('Defer to a new bead creates the follow-up under the epic, carrying the customer value and "mid-work", and answers with its id', async () => {
    const epic = fakeIssue('bw-epic', { description: 'Customer value: a user who wants dark mode everywhere.' });
    const bead = fakeIssue('bw-s', { parent: epic.id, priority: 1 });
    const deps = scopeDeps(bead, epic);
    const answered = AskFormPanel.show(scopeAsk(), scopeQuestions(), deps);
    await new Promise((r) => setTimeout(r, 20));
    await AskFormPanel.of(scopeAsk())!.handleMessage({ type: 'submit', choice: SCOPE_OPTION_DEFER });
    assert.deepStrictEqual(await answered, { [SCOPE_TEXT]: 'bw-follow' });
    assert.strictEqual(deps.creates.length, 1);
    assert.strictEqual(deps.creates[0].parent, 'bw-epic');
    assert.ok(deps.creates[0].description!.includes('Customer value: a user who wants dark mode everywhere.'));
    assert.ok(deps.creates[0].description!.includes(`Deferred from bw-s mid-work: ${SCOPE_TEXT}`));
  });

  test('without deps, a Scope-shaped ask keeps the plain form', async () => {
    void AskFormPanel.show(scopeAsk(), scopeQuestions());
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(AskFormPanel.of(scopeAsk())!.panel.webview.html.includes('data-other'));
  });
});

// bw-wubr: a permission ask answered in the same kind of tab, instead of a pick list and a prefix input box.
const bashAsk = (command: string, toolUseId = 'toolu_p'): PendingAsk => ({ beadId: 'bw-p', sessionId: 's', toolUseId, toolName: 'Bash', input: { command } });
const SHELL_CHOICES = ['Allow once', 'Allow for this session', 'Deny'];

suite('renderPermissionForm (bw-wubr)', () => {
  const long = `node -e "${'x'.repeat(300)}" && echo <done>`;
  const html = renderPermissionForm(bashAsk(long), { choices: SHELL_CHOICES, prefixes: ['node -e', 'echo <done>'], preselect: 'Allow for this session' }, 'N0NCE');

  test('the whole command, escaped and not shortened, with the tool and the bead', () => {
    assert.ok(html.includes('x'.repeat(300)));
    assert.ok(html.includes('echo &lt;done&gt;'));
    assert.ok(html.includes('bw-p'));
    assert.ok(html.includes('Bash'));
  });

  test('one radio per choice, the preselected one checked; one prefix field per prefix', () => {
    for (const c of SHELL_CHOICES) {
      assert.ok(html.includes(`<input type="radio" name="choice" value="${c}"`), c);
    }
    assert.match(html, /value="Allow for this session" checked/);
    assert.strictEqual((html.match(/data-prefix="/g) ?? []).length, 2);
    assert.ok(html.includes('value="echo &lt;done&gt;"'));
  });

  test('a tool that is not a shell gets no prefix fields; nothing preselected checks nothing', () => {
    const edit = renderPermissionForm({ ...bashAsk('x'), toolName: 'Edit', input: { file_path: 'src/a.ts' } }, { choices: ['Allow once', 'Deny'], prefixes: [] }, 'N0NCE');
    assert.ok(edit.includes('src/a.ts'));
    assert.ok(!edit.includes('data-prefix="'));
    assert.ok(!edit.includes(' checked'));
  });

  test('one nonce-tagged script that posts submit', () => {
    assert.strictEqual((html.match(/<script/g) ?? []).length, 1);
    assert.match(html, /script-src 'nonce-N0NCE'/);
    assert.match(html, /type: 'submit'/);
  });
});

suite('AskFormPanel.showPermission (bw-wubr)', () => {
  teardown(() => AskFormPanel.disposeAll());
  const offer = { choices: SHELL_CHOICES, prefixes: ['npx tsc -p', 'tail -3'] };
  const command = 'cd /w && npx tsc -p . | tail -3';

  test('Allow once resolves with the choice alone and closes the tab', async () => {
    const answered = AskFormPanel.showPermission(bashAsk(command), offer);
    await AskFormPanel.of(bashAsk(command))!.handleMessage({ type: 'submit', choice: 'Allow once', prefixes: ['ignored'] });
    assert.deepStrictEqual(await answered, { choice: 'Allow once' });
    assert.strictEqual(AskFormPanel.of(bashAsk(command)), undefined);
  });

  test('Allow for this session resolves with the trimmed, non-blank prefixes', async () => {
    const answered = AskFormPanel.showPermission(bashAsk(command), offer);
    await AskFormPanel.of(bashAsk(command))!.handleMessage({ type: 'submit', choice: 'Allow for this session', prefixes: [' npx tsc -p ', '', 'tail -3'] });
    assert.deepStrictEqual(await answered, { choice: 'Allow for this session', prefixes: ['npx tsc -p', 'tail -3'] });
  });

  test('refused back to the page: no choice, a choice not offered', async () => {
    void AskFormPanel.showPermission(bashAsk(command), { choices: ['Allow once', 'Deny'], prefixes: [] });
    const p = AskFormPanel.of(bashAsk(command))!;
    const posted: unknown[] = [];
    p.post = (m) => void posted.push(m);
    await p.handleMessage({ type: 'submit' });
    await p.handleMessage({ type: 'submit', choice: 'Allow for this session', prefixes: ['npx tsc -p'] });
    assert.deepStrictEqual(posted, [
      { type: 'error', message: 'Choose Allow once or Deny.' },
      { type: 'error', message: 'Choose Allow once or Deny.' },
    ]);
    assert.ok(AskFormPanel.of(bashAsk(command)));
  });

  test('refused back to the page: a prefix that starts no command in the line', async () => {
    let settled = false;
    void AskFormPanel.showPermission(bashAsk(command), offer).then(() => (settled = true));
    const p = AskFormPanel.of(bashAsk(command))!;
    const posted: unknown[] = [];
    p.post = (m) => void posted.push(m);
    await p.handleMessage({ type: 'submit', choice: 'Allow for this session', prefixes: ['rm'] });
    await sleep(10);
    assert.deepStrictEqual(posted, [{ type: 'error', message: 'Each prefix must be the start of a command in the line.' }]);
    assert.strictEqual(settled, false);
  });
});

const SELF_IDS = new Set(['bw-q']);
/** A store that knows the self bead and one other open bead with a session and a terminal. */
const MENTIONS = (id: string): ResolvedBead =>
  id === 'bw-other'
    ? { kind: 'open', id, title: 'Other', state: 'in-session', session: true, terminal: true, manual: false, held: false, labelConflict: false, mergedUnverified: false }
    : SELF_IDS.has(id)
      ? { kind: 'open', id, title: 'Self', state: 'needs-input', session: true, terminal: false, manual: false, held: false, labelConflict: false, mergedUnverified: false }
      : { kind: 'unknown', id };

/** bw-suxd.5: every `span.bead-pill` in `html`, with the context its right-click menu gets. */
function pillsIn(html: string): { id: string; context: Record<string, unknown> }[] {
  const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return [...html.matchAll(/<span class="bead-pill" tabindex="0" title="[^"]*" data-vscode-context="([^"]*)">([^<]*)<\/span>/g)].map((m) => ({ id: m[2], context: JSON.parse(unescape(m[1])) }));
}

suite('renderAskForm: linkify bead ids in question and option text (bw-suxd.5)', () => {
  const linked = {
    questions: [{ question: 'Should bw-q wait on bw-other?', header: 'Order', multiSelect: false, options: [{ label: 'Wait for bw-other', description: 'bw-q <b>idles</b>' }, { label: 'Go now' }] }],
  };
  const html = renderAskForm(ask(), parseQuestions(linked)!, 'N0NCE', MENTIONS);

  test('ask.beadId stays plain, another known bead is a pill in the question and the option, markup stays escaped', () => {
    const pills = pillsIn(html);
    assert.deepStrictEqual(pills.map((p) => p.id), ['bw-other', 'bw-other']);
    assert.deepStrictEqual([pills[0].context.beadSession, pills[0].context.beadTerminal, pills[0].context.beadManual], [true, true, false]);
    assert.ok(html.includes('Should bw-q wait on <span class="bead-pill"'));
    assert.ok(html.includes('value="Wait for bw-other"'), 'the submitted value is the plain label');
    assert.ok(html.includes('bw-q &lt;b&gt;idles&lt;/b&gt;'));
    assert.match(html, /\.bead-pill \{[^}]*border: 1px solid/);
  });
});
