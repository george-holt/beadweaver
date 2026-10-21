import * as assert from 'assert';
import type { ResolvedBead } from '../../../views/beadMentions';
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

suite('renderTextAnswer: linkify bead ids in the body (bw-suxd.5)', () => {
  const req = inputNeededRequest('bw-q', { kind: 'question', text: 'bw-q depends on bw-other <script>x</script>' });
  const html = renderTextAnswer(req, 'N0NCE', MENTIONS);

  test('the asking bead stays plain, another known bead is a pill with explicit flags, markup stays escaped, the pill has a border', () => {
    assert.strictEqual(req.beadId, 'bw-q');
    const pills = pillsIn(html);
    assert.deepStrictEqual(pills.map((p) => p.id), ['bw-other']);
    assert.deepStrictEqual([pills[0].context.beadSession, pills[0].context.beadTerminal, pills[0].context.beadManual], [true, true, false]);
    assert.ok(html.includes('<div class="body">bw-q depends on <span class="bead-pill"'));
    assert.ok(html.includes('&lt;script&gt;x&lt;/script&gt;'));
    assert.match(html, /\.bead-pill \{[^}]*border: 1px solid/);
  });
});
