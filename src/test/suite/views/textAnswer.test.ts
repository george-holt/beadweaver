import * as assert from 'assert';
import { inputNeededRequest, renderTextAnswer, TextAnswerPanel } from '../../../views/textAnswerPanel';

// bw-wubr: Input needed (and Send back) answered in an editor tab with the full question and a multi-line box,
// instead of an input box whose prompt cut the question at 600 characters.

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

suite('inputNeededRequest (bw-wubr)', () => {
  test('a question: the whole text, however long, under "The session asks"', () => {
    const text = `Which port? ${'detail '.repeat(200)}END`;
    const r = inputNeededRequest('bw-q', { kind: 'question', text });
    assert.strictEqual(r.title, 'Input needed: bw-q');
    assert.strictEqual(r.label, 'The session asks');
    assert.strictEqual(r.body, text);
    assert.match(r.hint, /resumes the same session/);
  });

  test('a failed verify says so; no text says that too', () => {
    assert.strictEqual(inputNeededRequest('bw-f', { kind: 'failed', text: 'pytest: 2 failed' }).label, 'Verify failed');
    assert.strictEqual(inputNeededRequest('bw-f', { kind: 'question', text: '' }).body, '(the session left no text)');
  });

  test('bw-rqxu: a blocked bead gets its own label, not "Verify failed"', () => {
    const text = 'Criterion 1: does the thing\nNot met: ambiguous spec';
    const r = inputNeededRequest('bw-f', { kind: 'blocked', text });
    assert.strictEqual(r.label, 'Blocked — your call');
    assert.strictEqual(r.body, text);
  });
});

suite('renderTextAnswer (bw-wubr)', () => {
  const html = renderTextAnswer({ title: 'Input needed: bw-q', label: 'The session asks', body: 'Use <port>?\nline two', hint: 'Your answer resumes the same session.' }, 'N0NCE');

  test('the body escaped with its line breaks kept, a multi-line answer box, one nonce-tagged script', () => {
    assert.ok(html.includes('Use &lt;port&gt;?\nline two'));
    assert.match(html, /white-space: pre-wrap/);
    assert.match(html, /<textarea/);
    assert.strictEqual((html.match(/<script/g) ?? []).length, 1);
    assert.match(html, /script-src 'nonce-N0NCE'/);
    assert.match(html, /type: 'submit'/);
  });
});

suite('TextAnswerPanel (bw-wubr)', () => {
  teardown(() => TextAnswerPanel.disposeAll());
  const req = { title: 'Input needed: bw-q', label: 'The session asks', body: 'Which port?', hint: '' };

  test('a submit resolves with the trimmed text and closes the tab; showing the same title again reuses it', async () => {
    const a = TextAnswerPanel.show(req);
    const b = TextAnswerPanel.show(req);
    await TextAnswerPanel.of(req.title)!.handleMessage({ type: 'submit', text: '  8080\n' });
    assert.strictEqual(await a, '8080');
    assert.strictEqual(await b, '8080');
    assert.strictEqual(TextAnswerPanel.of(req.title), undefined);
  });

  test('a blank answer is refused back to the page; closing resolves undefined', async () => {
    let value: string | undefined = 'unset';
    void TextAnswerPanel.show(req).then((v) => (value = v));
    const p = TextAnswerPanel.of(req.title)!;
    const posted: unknown[] = [];
    p.post = (m) => void posted.push(m);
    await p.handleMessage({ type: 'submit', text: '   ' });
    await p.handleMessage({ type: 'submit', text: 42 });
    await sleep(10);
    assert.deepStrictEqual(posted, [
      { type: 'error', message: 'Type an answer.' },
      { type: 'error', message: 'Type an answer.' },
    ]);
    assert.strictEqual(value, 'unset');
    p.panel.dispose();
    await sleep(10);
    assert.strictEqual(value, undefined);
  });
});
