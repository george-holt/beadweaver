import * as assert from 'assert';
import * as vscode from 'vscode';
import { PendingAsk } from '../../../dispatch/permissionBroker';
import { ASK_FORM_VIEW_TYPE, AskFormPanel } from '../../../views/askFormPanel';
import { renderAskForm, renderPermissionForm } from '../../../views/askFormHtml';
import { AskQuestion, parseQuestions } from '../../../views/askPrompt';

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
    await sleep(100);
    assert.strictEqual(formTabs().length, 1);
    assert.ok(AskFormPanel.of(ask())!.panel.webview.html.includes('Which checks?'));
    await AskFormPanel.of(ask())!.handleMessage({ type: 'submit', picks: [{ picked: ['sqlite'] }, { picked: ['unit'] }] });
    assert.deepStrictEqual(await first, { 'Which database?': 'sqlite', 'Which checks?': 'unit' });
    assert.deepStrictEqual(await second, { 'Which database?': 'sqlite', 'Which checks?': 'unit' });
  });

  test('a valid submit resolves with the answers and closes the tab', async () => {
    const answered = AskFormPanel.show(ask(), questions());
    await AskFormPanel.of(ask())!.handleMessage({ type: 'submit', picks: [{ picked: [], other: 'mysql' }, { picked: ['lint', 'unit'] }] });
    assert.deepStrictEqual(await answered, { 'Which database?': 'mysql', 'Which checks?': 'lint, unit' });
    await sleep(100);
    assert.strictEqual(AskFormPanel.of(ask()), undefined);
    assert.strictEqual(formTabs().length, 0);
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
