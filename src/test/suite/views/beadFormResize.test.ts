import * as assert from 'assert';
import * as vm from 'vm';
import { FORM_SCRIPT } from '../../../views/beadForm';

/**
 * bw-zuwr: a real re-render replaces `webview.html`, which reloads the page and would reset every
 * textarea to its CSS default height. The form script keeps the heights the user dragged in the
 * webview's own state (`vscode.setState`) and puts them back when the page loads again. This runs the
 * real `FORM_SCRIPT` against a minimal fake page, a fake `ResizeObserver` and a fake state store that
 * outlives each page, as a webview's does.
 */

const TEXTAREAS = ['bf-description', 'bf-acceptanceCriteria', 'bf-design', 'bf-notes'];

class El {
  readonly style: Record<string, string> = {};
  readonly attrs: Record<string, string> = {};
  inert = false;
  getAttribute(name: string): string | null {
    return name in this.attrs ? this.attrs[name] : null;
  }
  addEventListener(): void {}
  querySelectorAll(): El[] {
    return [];
  }
}

/** The webview's state store: one per panel, surviving every page the panel loads. */
function stateStore() {
  let state: unknown;
  return { getState: () => state, setState: (s: unknown) => void (state = s), peek: () => state };
}

/** Loads one page running FORM_SCRIPT for bead `beadId`; `resize` stands in for the user dragging a textarea's handle. */
function loadPage(beadId: string | undefined, store: ReturnType<typeof stateStore>) {
  const ids = new Map<string, El>();
  for (const id of ['bead-form', 'bead-form-banner', 'bf-add-dep', 'bf-save', 'bf-reload', 'bf-delete', ...TEXTAREAS]) {
    ids.set(id, new El());
  }
  const form = ids.get('bead-form')!;
  form.attrs['data-mode'] = beadId ? 'edit' : 'create';
  if (beadId) {
    form.attrs['data-bead-id'] = beadId;
  }
  const observers: { cb: () => void; targets: El[] }[] = [];
  class ResizeObserver {
    private readonly entry: { cb: () => void; targets: El[] };
    constructor(cb: () => void) {
      this.entry = { cb, targets: [] };
      observers.push(this.entry);
    }
    observe(el: El): void {
      this.entry.targets.push(el);
    }
  }
  const document = { getElementById: (id: string) => ids.get(id) ?? null, createElement: () => new El() };
  const vscode = { postMessage: () => {}, getState: store.getState, setState: store.setState };
  new vm.Script(FORM_SCRIPT).runInContext(vm.createContext({ document, window: new El(), vscode, ResizeObserver }));
  return {
    el: (id: string) => ids.get(id)!,
    /** The browser's resize handle writes an inline height, then the observer fires. */
    resize(id: string, height: string): void {
      const el = ids.get(id)!;
      el.style.height = height;
      observers.filter((o) => o.targets.includes(el)).forEach((o) => o.cb());
    },
  };
}

suite('Bead form: resized textareas survive a page reload (bw-zuwr AC3)', () => {
  test('a dragged height is saved via setState and restored when the page reloads with the same bead', () => {
    const store = stateStore();
    const first = loadPage('bw-a', store);
    first.resize('bf-description', '320px');
    first.resize('bf-notes', '150px');
    const second = loadPage('bw-a', store);
    assert.strictEqual(second.el('bf-description').style.height, '320px');
    assert.strictEqual(second.el('bf-notes').style.height, '150px');
    assert.strictEqual(second.el('bf-design').style.height, undefined, 'an untouched textarea keeps its CSS default');
  });

  test('other state the page keeps (the zoom level) is preserved alongside the heights', () => {
    const store = stateStore();
    store.setState({ zoom: 1.2 });
    loadPage('bw-a', store).resize('bf-design', '200px');
    assert.strictEqual((store.peek() as { zoom?: unknown }).zoom, 1.2);
  });

  test('heights saved for one bead are not applied to a page for another', () => {
    const store = stateStore();
    loadPage(undefined, store).resize('bf-description', '400px');
    const edit = loadPage('bw-new', store);
    assert.strictEqual(edit.el('bf-description').style.height, undefined);
  });
});
