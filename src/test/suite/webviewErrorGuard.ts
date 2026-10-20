import { formatWebviewError, type webviewErrors } from '../../views/webviewErrors';

export type WebviewErrorSource = Pick<typeof webviewErrors, 'list' | 'clear'>;

/**
 * bw-eekz: the root afterEach hook's check. Throws, failing the run, if any source recorded a webviewError during
 * the test that just ran -- a test that provokes one on purpose clears it itself. Clears every source either way,
 * so one failure names its own test, not every test after it.
 */
export function assertNoWebviewErrors(sources: ReadonlyArray<WebviewErrorSource | undefined>): void {
  const found = sources.flatMap((s) => (s ? [...s.list()] : []));
  for (const s of sources) {
    s?.clear();
  }
  if (found.length > 0) {
    const lines = found.map((f) => formatWebviewError(f.panel, f.error)).join('\n---\n');
    throw new Error(`${found.length} Dispatch webviewError${found.length === 1 ? '' : 's'} recorded during this test:\n${lines}`);
  }
}
