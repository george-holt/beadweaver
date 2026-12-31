import * as assert from 'assert';
import * as vm from 'vm';
import { Issue } from '../../../backend/types';
import { FORM_SCRIPT } from '../../../views/beadForm';
import { renderBeadPanel } from '../../../views/beadPanelHtml';

/** bw-vpta: the Epic field and the add-dependency row list the beads matching what is typed, run against a small fake page. */

type Event = { key?: string; preventDefault: () => void; stopPropagation: () => void };

class El {
  value = '';
  textContent = '';
  hidden = false;
  disabled = false;
  className = '';
  id = '';
  readonly children: El[] = [];
  readonly style: Record<string, string> = {};
  readonly attrs: Record<string, string> = {};
  private html = '';
  private readonly listeners: Record<string, ((e: unknown) => void)[]> = {};
  get innerHTML(): string {
    return this.html;
  }
  set innerHTML(v: string) {
    this.html = v;
    this.children.length = 0;
  }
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
  appendChild(child: El): void {
    this.children.push(child);
  }
  querySelectorAll: (sel?: string) => El[] = () => [];
  /** Returns whether a listener called preventDefault. */
  dispatch(type: string, extra: Record<string, unknown> = {}): boolean {
    let prevented = false;
    const e = { target: this, preventDefault: () => void (prevented = true), stopPropagation: () => {}, ...extra } as Event;
    (this.listeners[type] ?? []).forEach((fn) => fn(e));
    return prevented;
  }
}

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}

const BEADS = [
  { id: 'bw-self', title: 'Release notes page', status: 'open', issueType: 'task' },
  { id: 'bw-aaaa', title: 'Release ladder', status: 'closed', issueType: 'task' },
  { id: 'bw-bbbb', title: 'Release <b>checks</b>', status: 'in_progress', issueType: 'task' },
  { id: 'bw-epic', title: 'Release epic', status: 'open', issueType: 'epic' },
  { id: 'bw-cccc', title: 'Something else', status: 'open', issueType: 'task' },
];

function pageOf(html: string) {
  const ids = new Map<string, El>();
  for (const m of html.matchAll(/<(\w+)\b[^>]*? id="([\w-]+)"[^>]*>/g)) {
    const [tag, name, id] = [m[0], m[1], m[2]];
    const el = new El();
    el.hidden = / hidden[ >]/.test(tag);
    for (const a of tag.matchAll(/ (role|aria-[a-z]+)="([^"]*)"/g)) {
      el.attrs[a[1]] = a[2];
    }
    if (name === 'select') {
      const options = html.slice((m.index ?? 0) + tag.length);
      el.value = /<option value="([^"]*)" selected/.exec(options.slice(0, options.indexOf('</select>')))?.[1] ?? '';
    } else {
      el.value = / value="([^"]*)"/.exec(tag)?.[1] ?? '';
    }
    ids.set(id, el);
  }
  const form = ids.get('bead-form')!;
  form.attrs['data-mode'] = 'edit';
  form.attrs['data-bead-id'] = 'bw-self';
  const window = new El();
  const posted: { type: string; fields?: { parent: string; dependencies: unknown[] } }[] = [];
  const document = { body: new El(), getElementById: (id: string) => ids.get(id) ?? null, createElement: () => new El() };
  new vm.Script(FORM_SCRIPT).runInContext(
    vm.createContext({ document, window, vscode: { postMessage: (m: { type: string }) => posted.push(m), getState: () => undefined, setState: () => {} } }),
  );
  const el = (id: string) => ids.get(id)!;
  const type = (id: string, value: string): void => {
    el(id).dispatch('focus');
    el(id).value = value;
    el(id).dispatch('input');
    form.dispatch('input');
  };
  const answer = (beads = BEADS) => window.dispatch('message', { data: { type: 'beads', beads } });
  const key = (id: string, k: string) => el(id).dispatch('keydown', { key: k });
  /** The listed options as "id title state". */
  const options = (id: string) => el(`${id}-list`).children.map((c) => c.innerHTML.replace(/<\/span>/g, ' ').replace(/<[^>]+>/g, '').trim());
  const save = () => {
    el('bf-save').dispatch('click');
    // Through JSON: the message was built in the page's own context, whose arrays are not this one's.
    return JSON.parse(JSON.stringify(posted.at(-1)!.fields)) as { parent: string; dependencies: unknown[] };
  };
  return { el, posted, type, answer, key, options, save };
}

const page = (over: Partial<Issue> = {}) => pageOf(renderBeadPanel({ kind: 'bead', issue: issue('bw-self', over) }));

suite('bead form lookup (bw-vpta)', () => {
  test('the add-dependency row lists beads matching part of a title, with id, title and state, open ones first', () => {
    const p = page();
    p.type('bf-new-dep-id', 'release');
    assert.ok(p.posted.some((m) => m.type === 'lookupBeads'), 'asks the host for the beads');
    p.answer();
    assert.deepStrictEqual(p.options('bf-new-dep-id'), [
      'bw-bbbb Release &lt;b&gt;checks&lt;/b&gt; In progress',
      'bw-epic Release epic Open',
      'bw-aaaa Release ladder Closed',
    ]);
    assert.strictEqual(p.el('bf-new-dep-id-list').hidden, false);
  });

  test('part of an id matches, and a bead the row already lists is not offered', () => {
    const p = page({ dependencies: [{ dependsOnId: 'bw-aaaa', type: 'blocks' }] });
    p.el('bead-form').querySelectorAll = (sel?: string) => (sel === '[data-dep-id]' ? [Object.assign(new El(), { value: 'bw-aaaa' })] : []);
    p.type('bf-new-dep-id', 'BW-AA');
    p.answer();
    assert.deepStrictEqual(p.options('bf-new-dep-id'), []);
    p.type('bf-new-dep-id', 'bw-cc');
    assert.deepStrictEqual(p.options('bf-new-dep-id'), ['bw-cccc Something else Open']);
  });

  test('choosing a bead adds it as a dependency on Save', () => {
    const p = page();
    p.type('bf-new-dep-id', 'ladder');
    p.answer();
    p.el('bf-new-dep-id-list').children[0].dispatch('mousedown');
    assert.strictEqual(p.el('bf-new-dep-id').value, 'bw-aaaa');
    assert.strictEqual(p.el('bf-new-dep-id-list').hidden, true);
    assert.deepStrictEqual(p.save().dependencies, [{ type: 'blocks', dependsOnId: 'bw-aaaa' }]);
  });

  test('the Epic field offers epics only, and choosing one sets the parent on Save', () => {
    const p = page();
    p.type('bf-parent', 'release');
    p.answer();
    assert.deepStrictEqual(p.options('bf-parent'), ['bw-epic Release epic Open']);
    p.el('bf-parent-list').children[0].dispatch('mousedown');
    assert.strictEqual(p.save().parent, 'bw-epic');
    assert.strictEqual(p.el('bf-save-state').textContent, 'Unsaved: Epic');
  });

  test('a long list is cut short and says so; no match says so', () => {
    const p = page();
    p.type('bf-new-dep-id', 'many');
    p.answer(Array.from({ length: 12 }, (_, i) => ({ id: `bw-m${i}`, title: 'Many', status: 'open', issueType: 'task' })));
    assert.strictEqual(p.options('bf-new-dep-id').length, 8);
    assert.strictEqual(p.el('bf-new-dep-id-status').textContent, 'First 8 of 12 matching beads. Type more to narrow the list.');
    p.type('bf-new-dep-id', 'zzz');
    assert.strictEqual(p.el('bf-new-dep-id-list').hidden, true);
    assert.strictEqual(p.el('bf-new-dep-id-status').textContent, 'No matching beads');
  });

  test('arrow keys move through the list, Enter chooses, Escape closes it', () => {
    const p = page();
    const input = 'bf-new-dep-id';
    p.type(input, 'release');
    p.answer();
    const selected = () => p.el(`${input}-list`).children.map((c) => c.getAttribute('aria-selected'));
    assert.deepStrictEqual(selected(), ['false', 'false', 'false']);
    assert.strictEqual(p.key(input, 'Enter'), false, 'Enter with nothing highlighted is left alone');
    assert.strictEqual(p.el(input).value, 'release');
    assert.strictEqual(p.key(input, 'ArrowUp'), true);
    assert.deepStrictEqual(selected(), ['false', 'false', 'true']);
    p.key(input, 'ArrowDown');
    p.key(input, 'ArrowDown');
    assert.deepStrictEqual(selected(), ['false', 'true', 'false']);
    assert.strictEqual(p.el(input).getAttribute('aria-activedescendant'), p.el(`${input}-list`).children[1].getAttribute('id'));
    assert.strictEqual(p.key(input, 'Escape'), true);
    assert.strictEqual(p.el(`${input}-list`).hidden, true);
    assert.strictEqual(p.el(input).value, 'release', 'what was typed is kept');
    assert.strictEqual(p.el(input).getAttribute('aria-expanded'), 'false');
    assert.strictEqual(p.el(input).getAttribute('aria-activedescendant'), null);
    p.key(input, 'ArrowDown');
    assert.strictEqual(p.el(`${input}-list`).hidden, false, 'an arrow opens it again');
    p.key(input, 'Enter');
    assert.strictEqual(p.el(input).value, 'bw-bbbb');
  });

  test('leaving the field closes the list, and a late answer does not reopen it', () => {
    const p = page();
    p.type('bf-parent', 'release');
    p.el('bf-parent').dispatch('blur');
    p.answer();
    assert.deepStrictEqual(p.options('bf-parent'), []);
  });

  test('both fields are comboboxes over a listbox of options, with the count announced', () => {
    const p = page();
    for (const id of ['bf-parent', 'bf-new-dep-id']) {
      const input = p.el(id);
      assert.strictEqual(input.getAttribute('role'), 'combobox');
      assert.strictEqual(input.getAttribute('aria-autocomplete'), 'list');
      assert.strictEqual(input.getAttribute('aria-controls'), `${id}-list`);
      assert.strictEqual(input.getAttribute('aria-expanded'), 'false');
      assert.strictEqual(p.el(`${id}-list`).getAttribute('role'), 'listbox');
      assert.strictEqual(p.el(`${id}-status`).getAttribute('role'), 'status');
      p.type(id, 'release');
      p.answer();
      assert.strictEqual(input.getAttribute('aria-expanded'), 'true');
      assert.ok(p.el(`${id}-list`).children.every((c) => c.getAttribute('role') === 'option' && c.getAttribute('id')));
    }
    assert.strictEqual(p.el('bf-parent-status').textContent, '1 matching bead');
  });
});
