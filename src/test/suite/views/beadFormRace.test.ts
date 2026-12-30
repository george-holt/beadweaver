import * as assert from 'assert';
import * as vm from 'vm';
import * as vscode from 'vscode';
import { Issue, IssueBackend } from '../../../backend/types';
import { FORM_SCRIPT } from '../../../views/beadForm';
import { BeadPanel, BeadPanelActionsDeps } from '../../../views/beadPanel';
import { IssueActionsBackend } from '../../../views/issueActions';

/**
 * bw-eepf: a background re-render must not clobber an edit the user has started in the bead form,
 * even when it lands before the host has heard the webview's `editing` message. A webview cannot be
 * driven from the extension host, so this runs the real `FORM_SCRIPT` against a small fake page, wired
 * to a real `BeadPanel` through a bridge that delays every message each way (the IPC latency the bug
 * lives in). The page is rebuilt from the panel's HTML whenever the host assigns `webview.html`, which
 * is what wipes an in-progress edit in a real webview.
 */

const LATENCY_MS = 30;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Listener = (e: Record<string, unknown>) => void;

class El {
  value = '';
  inert = false;
  innerHTML = '';
  className = '';
  readonly style: Record<string, string> = {};
  readonly attrs: Record<string, string> = {};
  readonly children: El[] = [];
  parent: El | undefined;
  private readonly listeners: Record<string, Listener[]> = {};
  private readonly parts = new Map<string, El>();
  getAttribute(name: string): string | null {
    return name in this.attrs ? this.attrs[name] : null;
  }
  setAttribute(name: string, value: string): void {
    this.attrs[name] = value;
  }
  addEventListener(type: string, fn: Listener): void {
    (this.listeners[type] ??= []).push(fn);
  }
  dispatch(type: string, e: Record<string, unknown> = {}): void {
    (this.listeners[type] ?? []).forEach((fn) => fn({ target: this, ...e }));
  }
  /** Only the `[data-…]` selectors FORM_SCRIPT asks a row for; each is one lazily made child. */
  querySelector(sel: string): El {
    let el = this.parts.get(sel);
    if (!el) {
      el = new El();
      el.attrs[sel.slice(1, -1)] = '';
      el.parent = this;
      this.parts.set(sel, el);
    }
    return el;
  }
  appendChild(child: El): void {
    this.children.push(child);
    child.parent = this;
  }
  remove(): void {
    const siblings = this.parent?.children;
    siblings?.splice(siblings.indexOf(this), 1);
  }
  closest(sel: string): El | undefined {
    const attr = sel.slice(1, -1);
    for (let el: El | undefined = this; el; el = el.parent) {
      if (attr in el.attrs) {
        return el;
      }
    }
    return undefined;
  }
}

const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** A fake bead-form page built from the panel's HTML, running the real FORM_SCRIPT. */
class Page {
  readonly window = new El();
  private readonly ids = new Map<string, El>();
  constructor(html: string, postMessage: (m: unknown) => void) {
    const ids = ['bead-form', 'bead-form-banner', 'bf-title', 'bf-type', 'bf-priority', 'bf-status', 'bf-assignee', 'bf-description', 'bf-acceptanceCriteria', 'bf-design', 'bf-notes', 'bf-labels', 'bf-parent', 'bf-dependencies', 'bf-add-dep', 'bf-save', 'bf-reload', 'bf-delete'];
    ids.forEach((id) => this.ids.set(id, new El()));
    const form = this.el('bead-form');
    form.attrs['data-mode'] = /data-mode="(\w+)"/.exec(html)![1];
    const beadId = /data-bead-id="([^"]*)"/.exec(html);
    if (beadId) {
      form.attrs['data-bead-id'] = unesc(beadId[1]);
    }
    this.el('bf-title').value = unesc(/<textarea id="bf-title"[^>]*>([^<]*)<\/textarea>/.exec(html)![1]);
    for (const m of html.matchAll(/data-dep-id value="([^"]*)"/g)) {
      const row = new El();
      row.attrs['data-dep-row'] = '';
      row.querySelector('[data-dep-type]').value = 'blocks';
      row.querySelector('[data-dep-id]').value = unesc(m[1]);
      row.querySelector('[data-remove-dep]');
      this.el('bf-dependencies').appendChild(row);
    }
    form.querySelectorAll = (sel: string) => {
      const rows = this.el('bf-dependencies').children;
      return sel === '[data-dep-row]' ? rows : rows.map((r) => r.querySelector(sel));
    };
    const document = {
      getElementById: (id: string) => this.ids.get(id) ?? null,
      createElement: () => new El(),
    };
    new vm.Script(FORM_SCRIPT).runInContext(vm.createContext({ document, window: this.window, vscode: { postMessage, getState: () => undefined, setState: () => {} } }));
  }
  el(id: string): El & { querySelectorAll?: (sel: string) => El[] } {
    return this.ids.get(id)!;
  }
  /** The user types into a field: refused while the form is inert, as a browser would. */
  type(id: string, value: string): void {
    if (this.el('bead-form').inert) {
      throw new Error('typed into an inert form');
    }
    this.el(id).value = value;
    this.el('bead-form').dispatch('input');
  }
  click(el: El): void {
    el.dispatch('click');
  }
  depIds(): string[] {
    return this.el('bf-dependencies').children.map((r) => r.querySelector('[data-dep-id]').value);
  }
}

/** Wires `panel` to a fake page: every message either way, and every html assignment, arrives after LATENCY_MS. */
function bridge(panel: BeadPanel): { page: () => Page } {
  const toHost = (m: unknown) => void setTimeout(() => void panel.handleMessage(m), LATENCY_MS);
  let page = new Page(panel.panel.webview.html, toHost);
  let html = panel.panel.webview.html;
  const webview = panel.panel.webview as unknown as { postMessage: (m: unknown) => Promise<boolean> };
  webview.postMessage = async (m: unknown) => {
    setTimeout(() => page.window.dispatch('message', { data: m }), LATENCY_MS);
    return true;
  };
  Object.defineProperty(panel.panel.webview, 'html', {
    configurable: true,
    get: () => html,
    set: (v: string) => {
      html = v;
      setTimeout(() => (page = new Page(v, toHost)), LATENCY_MS);
    },
  });
  return { page: () => page };
}

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}
const backendOf = (show: (id: string) => Promise<Issue>): IssueBackend => ({
  list: async () => [], show, ready: async () => [], create: async () => { throw new Error('unused'); },
  addLabel: async () => {}, removeLabel: async () => {}, relabel: async () => {}, setMetadata: async () => {}, update: async () => {}, unsetMetadata: async () => {}, setStatus: async () => {}, defer: async () => {}, undefer: async () => {}, reopen: async () => {}, setPriority: async () => {}, setIssueType: async () => {}, setAssignee: async () => {}, setParent: async () => {}, addDependency: async () => {}, removeDependency: async () => {}, appendNotes: async () => {}, updateText: async () => {}, close: async () => {}, addComment: async () => {}, comments: async () => [], storeCommentsByBead: async () => new Map(), dependents: async () => [], delete: async () => {},
});
const noopActionsDeps: BeadPanelActionsDeps = { backend: {} as IssueActionsBackend, refresh: () => {} };

suite('BeadPanel: a background re-render never clobbers an in-progress edit (bw-eepf)', () => {
  const panels: BeadPanel[] = [];
  setup(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));
  teardown(() => panels.splice(0).forEach((p) => p.panel.dispose()));

  /** A bead whose stored state `store` holds; `write` is a concurrent `bd update` landing: the store changes, then the change event fires. */
  async function open(id: string, initial: Issue) {
    let stored = initial;
    const ev = new vscode.EventEmitter<void>();
    const p = BeadPanel.show(id, () => backendOf(async () => stored), ev.event, noopActionsDeps);
    panels.push(p);
    await sleep(80);
    const b = bridge(p);
    const write = (over: Partial<Issue>) => {
      stored = { ...stored, ...over };
      ev.fire();
    };
    return { p, page: b.page, write };
  }

  test('with no edit in progress, a background re-render still lands', async () => {
    const { page, write } = await open('bw-r0', issue('bw-r0', { title: 'Stored v1' }));
    assert.strictEqual(page().el('bf-title').value, 'Stored v1');
    write({ title: 'Stored v2' });
    // Wait for the re-render rather than a fixed delay: the first test of the file runs cold in the full suite and
    // the render can take longer than LATENCY_MS * 6 (it failed on a loaded machine, passed alone).
    for (let waited = 0; waited < 3000 && page().el('bf-title').value !== 'Stored v2'; waited += LATENCY_MS) {
      await sleep(LATENCY_MS);
    }
    assert.strictEqual(page().el('bf-title').value, 'Stored v2');
    assert.strictEqual(page().el('bead-form').inert, false, 'the new page is live');
  });

  test('AC1: a field edit survives a concurrent write that re-renders before the host hears editing:true', async () => {
    const { page, write } = await open('bw-r1', issue('bw-r1', { title: 'Stored v1' }));
    const before = page();
    before.type('bf-title', 'My local edit');
    write({ title: 'Stored v2' }); // lands before the 'editing' message reaches the host
    await sleep(LATENCY_MS * 6);
    assert.ok(page() === before, 'the page was not replaced');
    assert.strictEqual(page().el('bf-title').value, 'My local edit');
    assert.strictEqual(page().el('bead-form').inert, false, 'the form is still editable');
    assert.match(page().el('bead-form-banner').innerHTML, /changed elsewhere/);
  });

  test('AC2: adding a dependency row marks the form as editing, with no field input', async () => {
    const { page, write } = await open('bw-r2', issue('bw-r2'));
    const before = page();
    before.click(before.el('bf-add-dep'));
    assert.strictEqual(before.depIds().length, 1);
    write({ title: 'Changed elsewhere' });
    await sleep(LATENCY_MS * 6);
    assert.ok(page() === before, 'the page was not replaced');
    assert.strictEqual(page().depIds().length, 1, 'the added row is still there');
    // And once the host has heard about it, a later write is held back too.
    write({ title: 'Changed again' });
    await sleep(LATENCY_MS * 6);
    assert.ok(page() === before, 'the page was not replaced');
  });

  test('AC2: removing a dependency row marks the form as editing, with no field input', async () => {
    const { page, write } = await open('bw-r3', issue('bw-r3', { dependencies: [{ dependsOnId: 'bw-dep', type: 'blocks' }] as Issue['dependencies'] }));
    const before = page();
    assert.deepStrictEqual(before.depIds(), ['bw-dep']);
    before.click(before.el('bf-dependencies').children[0].querySelector('[data-remove-dep]'));
    assert.deepStrictEqual(before.depIds(), []);
    write({ title: 'Changed elsewhere' });
    await sleep(LATENCY_MS * 6);
    assert.ok(page() === before, 'the page was not replaced');
    assert.deepStrictEqual(page().depIds(), [], 'the removal is still there');
  });
});
