import * as assert from 'assert';
import * as vm from 'vm';
import { BeadComment, Issue } from '../../../backend/types';
import { formatEvent } from '../../../dispatch/events';
import { FORM_SCRIPT } from '../../../views/beadForm';
import { fieldsOf, planBeadSave } from '../../../views/beadFormModel';
import { BeadPanelState, renderBeadPanel } from '../../../views/beadPanelHtml';
import { renderDecisionPanel } from '../../../views/decisionHtml';

/** bw-sjkr: the bead page is a bead card, the result above what is asked, then relations and the record. */

type Extra = Omit<Extract<BeadPanelState, { kind: 'bead' }>, 'kind' | 'issue'>;

function issue(over: Partial<Issue> = {}): Issue {
  return { id: 'bw-1', title: 'Title', status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}
const render = (i: Issue, extra: Extra = {}): string => renderBeadPanel({ kind: 'bead', issue: i, ...extra });

const cardOf = (html: string): string => html.slice(html.indexOf('class="bead-card"'), html.indexOf('<div class="detail">'));
/** One folded row, from its summary to its end; '' when the page has none. */
function rowOf(html: string, id: string): string {
  const start = html.indexOf(`id="row-${id}"`);
  return start < 0 ? '' : html.slice(html.indexOf('<summary', start), html.indexOf('<!-- /row -->', start));
}
const resultOf = (html: string): string => {
  const start = html.indexOf('data-result=');
  return start < 0 ? '' : html.slice(start, html.indexOf('>What is asked<'));
};

const HANDOFF = {
  outcome: 'done',
  summary: 'Built the thing.',
  handoff: 'What was found.',
  handoff_at: '2026-10-02T12:00:00.000Z',
  ac_evidence: JSON.stringify([
    { criterion: 1, met: true, evidence: 'npm test, exit 0' },
    { criterion: 2, met: true, evidence: 'screenshot', review: 'Judge the colour' },
  ]),
  verify: JSON.stringify({ passed: true, at: '2026-10-02T12:10:00.000Z' }),
};
const CRITERIA = '1. It adds the thing.\n2. [review] The badge looks right.';

suite('bead page: the bead card (bw-sjkr)', () => {
  test('one card holds id, state, title, type, priority, status, assignee, value, flywheel, size, epic, labels and Save', () => {
    const html = render(issue({ parent: 'bw-epic', assignee: 'Ann', labels: ['ui'] }));
    assert.strictEqual(html.match(/class="bead-card"/g)?.length, 1);
    const card = cardOf(html);
    assert.ok(card.includes('<code>bw-1</code>') && card.includes('id="bf-copy-id"'), 'id with Copy');
    assert.ok(card.includes('state-badge') && card.includes('Not started'), 'state');
    for (const id of ['bf-title', 'bf-type', 'bf-priority', 'bf-status', 'bf-assignee', 'bf-value', 'bf-flywheel', 'bf-size', 'bf-parent', 'bf-labels']) {
      assert.match(card, new RegExp(`<(input|select|textarea)[^>]*id="${id}"`), `${id} is an input`);
    }
    assert.match(card, /<label for="bf-parent">Epic<\/label>/);
    assert.match(card, /id="bf-save" disabled>Save</);
  });

  test('status and dependency kinds read in plain words and keep their saved values; an unknown value is still listed', () => {
    const html = render(issue({ status: 'in_progress', dependencies: [{ dependsOnId: 'bw-2', type: 'discovered-from' }, { dependsOnId: 'bw-3', type: 'odd-kind' }] }));
    assert.match(html, /<option value="in_progress" selected>In progress<\/option>/);
    assert.match(html, /<option value="discovered-from" selected>Discovered from<\/option>/);
    assert.match(html, /<option value="odd-kind" selected>odd-kind<\/option>/);
  });
});

suite('bead page: the Result group (bw-sjkr)', () => {
  test('a bead with no handoff has no Result group', () => {
    assert.strictEqual(resultOf(render(issue({ labels: ['dispatch-needs-merge'] }))), '');
  });

  test('Ready to merge: one summary line, the agent summary and Open Merge screen, above What is asked, with nothing that decides', () => {
    const html = render(issue({ acceptanceCriteria: CRITERIA, labels: ['dispatch-needs-merge'], metadata: HANDOFF }));
    const result = resultOf(html);
    assert.ok(result.startsWith('data-result="ready"'), 'above What is asked');
    assert.match(result, /<strong>Ready to merge\.<\/strong> <strong>2 of 2<\/strong> acceptance criteria met\. No verify results were recorded\. Files changed/);
    assert.ok(result.includes('Built the thing.') && result.includes('id="btn-open-decision">Open Merge screen<'));
    assert.ok(result.includes('Criterion 2 is for the user to review'));
    assert.ok(!/<input|<textarea|>Merge<|>Reject|>Accept and defer/.test(result), 'read-only');
  });

  test('Stuck: the same shape, with a button for the decision screen', () => {
    const result = resultOf(render(issue({ labels: ['dispatch-waiting'], metadata: { ...HANDOFF, waiting_reason: 'checks-failed' } })));
    assert.ok(result.startsWith('data-result="stuck"'), result.slice(0, 40));
    assert.ok(result.includes('<strong>Stuck.</strong>') && result.includes('>Open decision screen<'));
  });

  const merged = (metadata: Record<string, string>): Issue =>
    issue({ status: 'closed', acceptanceCriteria: CRITERIA, closedAt: '2026-10-03T09:00:00.000Z', metadata: { ...HANDOFF, merged_commit: 'abcdef0123456789', ...metadata } });

  test('Merged: who and when, commit, approved and deferred criteria, override, rating and note, then five folded rows', () => {
    const html = render(
      merged({
        review_approval: JSON.stringify({ criteria: [2, 3], by: 'george', at: '2026-10-03T09:00:00.000Z', deferred: { 3: 'bw-follow' } }),
        verify_override: JSON.stringify({ checks: ['rerun'], reason: 'red on main too', by: 'george', at: '2026-10-03T09:00:00.000Z' }),
        dx_rating: '4',
        dx_note: 'Smooth.',
      }),
    );
    const result = resultOf(html);
    assert.match(result, /<strong>Merged<\/strong>[^<]*by george/);
    for (const want of ['<code>abcdef012</code>', 'Criterion 2, for the user', 'bw-follow', 'Failed rerun: red on main too', '4 of 5', 'Smooth.', 'Built the thing.']) {
      assert.ok(result.includes(want), want);
    }
    const rows = [...result.matchAll(/id="row-([a-z-]+)"/g)].map((m) => m[1]);
    assert.strictEqual(rows.length, 5, rows.join(', '));
    assert.ok(!/<details class="row[^"]*" id="row-[a-z-]+"[^>]* open/.test(result), 'all folded');
    assert.ok(!/<input type="checkbox"/.test(result), 'read-only');
  });

  test('Merged: a rating bd hands back as a number is still shown', () => {
    const i = merged({});
    const result = resultOf(render({ ...i, metadata: { ...i.metadata, dx_rating: 4 as unknown as string } }));
    assert.ok(result.includes('<dt>Rating</dt><dd>4 of 5</dd>'));
  });

  test('Merged: what was not recorded is not mentioned', () => {
    const result = resultOf(render(merged({})));
    for (const label of ['Approved', 'Deferred', 'Override', 'Rating', 'Note']) {
      assert.ok(!result.includes(`<dt>${label}</dt>`), label);
    }
  });

  test('a rejection newer than the latest handoff shows the reason, who and when, and Show Session', () => {
    const rejection = (at: string) => JSON.stringify({ criteria: [], reason: 'Handle the empty list', by: 'george', at });
    const result = resultOf(render(issue({ metadata: { ...HANDOFF, review_rejection: rejection('2026-10-02T13:00:00.000Z') } })));
    assert.ok(result.startsWith('data-result="sent-back"'), result.slice(0, 40));
    assert.match(result, /Sent back to the agent<\/strong> [^<]+, by george/);
    assert.ok(result.includes('<blockquote>Handle the empty list</blockquote>') && result.includes('id="btn-show-session">Show Session<'));
    const older = resultOf(render(issue({ metadata: { ...HANDOFF, review_rejection: rejection('2026-10-02T11:00:00.000Z') } })));
    assert.ok(!older.includes('Sent back'), 'a handoff after the rejection replaces it');
  });

  test('the rows are the Merge screen’s rows: the same input gives the same row HTML on both pages', () => {
    const i = merged({});
    const page = render(i);
    const screen = renderDecisionPanel({ kind: 'failed', issue: i, demoMedia: [] }, undefined);
    for (const id of ['handoff', 'checks', 'files', 'run']) {
      const ids = [...page.matchAll(/id="row-([a-z-]+)"/g)].map((m) => m[1]).filter((r) => r.startsWith(id));
      assert.ok(ids.length > 0, `the page has the ${id} row`);
      assert.ok(rowOf(screen, ids[0]) !== '', `the Merge screen has the ${ids[0]} row`);
      assert.strictEqual(rowOf(page, ids[0]), rowOf(screen, ids[0]), ids[0]);
    }
  });
});

suite('bead page: what is asked, relations and record (bw-sjkr)', () => {
  test('Description and Acceptance criteria are open; Design and Notes are folded rows reading Empty or their first line', () => {
    const html = render(issue({ design: 'First design line\nsecond' }));
    for (const id of ['bf-description', 'bf-acceptanceCriteria']) {
      const before = html.slice(0, html.indexOf(`id="${id}"`));
      assert.ok(before.lastIndexOf('<details') <= before.lastIndexOf('</details>'), `${id} is not folded`);
    }
    assert.match(rowOf(html, 'design'), /<span class="row-sum">First design line<\/span>[\s\S]*<textarea id="bf-design"/);
    assert.match(rowOf(html, 'notes'), /<span class="row-sum">Empty<\/span>[\s\S]*<textarea id="bf-notes"/);
  });

  test('each dependency shows kind, id, title and state; the epic is only the Epic field', () => {
    const html = render(issue({ parent: 'bw-epic', dependencies: [{ dependsOnId: 'bw-epic', type: 'parent-child' }, { dependsOnId: 'bw-2', type: 'blocks' }] }), {
      lookup: (id) => ({ title: `Title of ${id}`, status: 'closed' }),
    });
    assert.match(html, /<option value="blocks" selected>Waits for<\/option>[\s\S]*?data-dep-id value="bw-2"[\s\S]*?Title of bw-2[\s\S]*?Closed/);
    assert.ok(!html.includes('data-dep-id value="bw-epic"'), 'no dependency row for the epic');
  });

  test('saving a bead whose dependencies were not touched changes none, the epic’s link included', () => {
    const fields = fieldsOf(issue({ parent: 'bw-epic', dependencies: [{ dependsOnId: 'bw-epic', type: 'parent-child' }, { dependsOnId: 'bw-2', type: 'blocks' }] }));
    assert.deepStrictEqual(fields.dependencies, [{ dependsOnId: 'bw-2', type: 'blocks' }]);
    assert.deepStrictEqual(planBeadSave(fields, fields, { ...fields, title: 'Renamed' }).writes.map((w) => w.field), ['title']);
  });

  test('each record section is one folded row with a summary; Activity, Cost and Other metadata are absent when there is nothing', () => {
    const none = render(issue());
    for (const id of ['activity', 'cost', 'metadata']) {
      assert.strictEqual(rowOf(none, id), '', id);
    }
    const comments: BeadComment[] = [{ author: 'george', text: formatEvent({ kind: 'phase', phase: 'scope' }, '2026-10-02T10:00:00.000Z'), createdAt: '2026-10-02T10:00:00.000Z' }];
    const full = render(issue({ metadata: { dispatch_retry_count: '1', other_key: 'kept' } }), { comments });
    for (const id of ['comments', 'activity', 'cost', 'gates', 'metadata']) {
      assert.match(rowOf(full, id), /<span class="row-sum">.+<\/span>/, id);
      assert.ok(!new RegExp(`id="row-${id}"[^>]* open`).test(full), `${id} is folded`);
    }
  });
});

suite('bead page: times (bw-sjkr)', () => {
  let zone: string | undefined;
  suiteSetup(() => {
    zone = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
  });
  suiteTeardown(() => {
    if (zone === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = zone;
    }
  });

  test('every time is shown in local short form, never raw UTC', () => {
    const i = issue({
      createdAt: '2026-10-01T23:30:00.000Z',
      updatedAt: '2026-10-02T00:15:00.000Z',
      metadata: {
        ...HANDOFF,
        dispatch_started_at: '2026-10-02T11:00:00.000Z',
        review_rejection: JSON.stringify({ criteria: [], reason: 'again', by: 'george', at: '2026-10-02T13:00:00.000Z' }),
        gate_override: JSON.stringify({ merge: { entries: [{ type: 'user', mode: 'automatic' }], by: 'george', at: '2026-10-02T13:00:00.000Z' } }),
        other_time: '2026-10-02T13:00:00.000Z',
      },
    });
    const html = render(i, { now: Date.parse('2026-10-05T00:00:00.000Z'), comments: [{ text: 'c', createdAt: '2026-10-02T13:00:00.000Z' }] });
    assert.ok(html.includes('Created Oct 1, 4:30 PM'), 'created');
    assert.ok(html.includes('Started Oct 2, 4:00 AM'), 'started');
    assert.ok(html.includes('Updated Oct 1, 5:15 PM'), 'updated');
    assert.deepStrictEqual(html.match(/\d{4}-\d\d-\d\dT\d\d:\d\d/g), null);
  });
});

/** The few elements FORM_SCRIPT touches, filled from the page's own HTML. */
class El {
  value = '';
  textContent = '';
  innerHTML = '';
  className = '';
  disabled = false;
  hidden = false;
  open = false;
  inert = false;
  readonly style: Record<string, string> = {};
  readonly attrs: Record<string, string> = {};
  private readonly listeners: Record<string, ((e: unknown) => void)[]> = {};
  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }
  setAttribute(name: string, value: string): void {
    this.attrs[name] = value;
  }
  removeAttribute(name: string): void {
    delete this.attrs[name];
  }
  addEventListener(type: string, fn: (e: unknown) => void): void {
    (this.listeners[type] ??= []).push(fn);
  }
  dispatch(type: string): void {
    (this.listeners[type] ?? []).forEach((fn) => fn({ target: this, preventDefault: () => {} }));
  }
  querySelectorAll(): El[] {
    return [];
  }
}

const unesc = (s: string): string => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function pageOf(html: string) {
  const ids = new Map<string, El>();
  for (const m of html.matchAll(/<(\w+)\b[^>]*? id="([\w-]+)"[^>]*>/g)) {
    const [tag, name, id] = [m[0], m[1], m[2]];
    const el = new El();
    el.disabled = / disabled[ >]/.test(tag);
    el.hidden = / hidden[ >]/.test(tag);
    const rest = html.slice((m.index ?? 0) + tag.length);
    if (name === 'textarea') {
      el.value = unesc(rest.slice(0, rest.indexOf('</textarea>')));
    } else if (name === 'select') {
      const options = rest.slice(0, rest.indexOf('</select>'));
      el.value = unesc((/<option value="([^"]*)" selected/.exec(options) ?? /<option value="([^"]*)"/.exec(options))?.[1] ?? '');
    } else {
      el.value = unesc(/ value="([^"]*)"/.exec(tag)?.[1] ?? '');
    }
    ids.set(id, el);
  }
  const form = ids.get('bead-form')!;
  form.attrs['data-mode'] = 'edit';
  form.attrs['data-bead-id'] = 'bw-1';
  const body = new El();
  const posted: { type: string; fields?: Record<string, unknown> }[] = [];
  const document = { body, getElementById: (id: string) => ids.get(id) ?? null, createElement: () => new El() };
  new vm.Script(FORM_SCRIPT).runInContext(
    vm.createContext({ document, window: new El(), vscode: { postMessage: (m: { type: string }) => posted.push(m), getState: () => undefined, setState: () => {} } }),
  );
  const type = (id: string, value: string): void => {
    ids.get(id)!.value = value;
    ids.get(id)!.dispatch('input');
    form.dispatch('input');
  };
  return { el: (id: string) => ids.get(id)!, body, posted, type };
}

suite('bead page: the page script (bw-sjkr)', () => {
  test('Save is disabled until something changes; the card then names the fields, and the narrow-width bar shows', () => {
    const page = pageOf(renderBeadPanel({ kind: 'bead', issue: issue() }));
    assert.strictEqual(page.el('bf-save').disabled, true);
    page.type('bf-title', 'Another');
    page.type('bf-assignee', 'Ann');
    assert.strictEqual(page.el('bf-save').disabled, false);
    assert.strictEqual(page.el('bf-save-bar').disabled, false);
    assert.strictEqual(page.el('bf-save-state').textContent, 'Unsaved: Title, Assignee');
    assert.strictEqual(page.el('bf-discard').hidden, false);
    assert.strictEqual(page.body.getAttribute('data-dirty'), '');
    page.type('bf-title', 'Title');
    page.type('bf-assignee', '');
    assert.strictEqual(page.el('bf-save').disabled, true);
    assert.strictEqual(page.body.getAttribute('data-dirty'), null);
  });

  test('the bar is fixed to the bottom and shows only at narrow width with unsaved changes', () => {
    const html = renderBeadPanel({ kind: 'bead', issue: issue() });
    assert.match(html, /\.savebar \{ display: none; position: fixed; left: 0; right: 0; bottom: 0;/);
    assert.match(html, /@media \(max-width: 1239px\) \{ body\[data-dirty\] \.savebar \{ display: flex; \} \}/);
  });

  test('Discard asks for the stored values again', () => {
    const page = pageOf(renderBeadPanel({ kind: 'bead', issue: issue() }));
    page.type('bf-title', 'Another');
    page.el('bf-discard').dispatch('click');
    assert.strictEqual(page.posted.at(-1)?.type, 'reload');
  });

  test('a value typed into a folded row is saved', () => {
    const page = pageOf(renderBeadPanel({ kind: 'bead', issue: issue() }));
    page.type('bf-notes', 'A note');
    page.el('bf-save').dispatch('click');
    const save = page.posted.at(-1)!;
    assert.strictEqual(save.type, 'save');
    assert.strictEqual(save.fields?.notes, 'A note');
  });
});
