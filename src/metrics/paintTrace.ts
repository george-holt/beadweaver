/**
 * Webview view-build and paint spans (bw-tqzp, second half of the runtime trace in trace.ts).
 *
 * A `PaintChannel` wraps one webview. `setHtml(build)` records the HTML generation as a `view` span, and
 * `post(message)` / the page load each open a `paint` async span that stays open until the page reports it
 * has rendered. Correlation is by id: the host stamps `bwPaintId` on the message (or into the page's
 * injected script), the page echoes it in a `bwPaintAck` message after two animation frames, and only the
 * span with that id is closed. The round trip is measured on the host's clock; the webview's clock is never
 * read. A span whose ack never comes is closed with `unfinished: true` (superseded or panel disposed), not dropped.
 *
 * While tracing is off and no latency listener is set (`setPaintListener`, bw-pjwd.1) nothing is stamped, nothing
 * is injected, and the webview sends no acks: the page script only acks messages that carry an id. An ack may
 * carry a `digest` of what the page shows (from its optional `window.bwPaintDigest()`), which the listener gets. No `vscode` import: the host is an interface.
 */

import { beginAsync, isTracing, traceSync } from './trace';

/** The part of a `vscode.WebviewPanel` / `WebviewView` the channel needs. */
export interface PaintHost {
  webview: {
    html: string;
    postMessage(message: unknown): PromiseLike<boolean>;
    onDidReceiveMessage(listener: (message: unknown) => unknown): { dispose(): void };
  };
  onDidDispose(listener: () => unknown): { dispose(): void };
}

export const PAINT_ACK_TYPE = 'bwPaintAck';
export const PAINT_ID_FIELD = 'bwPaintId';

/**
 * The script injected into a page while tracing. `htmlId` acks the page load itself. Exported as source so a
 * test can run it against a fake window. It wraps `acquireVsCodeApi` (callable once per page) so the page's
 * own call and this one share the handle.
 */
export function paintAckScript(htmlId: string): string {
  return `(function(win,htmlId){
var api,orig=win.acquireVsCodeApi;
if(typeof orig==='function'){win.acquireVsCodeApi=function(){return api||(api=orig());};}
function ack(id){win.requestAnimationFrame(function(){win.requestAnimationFrame(function(){
if(!api&&typeof orig==='function'){api=orig();}
if(api){var m={type:'${PAINT_ACK_TYPE}',id:id},d;
try{if(typeof win.bwPaintDigest==='function'){d=win.bwPaintDigest();}}catch(e){}
if(typeof d==='string'){m.digest=d;}
api.postMessage(m);}});});}
win.addEventListener('message',function(e){var id=e&&e.data&&e.data.${PAINT_ID_FIELD};if(typeof id==='string'){ack(id);}});
if(htmlId){win.addEventListener('load',function(){ack(htmlId);});}
})(window,${JSON.stringify(htmlId)});`;
}

/** Puts the ack script first in `<head>` (so it wraps `acquireVsCodeApi` before the page's own script), reusing the page's CSP nonce. */
export function injectPaintScript(html: string, htmlId: string): string {
  const nonce = /nonce[="-]+([A-Za-z0-9+/=_-]+)/.exec(html)?.[1];
  const tag = `<script${nonce ? ` nonce="${nonce}"` : ''}>${paintAckScript(htmlId)}</script>`;
  const head = /<head[^>]*>/i.exec(html);
  if (!head) {
    return tag + html;
  }
  const at = head.index + head[0].length;
  return html.slice(0, at) + tag + html.slice(at);
}

let globalSeq = 0;

/** A page reported it rendered a stamped message or its own load; `digest` is what the view says it shows. */
export interface PaintEvent {
  panel: string;
  id: string;
  kind: 'html' | 'post';
  digest?: string;
}

let paintListener: ((e: PaintEvent) => void) | undefined;

/**
 * Always-on latency mode (bw-pjwd.1): while a listener is set, paint ids are stamped and acked and the listener
 * hears every ack, whether or not the trace file is on. Pass `undefined` to turn it off. With neither tracing nor
 * a listener nothing is stamped, injected or sent.
 */
export function setPaintListener(listener: ((e: PaintEvent) => void) | undefined): void {
  paintListener = listener;
}

const stamping = (): boolean => isTracing() || paintListener !== undefined;

export class PaintChannel {
  private readonly pending = new Map<string, { end?: (extra?: Record<string, unknown>) => void; kind: 'html' | 'post' }>();
  private readonly subscriptions: { dispose(): void }[];

  constructor(
    private readonly panel: string,
    private readonly host: PaintHost,
  ) {
    this.subscriptions = [host.webview.onDidReceiveMessage((m) => this.onMessage(m)), host.onDidDispose(() => this.dispose())];
  }

  /** Builds and sets the page. With tracing on: a `view` span around `build`, and a `paint` span until the page's load ack. */
  setHtml(build: () => string): void {
    const html = traceSync(`build ${this.panel}`, 'view', { panel: this.panel }, build);
    if (!stamping()) {
      this.host.webview.html = html;
      return;
    }
    // A page replaced before it loaded never acks: say so rather than leave the span open.
    this.closeUnfinished('html', 'superseded');
    const id = this.open('html', {});
    this.host.webview.html = id ? injectPaintScript(html, id) : html;
  }

  /** Posts to the page. With tracing on the message carries a paint id and a `paint` span runs until the page acks it. */
  post(message: unknown): PromiseLike<boolean> {
    if (!stamping() || typeof message !== 'object' || message === null || Array.isArray(message)) {
      return this.host.webview.postMessage(message);
    }
    const type = (message as { type?: unknown }).type;
    const id = this.open('post', { messageType: typeof type === 'string' ? type : undefined });
    return this.host.webview.postMessage(id ? { ...message, [PAINT_ID_FIELD]: id } : message);
  }

  /** Handles a page message; true if it was a paint ack (an unknown id is ignored, never closing another span). */
  onMessage(message: unknown): boolean {
    const m = message as { type?: unknown; id?: unknown; digest?: unknown } | null | undefined;
    if (!m || typeof m !== 'object' || m.type !== PAINT_ACK_TYPE) {
      return false;
    }
    const entry = typeof m.id === 'string' ? this.pending.get(m.id) : undefined;
    if (entry && typeof m.id === 'string') {
      this.pending.delete(m.id);
      entry.end?.({ painted: true });
      const digest = typeof m.digest === 'string' ? m.digest : undefined;
      try {
        paintListener?.({ panel: this.panel, id: m.id, kind: entry.kind, digest });
      } catch {
        // A latency listener must not break the panel's message handling.
      }
    }
    return true;
  }

  /** Ends every span still waiting for an ack, marked unfinished. */
  dispose(): void {
    this.closeUnfinished(undefined, 'disposed');
    for (const s of this.subscriptions.splice(0)) {
      s.dispose();
    }
  }

  private open(kind: 'html' | 'post', extra: Record<string, unknown>): string | undefined {
    const id = `${this.panel}#${++globalSeq}`;
    const end = beginAsync(`paint ${this.panel}`, 'paint', { panel: this.panel, kind, paintId: id, ...extra });
    if (!end && paintListener === undefined) {
      return undefined;
    }
    this.pending.set(id, { end, kind });
    return id;
  }

  private closeUnfinished(kind: 'html' | 'post' | undefined, why: string): void {
    for (const [id, entry] of [...this.pending]) {
      if (kind === undefined || entry.kind === kind) {
        this.pending.delete(id);
        entry.end?.({ unfinished: true, why });
      }
    }
  }
}
