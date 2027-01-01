import * as assert from 'assert';
import { runInNewContext } from 'vm';
import { Issue } from '../../../backend/types';
import { renderDecisionPanel, decisionScript, VERDICT_SCRIPT } from '../../../views/decisionHtml';
import { PAGE_STATE_SCRIPT } from '../../../views/pageState';
import { ReviewRecording } from '../../../views/recordingReviewHtml';

/** bw-rabb: Looks right / Not right on each [review] and recorded criterion. */

const CRITERIA = '1. The header shows the title\n2. [review] Is the text legible? Yes if it reads. No if not.\n3. The docs say so';
const RECORDING: ReviewRecording = { width: 640, height: 360, after: 'a', before: 'b', chapters: [{ criterion: 1, start: 0, end: 4, before: true }] };

const issue = (): Issue => ({
  id: 'bw-v', title: 'A bead', status: 'in_progress', priority: 2, issueType: 'task', dependencies: [],
  labels: ['dispatch-needs-merge'], acceptanceCriteria: CRITERIA, metadata: {},
});

const render = (over: { recording?: ReviewRecording; kind?: 'ready' | 'failed'; tip?: string } = {}, restore?: Parameters<typeof renderDecisionPanel>[3]): string =>
  renderDecisionPanel(
    { kind: over.kind ?? 'ready', issue: issue(), demoMedia: [], ...('recording' in over ? { recording: over.recording } : { recording: RECORDING }), ...(over.tip ? { branchTip: over.tip } : {}) },
    undefined,
    'n0nce',
    restore,
  );

const markup = (html: string): string => html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '');

interface El {
  tag: string;
  attrs: Record<string, string>;
  id: string;
  name: string;
  className: string;
  type: string;
  value: string;
  checked: boolean;
  hidden: boolean;
  open: boolean;
  textContent: string;
  classList: { toggle(c: string, on: boolean): void; contains(c: string): boolean };
  getAttribute(n: string): string | null;
  setAttribute(n: string, v: string): void;
  addEventListener(type: string, f: () => void): void;
  focus(): void;
  fire(type: string): void;
}

/** A stub document holding every element of the page that has an id or a class the scripts look for. */
function page(html: string, moment?: (n: number) => { t: number; which: string }) {
  const els: El[] = [];
  for (const m of markup(html).matchAll(/<(button|input|textarea|span|p|div)\b([^>]*)>/g)) {
    const attrs: Record<string, string> = {};
    for (const a of m[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) {
      attrs[a[1]] = a[2] ?? '';
    }
    const listeners: Record<string, Array<() => void>> = {};
    const classes = new Set((attrs.class ?? '').split(/\s+/).filter(Boolean));
    const el: El = {
      tag: m[1], attrs, id: attrs.id ?? '', name: attrs.name ?? '', type: attrs.type ?? '', value: attrs.value ?? '', checked: false,
      hidden: 'hidden' in attrs, open: false, textContent: '',
      get className() { return [...classes].join(' '); },
      classList: { toggle: (c, on) => void (on ? classes.add(c) : classes.delete(c)), contains: (c) => classes.has(c) },
      getAttribute: (n) => (n in attrs ? attrs[n] : null),
      setAttribute: (n, v) => void (attrs[n] = v),
      addEventListener: (t, f) => void (listeners[t] ??= []).push(f),
      focus: () => undefined,
      fire: (t) => (listeners[t] ?? []).forEach((f) => f()),
    };
    els.push(el);
  }
  const all = (sel: string): El[] => {
    if (sel.startsWith('textarea[id]')) {
      return els.filter((e) => e.id && (e.tag === 'textarea' || (e.tag === 'input' && e.type === 'text')));
    }
    if (sel.startsWith('input[type="checkbox"]')) {
      return els.filter((e) => e.tag === 'input' && e.type === 'checkbox');
    }
    if (sel === '[data-reveal]') {
      return els.filter((e) => 'data-reveal' in e.attrs);
    }
    return sel.startsWith('.') ? els.filter((e) => e.classList.contains(sel.slice(1))) : [];
  };
  const byId = (id: string): El | null => els.find((e) => e.id === id) ?? null;
  const embedded = /<script type="application\/json" id="bw-page-state">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const sent: Array<Record<string, any>> = [];
  let held: unknown;
  const documentListeners: Record<string, Array<() => void>> = {};
  const document = {
    getElementById: (id: string) => (id === 'bw-page-state' ? (embedded ? { textContent: embedded } : null) : byId(id)),
    querySelectorAll: all,
    querySelector: () => null,
    addEventListener: (t: string, f: () => void) => void (documentListeners[t] ??= []).push(f),
    activeElement: null,
  };
  const window = { scrollY: 0, scrollTo: () => undefined, addEventListener: () => undefined, bwMoment: moment };
  runInNewContext(decisionScript('ready') + PAGE_STATE_SCRIPT + VERDICT_SCRIPT, {
    document, window, Array, Number, Object, Math,
    setTimeout: (f: () => void) => f(), clearTimeout: () => undefined,
    vscode: { postMessage: (m: Record<string, unknown>) => sent.push(JSON.parse(JSON.stringify(m))), getState: () => held, setState: (s: unknown) => void (held = s) },
  });
  const el = (id: string): El => {
    const found = byId(id);
    assert.ok(found, `no element #${id}`);
    return found;
  };
  /** A click as the page sees it: the button's own listeners, then the document's. */
  const click = (id: string): void => {
    el(id).fire('click');
    (documentListeners.click ?? []).forEach((f) => f());
  };
  const type = (id: string, text: string): void => {
    el(id).value = text;
    el(id).fire('input');
    (documentListeners.input ?? []).forEach((f) => f());
  };
  const state = (): any => [...sent].reverse().find((m) => m.type === 'pageState')?.state;
  const verbs = () => sent.filter((m) => m.type !== 'pageState');
  return { el, click, type, state, verbs };
}

suite('criterion verdict (bw-rabb)', () => {
  test('every [review] and every recorded criterion has Looks right and Not right, and no unsatisfied checkbox remains', () => {
    const html = markup(render());
    for (const n of [1, 2]) {
      assert.match(html, new RegExp(`<button [^>]*id="vd-okb-${n}"[^>]*>Looks right</button>`), `criterion ${n}`);
      assert.match(html, new RegExp(`<button [^>]*id="vd-badb-${n}"[^>]*>Not right</button>`), `criterion ${n}`);
    }
    assert.ok(!html.includes('id="vd-okb-3"'), 'neither [review] nor recorded');
    assert.ok(!/unsatisfied/i.test(html));
    assert.ok(!html.includes('class="unsat"'));
  });

  test('without a recording only the [review] criterion has them; a bead that failed has none', () => {
    const plain = markup(render({ recording: undefined }));
    assert.ok(plain.includes('id="vd-okb-2"') && !plain.includes('id="vd-okb-1"'));
    assert.ok(!markup(render({ kind: 'failed' })).includes('id="vd-okb-'));
  });

  test('the decision block says how many criteria the user has marked', () => {
    assert.match(markup(render()), /<p id="vd-count"[^>]*>The user has marked 0 of 2 criteria\.<\/p>/);
    const p = page(render());
    p.click('vd-okb-1');
    assert.strictEqual(p.el('vd-count').textContent, 'The user has marked 1 of 2 criteria.');
    p.click('vd-badb-2');
    assert.strictEqual(p.el('vd-count').textContent, 'The user has marked 2 of 2 criteria, 1 not right.');
  });

  test('a second click takes a mark back, and the two buttons exclude each other', () => {
    const p = page(render());
    p.click('vd-okb-2');
    assert.strictEqual(p.el('vd-okb-2').getAttribute('aria-pressed'), 'true');
    p.click('vd-badb-2');
    assert.strictEqual(p.el('vd-okb-2').getAttribute('aria-pressed'), 'false');
    assert.strictEqual(p.el('vd-badb-2').getAttribute('aria-pressed'), 'true');
    p.click('vd-badb-2');
    assert.strictEqual(p.el('vd-badb-2').getAttribute('aria-pressed'), 'false');
  });

  test('Reject is the main button once a criterion is Not right, and Merge again when none is', () => {
    const p = page(render());
    assert.ok(p.el('btn-merge').classList.contains('btn-primary'));
    p.click('vd-badb-2');
    assert.ok(p.el('btn-reject').classList.contains('btn-primary') && !p.el('btn-reject').classList.contains('btn-secondary'));
    assert.ok(p.el('btn-merge').classList.contains('btn-secondary') && !p.el('btn-merge').classList.contains('btn-primary'));
    p.click('vd-badb-2');
    assert.ok(p.el('btn-merge').classList.contains('btn-primary') && p.el('btn-reject').classList.contains('btn-secondary'));
  });

  test('Not right keeps the moment and recording, and its note opens the Reject reason', () => {
    const p = page(render(), () => ({ t: 7.4, which: 'before' }));
    p.click('vd-badb-1');
    assert.strictEqual(p.el('vd-flag-1').textContent, 'At 0:07, before');
    assert.strictEqual(p.el('vnote-1').hidden, false);
    p.type('vnote-1', 'the count covers the title');
    assert.strictEqual(p.el('reason').hidden, false);
    assert.strictEqual(p.el('reason').value, '#1 (At 0:07, before): the count covers the title\n');
    p.click('btn-reject');
    assert.deepStrictEqual(p.verbs(), [{ type: 'reject', reason: '#1 (At 0:07, before): the count covers the title\n' }]);
    p.click('vd-badb-1');
    assert.strictEqual(p.el('reason').value, '', 'taking the mark back takes its note out of the reason');
  });

  test('what the user typed in the reason stays below the notes', () => {
    const p = page(render());
    p.click('btn-reject');
    p.type('reason', 'also the docs');
    p.click('vd-badb-2');
    p.type('vnote-2', 'too small');
    assert.strictEqual(p.el('reason').value, '#2: too small\nalso the docs');
  });

  test('Merge posts what is marked; Accept and defer posts the criteria marked Not right', () => {
    const p = page(render());
    p.click('vd-okb-1');
    p.click('vd-badb-2');
    p.click('btn-merge');
    assert.deepStrictEqual(p.verbs(), [{ type: 'merge', note: '', approved: [1], notRight: [2] }]);
    p.type('reason', 'later');
    p.click('btn-defer');
    assert.deepStrictEqual(p.verbs()[1], { type: 'acceptAndDefer', deferred: [2], approved: [1], notRight: [2], reason: 'later' });
  });

  test('the marks, moment and note are still there after the page redraws', () => {
    const first = page(render({ tip: 'aaaaaaaa' }), () => ({ t: 2, which: 'after' }));
    first.click('vd-okb-2');
    first.click('vd-badb-1');
    first.type('vnote-1', 'wrong');
    const again = page(render({ tip: 'aaaaaaaa' }, first.state()));
    assert.strictEqual(again.el('vd-okb-2').getAttribute('aria-pressed'), 'true');
    assert.strictEqual(again.el('vd-badb-1').getAttribute('aria-pressed'), 'true');
    assert.strictEqual(again.el('vd-flag-1').textContent, 'At 0:02, after');
    assert.strictEqual(again.el('vnote-1').value, 'wrong');
    assert.strictEqual(again.el('vd-count').textContent, 'The user has marked 2 of 2 criteria, 1 not right.');
    assert.ok(again.el('btn-reject').classList.contains('btn-primary'));
  });

  test('a new commit on the bead branch drops the marks and keeps what was typed', () => {
    const first = page(render({ tip: 'aaaaaaaa' }));
    first.click('vd-badb-2');
    first.type('vnote-2', 'too small');
    const again = page(render({ tip: 'bbbbbbbb' }, first.state()));
    assert.strictEqual(again.el('vd-badb-2').getAttribute('aria-pressed'), 'false');
    assert.strictEqual(again.el('vnote-2').value, 'too small');
  });
});
