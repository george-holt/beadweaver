import * as vm from 'vm';

/** The page-state IIFE (pageState.ts) as embedded in a rendered full-page view, or undefined when the page has none. */
export function pageStateScriptOf(html: string): string | undefined {
  const from = html.lastIndexOf('(() => {\n  const INPUTS');
  const to = html.lastIndexOf('</script>');
  return from >= 0 && to > from ? html.slice(from, to) : undefined;
}

export interface FakePageResult {
  scrolledTo: number | undefined;
  opened: boolean[];
  focused: string | undefined;
  selection: [number, number] | undefined;
  saved: unknown;
}

/** Runs the page-state script against a stub document with `details` sections (open flags in) and an optional focusable `#search`, holding `held` as the webview's saved state. */
export function runPageState(script: string, held: unknown, details: boolean[], withSearch = false): FakePageResult {
  const out: FakePageResult = { scrolledTo: undefined, opened: [], focused: undefined, selection: undefined, saved: undefined };
  const els = details.map((open) => ({ open, setAttribute() {} }));
  const search = {
    id: 'search',
    selectionStart: 0,
    selectionEnd: 0,
    focus() {
      out.focused = 'search';
    },
    setSelectionRange(a: number, b: number) {
      out.selection = [a, b];
    },
  };
  const document = {
    querySelectorAll: (sel: string) => (sel === 'details' ? els : []),
    getElementById: (id: string) => (withSearch && id === 'search' ? search : null),
    addEventListener() {},
    activeElement: null,
    body: {},
  };
  const window = {
    scrollY: 0,
    scrollTo: (_x: number, y: number) => {
      out.scrolledTo = y;
    },
    addEventListener() {},
  };
  let state = held;
  const vscode = {
    getState: () => state,
    setState: (s: unknown) => {
      state = s;
      out.saved = s;
    },
    postMessage() {},
  };
  vm.runInNewContext(script, { document, window, vscode, setTimeout, clearTimeout });
  out.opened = els.map((e) => e.open);
  return out;
}
