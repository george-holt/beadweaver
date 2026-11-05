/** The form-latency helpers of bw-pjwd.4 (formLatency.test.ts), shared with the latency bench (bw-pjwd.7). */
import * as assert from 'assert';
import * as vscode from 'vscode';
import { ActionLatency, LatencySample } from '../../../metrics/actionLatency';
import { FormLatency } from '../../../metrics/formLatency';
import { setPaintListener, setResponsiveListener } from '../../../metrics/paintTrace';

/** The page of a panel: runs the injected paint script from the panel's html against a fake window. */
export function pageOf(owner: { panel: vscode.WebviewPanel }) {
  const channel = (owner as unknown as { paint: { onMessage(m: unknown): boolean } }).paint;
  const html = owner.panel.webview.html;
  const src = /<script[^>]*>(\(function\(win,htmlId\)[\s\S]*?)<\/script>/.exec(html)?.[1];
  assert.ok(src, 'the page carries the paint script (latency mode is on)');
  let now = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const touched: string[] = [];
  const win: Record<string, unknown> = {
    acquireVsCodeApi: () => ({ postMessage: (m: unknown) => channel.onMessage(m) }),
    requestAnimationFrame: (f: () => void) => f(),
    performance: { now: () => now },
    setTimeout: (fn: () => void, ms: number) => timers.push({ at: now + ms, fn }),
    clearTimeout: (h: number) => {
      if (timers[h - 1]) {
        timers[h - 1].fn = () => undefined;
      }
    },
    PerformanceObserver: function () {
      return { observe: () => undefined };
    },
    document: new Proxy({}, { get: (_t, k) => (touched.push(String(k)), undefined) }),
    addEventListener: (t: string, l: (e: unknown) => void) => void (listeners[t] ??= []).push(l),
  };
  new Function('window', src!)(win);
  return {
    win,
    touched,
    /** The page finished loading: it acks its html, with its digest. */
    load: () => (listeners.load ?? []).forEach((l) => l({})),
    /** Time passes in the page; its quiet timer fires. */
    advance: (ms: number) => {
      now += ms;
      for (const t of timers.splice(0).sort((a, b) => a.at - b.at)) {
        if (t.at <= now) {
          t.fn();
        } else {
          timers.push(t);
        }
      }
    },
  };
}

/** A recorder into `samples`, on the paint and responsive listeners as `activate` wires them (extension.ts). */
export function wire(samples: LatencySample[]): { recorder: ActionLatency; forms: FormLatency } {
  const recorder = new ActionLatency({ sink: { append: (s) => void samples.push(s), flush: async () => undefined } });
  const forms = new FormLatency(recorder);
  setPaintListener((e) => forms.onPaint(e.panel, e.digest));
  setResponsiveListener((e) => forms.onResponsive(e.panel));
  return { recorder, forms };
}
export const unwire = (): void => {
  setPaintListener(undefined);
  setResponsiveListener(undefined);
};
