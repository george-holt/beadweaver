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

/** Message the page sends once it is responsive (bw-pjwd.2): its main thread quiet and its data requests settled. */
export const RESPONSIVE_TYPE = 'bwResponsive';
/** No long task for this long after the last paint or long task, with no request pending, means responsive. */
export const RESPONSIVE_QUIET_MS = 300;
/** A task longer than this is a long task. */
export const LONG_TASK_MS = 50;

/**
 * The script injected into a page while tracing. It is observational only (bw-pjwd.2): it never reads layout and
 * never writes to the DOM; pages tell it about outstanding host requests with `window.bwPending(+1 | -1)`. `htmlId` acks the page load itself. Exported as source so a
 * test can run it against a fake window. It wraps `acquireVsCodeApi` (callable once per page) so the page's
 * own call and this one share the handle.
 */
export function paintAckScript(htmlId: string, digest?: string): string {
  // A page that knows what it shows (a form, bw-pjwd.4) states it as a constant; `<` is escaped so the text can never close the script tag.
  const stated = digest === undefined ? '' : `win.bwPaintDigest=function(){return ${JSON.stringify(digest).replace(/</g, '\\u003c')};};\n`;
  return `(function(win,htmlId){
${stated}var api,orig=win.acquireVsCodeApi,pending=0,lastEnd=0,watchId,timer=0;
if(typeof orig==='function'){win.acquireVsCodeApi=function(){return api||(api=orig());};}
function now(){return win.performance&&typeof win.performance.now==='function'?win.performance.now():Date.now();}
function settle(){
if(timer){win.clearTimeout(timer);timer=0;}
if(watchId===undefined||pending>0){return;}
var wait=lastEnd+${RESPONSIVE_QUIET_MS}-now();
if(wait>0){if(typeof win.setTimeout==='function'){timer=win.setTimeout(settle,wait);}return;}
var id=watchId;watchId=undefined;
if(!api&&typeof orig==='function'){api=orig();}
if(api){api.postMessage({type:'${RESPONSIVE_TYPE}',id:id});}}
win.bwPending=function(delta){pending=Math.max(0,pending+(delta|0));settle();};
try{if(typeof win.PerformanceObserver==='function'){
new win.PerformanceObserver(function(list){var es=list.getEntries();
for(var i=0;i<es.length;i++){if(es[i].duration>${LONG_TASK_MS}){var end=es[i].startTime+es[i].duration;if(end>lastEnd){lastEnd=end;}}}
settle();}).observe({entryTypes:['longtask']});}}catch(e){}
function ack(id){win.requestAnimationFrame(function(){win.requestAnimationFrame(function(){
if(!api&&typeof orig==='function'){api=orig();}
if(api){var m={type:'${PAINT_ACK_TYPE}',id:id},d;
try{if(typeof win.bwPaintDigest==='function'){d=win.bwPaintDigest();}}catch(e){}
if(typeof d==='string'){m.digest=d;}
api.postMessage(m);
var t=now();if(t>lastEnd){lastEnd=t;}watchId=id;settle();}});});}
win.addEventListener('message',function(e){var id=e&&e.data&&e.data.${PAINT_ID_FIELD};if(typeof id==='string'){ack(id);}});
if(htmlId){win.addEventListener('load',function(){ack(htmlId);});}
})(window,${JSON.stringify(htmlId)});`;
}

/** Puts the ack script first in `<head>` (so it wraps `acquireVsCodeApi` before the page's own script), reusing the page's CSP nonce. */
export function injectPaintScript(html: string, htmlId: string, digest?: string): string {
  const nonce = /nonce[="-]+([A-Za-z0-9+/=_-]+)/.exec(html)?.[1];
  const tag = `<script${nonce ? ` nonce="${nonce}"` : ''}>${paintAckScript(htmlId, digest)}</script>`;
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

/** A page reported it is responsive after the paint `id` (bw-pjwd.2). */
export interface ResponsiveEvent {
  panel: string;
  id: string;
}

let responsiveListener: ((e: ResponsiveEvent) => void) | undefined;

/** Hears each page's responsive report; set alongside `setPaintListener`. Pass `undefined` to turn it off. */
export function setResponsiveListener(listener: ((e: ResponsiveEvent) => void) | undefined): void {
  responsiveListener = listener;
}

const stamping =(): boolean => isTracing() || paintListener !== undefined;

export class PaintChannel {
  private readonly pending = new Map<string, { end?: (extra?: Record<string, unknown>) => void; kind: 'html' | 'post'; digest?: string }>();
  private readonly subscriptions: { dispose(): void }[];
  private afterSettled: Array<() => void> = [];

  constructor(
    private readonly panel: string,
    private readonly host: PaintHost,
  ) {
    this.subscriptions = [host.webview.onDidReceiveMessage((m) => this.onMessage(m)), host.onDidDispose(() => this.dispose())];
  }

  /** Builds and sets the page. With tracing on: a `view` span around `build`, and a `paint` span until the page's load ack. */
  setHtml(build: () => string, digest?: unknown): void {
    const html = traceSync(`build ${this.panel}`, 'view', { panel: this.panel }, build);
    if (!stamping()) {
      this.host.webview.html = html;
      return;
    }
    // A page replaced before it loaded never acks: say so rather than leave the span open.
    this.closeUnfinished('html', 'superseded');
    const id = this.open('html', {});
    this.host.webview.html = id ? injectPaintScript(html, id, digest === undefined ? undefined : JSON.stringify(digest)) : html;
  }

  /**
   * Posts to the page. With tracing on the message carries a paint id and a `paint` span runs until the page acks it.
   * `digest` is what the host knows the message shows (bw-pjwd.5); the ack hands it to the listener when the page states none of its own.
   */
  post(message: unknown, digest?: unknown): PromiseLike<boolean> {
    if (!stamping() || typeof message !== 'object' || message === null || Array.isArray(message)) {
      return this.host.webview.postMessage(message);
    }
    const type = (message as { type?: unknown }).type;
    const id = this.open('post', { messageType: typeof type === 'string' ? type : undefined }, digest === undefined ? undefined : JSON.stringify(digest));
    return this.host.webview.postMessage(id ? { ...message, [PAINT_ID_FIELD]: id } : message);
  }

  /** Runs `fn` once nothing sent to the page is waiting for its paint ack: at once when that is already so. */
  whenSettled(fn: () => void): void {
    if (this.settled) {
      fn();
    } else {
      this.afterSettled.push(fn);
    }
  }

  /** True when nothing sent to the page (a post, or its html) is still waiting for its paint ack: what the page shows is what it was last sent. */
  get settled(): boolean {
    return this.pending.size === 0;
  }

  /** Handles a page message; true if it was a paint ack (an unknown id is ignored, never closing another span). */
  onMessage(message: unknown): boolean {
    const m = message as { type?: unknown; id?: unknown; digest?: unknown } | null | undefined;
    if (m && typeof m === 'object' && m.type === RESPONSIVE_TYPE) {
      try {
        responsiveListener?.({ panel: this.panel, id: typeof m.id === 'string' ? m.id : '' });
      } catch {
        // A latency listener must not break the panel's message handling.
      }
      return true;
    }
    if (!m || typeof m !== 'object' || m.type !== PAINT_ACK_TYPE) {
      return false;
    }
    const entry = typeof m.id === 'string' ? this.pending.get(m.id) : undefined;
    if (entry && typeof m.id === 'string') {
      this.pending.delete(m.id);
      entry.end?.({ painted: true });
      const digest = typeof m.digest === 'string' ? m.digest : entry.digest;
      try {
        paintListener?.({ panel: this.panel, id: m.id, kind: entry.kind, digest });
      } catch {
        // A latency listener must not break the panel's message handling.
      }
      if (this.pending.size === 0) {
        for (const fn of this.afterSettled.splice(0)) {
          try {
            fn();
          } catch {
            // Nor may a callback waiting on it.
          }
        }
      }
    }
    return true;
  }

  /** Ends every span still waiting for an ack, marked unfinished. */
  dispose(): void {
    this.afterSettled = [];
    this.closeUnfinished(undefined, 'disposed');
    for (const s of this.subscriptions.splice(0)) {
      s.dispose();
    }
  }

  private open(kind: 'html' | 'post', extra: Record<string, unknown>, digest?: string): string | undefined {
    const id = `${this.panel}#${++globalSeq}`;
    const end = beginAsync(`paint ${this.panel}`, 'paint', { panel: this.panel, kind, paintId: id, ...extra });
    if (!end && paintListener === undefined) {
      return undefined;
    }
    this.pending.set(id, { end, kind, digest });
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
