/**
 * Webview errors made visible (bw-eekz). A Dispatch page that throws used to fail silently: the error reached only
 * a devtools console nobody had open, and one observed failure left the whole page stacked 5-6 times in #root.
 *
 * Page side: `errorReport`, `installErrorReporting` and `checkCopies` build and post `webviewError` messages.
 * Host side: `parseWebviewError` checks one (the page is never trusted), `formatWebviewError` is its output-channel
 * line, and `webviewErrors` counts every one recorded in this extension host, so the test suite can fail on any.
 * vscode-free, like zoom.ts, so both the page bundle and the host import it.
 */

/** Where on the page it happened: the tab (`now`/`dispatch`/`map`) and the centre view. */
export interface ErrorWhere {
  view?: string;
  centre?: string;
}

/** What caught it: the page's error boundary, the window's `error` event, or `unhandledrejection`; the duplication check. */
export type ErrorSource = 'render' | 'error' | 'rejection' | 'duplicate';
const SOURCES: ReadonlySet<string> = new Set<ErrorSource>(['render', 'error', 'rejection', 'duplicate']);

export interface WebviewErrorMessage extends ErrorWhere {
  type: 'webviewError';
  message: string;
  stack?: string;
  source?: ErrorSource;
}

const MAX_MESSAGE = 2000;
const MAX_STACK = 20000;

export function errorReport(err: unknown, where: ErrorWhere, source?: ErrorSource, prefix = ''): WebviewErrorMessage {
  const message = err instanceof Error ? err.message : String(err);
  const stack = err instanceof Error ? err.stack : undefined;
  return {
    type: 'webviewError',
    message: prefix + message,
    ...(stack !== undefined ? { stack } : {}),
    ...(where.view !== undefined ? { view: where.view } : {}),
    ...(where.centre !== undefined ? { centre: where.centre } : {}),
    ...(source !== undefined ? { source } : {}),
  };
}

/**
 * Chromium raises this as a window `error` (with no error object) when a ResizeObserver callback changes layout it
 * observes; the notifications are delivered next frame, nothing is lost. The graph's own observers trip it when a
 * centre view switches, so it is not reported.
 */
const BENIGN = /^ResizeObserver loop (completed with undelivered notifications|limit exceeded)/;

/** Post a `webviewError` for every uncaught error and unhandled promise rejection on `win`. */
export function installErrorReporting(post: (m: WebviewErrorMessage) => void, win: Pick<EventTarget, 'addEventListener'>, where: () => ErrorWhere): void {
  win.addEventListener('error', (e) => {
    const { error, message } = e as Event & { error?: unknown; message?: string };
    if (!(error instanceof Error) && BENIGN.test(message ?? '')) {
      return;
    }
    // No error object: a cross-origin script's "Script error.", or an error event a resource raised.
    post(errorReport(error instanceof Error ? error : (message ?? 'unknown error'), where(), 'error'));
  });
  win.addEventListener('unhandledrejection', (e) => {
    post(errorReport((e as Event & { reason?: unknown }).reason, where(), 'rejection', 'Unhandled rejection: '));
  });
}

/**
 * The duplication check: `root` must hold at most one `.dispatch`. Reports once per new count above one (a page
 * re-rendering while duplicated would otherwise post on every render) and returns the count to pass back next time.
 */
export function checkCopies(root: { querySelectorAll(selector: string): { length: number } }, last: number, post: (m: WebviewErrorMessage) => void, where: ErrorWhere): number {
  const copies = root.querySelectorAll('.dispatch').length;
  if (copies > 1 && copies !== last) {
    post(errorReport(`page duplicated (${copies} copies)`, where, 'duplicate'));
  }
  return copies;
}

/** A `webviewError` from a page, or undefined if `m` is not one. Text is capped: the page is not trusted. */
export function parseWebviewError(m: unknown): WebviewErrorMessage | undefined {
  const r = m as { type?: unknown; message?: unknown; stack?: unknown; view?: unknown; centre?: unknown; source?: unknown } | null | undefined;
  if (!r || typeof r !== 'object' || r.type !== 'webviewError' || typeof r.message !== 'string') {
    return undefined;
  }
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);
  const stack = text(r.stack, MAX_STACK);
  const view = text(r.view, 40);
  const centre = text(r.centre, 40);
  return {
    type: 'webviewError',
    message: r.message.slice(0, MAX_MESSAGE),
    ...(stack !== undefined ? { stack } : {}),
    ...(view !== undefined ? { view } : {}),
    ...(centre !== undefined ? { centre } : {}),
    ...(typeof r.source === 'string' && SOURCES.has(r.source) ? { source: r.source as ErrorSource } : {}),
  };
}

/** The output-channel line for one error from `panel`. */
export function formatWebviewError(panel: string, e: WebviewErrorMessage): string {
  const where = [
    panel,
    ...(e.view !== undefined ? [`view ${e.view}`] : []),
    ...(e.centre !== undefined ? [`centre ${e.centre}`] : []),
    ...(e.source !== undefined ? [`from ${e.source}`] : []),
  ].join(', ');
  return `webviewError (${where}): ${e.message}${e.stack ? `\n${e.stack}` : ''}`;
}

const recorded: Array<{ panel: string; error: WebviewErrorMessage }> = [];

/** Every webviewError this extension host recorded; the test suite's root hook fails a test that leaves any. */
export const webviewErrors = {
  record(panel: string, error: WebviewErrorMessage): void {
    recorded.push({ panel, error });
  },
  count(): number {
    return recorded.length;
  },
  list(): ReadonlyArray<{ panel: string; error: WebviewErrorMessage }> {
    return recorded;
  },
  clear(): void {
    recorded.splice(0);
  },
};
