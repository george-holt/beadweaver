/**
 * The click log a scripted demo keeps (bw-sfar.1), so scripts/demo/shared/cursor/overlay.js can draw a pointer over a
 * take recorded without one (realtime-recorder.js's draw_mouse=0; scenarios click through DevTools or the DOM, so the
 * real pointer never moves). A scenario wraps each click:
 *
 *   const clicks = new ClickLog();
 *   await clicks.around({ webview: `document_.getElementById('btn-merge')`, element: `document.getElementById('btn-merge')` }, 'Merge', () => press());
 *   ...
 *   await finish(OUT, capture, ...);   // writes recording-meta.json
 *   clicks.write(OUT, scenarioStart);  // clicks.json, t relative to recording-meta.json's startedAt
 *
 * The element is measured just before the click, over the window's own DevTools port (promoUi.ts): its
 * getBoundingClientRect, plus -- for an element inside a webview -- the webview's offset in the workbench page. A
 * webview is an out-of-process iframe with its own DevTools target; its outer `iframe.webview` element lives in the
 * workbench page, `name`d with the webview's id, the same id the target's URL carries as `?id=` (VS Code 1.143,
 * WebviewElement._initElement), and its page sits in a nested `#active-frame`. clicks.js's toRecordingRect then maps
 * the sum to recording pixels with the page's devicePixelRatio.
 *
 * The recorded region is the window screen-helper.js placed (BW_DEMO_SCREEN_RECT), maximized, so the page's viewport
 * starts at the recording's top-left: `origin` defaults to {0,0}.
 */

import * as fs from 'fs';
import * as path from 'path';
import { evaluate, inPage, targets } from './promoUi';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { toRecordingRect, buildClicks } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'shared', 'cursor', 'clicks.js')) as {
  toRecordingRect(r: Rect, o: { frameOffset?: Point; scale?: number; origin?: Point }): Rect;
  buildClicks(doc: { width: number; height: number; clicks: Click[] }): { clicks: Click[] };
};

interface Point {
  x: number;
  y: number;
}
interface Rect extends Point {
  width: number;
  height: number;
}
interface Click {
  t: number;
  rect: Rect;
  label?: string;
}
interface Measured {
  rect: Rect;
  frameOffset: Point;
  scale: number;
  viewport: { width: number; height: number };
}

/**
 * Where the clicked element is: `{ page }`, an expression over `document` for an element of the workbench page; or
 * `{ webview, element }`, the webview whose document has `webview` (an expression over `document_`, as promoUi.ts's
 * inWebview markers) and the element in it (an expression over `document`).
 */
export type ClickTarget = { page: string } | { webview: string; element: string };

const rectOf = (el: string): string =>
  `(() => { const e = ${el}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`;

async function measure(where: ClickTarget): Promise<Measured> {
  const page = await inPage<{ scale: number; width: number; height: number }>(`({ scale: devicePixelRatio, width: innerWidth, height: innerHeight })`);
  const viewport = { width: Math.round(page.width * page.scale), height: Math.round(page.height * page.scale) };
  if ('page' in where) {
    const rect = await inPage<Rect | null>(rectOf(`(${where.page})`));
    if (!rect) {
      throw new Error(`clickLog: no element ${where.page} in the workbench page`);
    }
    return { rect, frameOffset: { x: 0, y: 0 }, scale: page.scale, viewport };
  }
  // In the webview's own target: the element's rect in #active-frame's document, and #active-frame's offset in the outer one.
  const inner = `(() => { const f = document.querySelector('iframe#active-frame'); const document_ = f ? f.contentDocument : document; if (!document_ || !(${where.webview})) return { none: true }; const rect = (function (document) { return ${rectOf(`(${where.element})`)}; })(document_); const o = f ? f.getBoundingClientRect() : { x: 0, y: 0 }; return { rect, active: { x: o.x, y: o.y } }; })()`;
  for (const t of (await targets()).filter((x) => x.type !== 'page' && /vscode-webview/.test(x.url))) {
    const v = (await evaluate(t, inner)) as { none?: boolean; rect: Rect | null; active: Point } | undefined;
    if (!v || v.none) {
      continue;
    }
    if (!v.rect) {
      throw new Error(`clickLog: the webview matching ${where.webview} has no element ${where.element}`);
    }
    const id = new URL(t.url).searchParams.get('id');
    const outer = id ? await inPage<Point | null>(rectOf(`document.querySelector('iframe.webview[name=${JSON.stringify(id)}]')`)) : null;
    if (!outer) {
      throw new Error(`clickLog: no iframe.webview named ${id} in the workbench page for ${t.url}`);
    }
    return { rect: v.rect, frameOffset: { x: outer.x + v.active.x, y: outer.y + v.active.y }, scale: page.scale, viewport };
  }
  throw new Error(`clickLog: no webview matches ${where.webview}`);
}

export class ClickLog {
  private readonly clicks: Array<{ at: number; rect: Rect; label?: string }> = [];
  private readonly marks: Array<{ at: number; name: string }> = [];
  private size: { width: number; height: number } | undefined;

  constructor(private readonly origin: Point = { x: 0, y: 0 }) {}

  /** Notes that the beat `name` starts now: write() puts it in beats.json, where the film cuts the take (scripts/demo/dale/assemble.js). */
  mark(name: string): void {
    this.marks.push({ at: Date.now(), name });
  }

  /** Measures `where`, then runs `click`, logging the click at the moment `click` starts. Returns what `click` returns. */
  async around<T>(where: ClickTarget, label: string | undefined, click: () => Promise<T> | T): Promise<T> {
    const m = await measure(where);
    this.size ??= m.viewport;
    this.clicks.push({ at: Date.now(), rect: toRecordingRect(m.rect, { frameOffset: m.frameOffset, scale: m.scale, origin: this.origin }), label });
    return click();
  }

  /**
   * Writes `outDir/clicks.json`. `t` is measured from recording-meta.json's `startedAt` in `outDir` when the take was
   * recorded (call this after capture-and-export.js's finish), else from `scenarioStart` (a dry run). The size is the
   * recorded region's (BW_DEMO_SCREEN_RECT's physical rect) when set, else the page's viewport in device pixels.
   */
  write(outDir: string, scenarioStart: string): string {
    const meta = path.join(outDir, 'recording-meta.json');
    const start = Date.parse(fs.existsSync(meta) ? (JSON.parse(fs.readFileSync(meta, 'utf8')) as { startedAt: string }).startedAt : scenarioStart);
    const rectEnv = process.env.BW_DEMO_SCREEN_RECT;
    const size = rectEnv ? (JSON.parse(rectEnv) as { physical: { width: number; height: number } }).physical : this.size;
    if (!size) {
      throw new Error('clickLog: nothing to size clicks.json by (no BW_DEMO_SCREEN_RECT and no click logged)');
    }
    const doc = buildClicks({
      width: size.width,
      height: size.height,
      clicks: this.clicks.map((c) => ({ t: Math.max(0, (c.at - start) / 1000), rect: c.rect, ...(c.label ? { label: c.label } : {}) })),
    });
    const file = path.join(outDir, 'clicks.json');
    fs.writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
    if (this.marks.length) {
      const beats = this.marks.map((m) => ({ name: m.name, t: Math.max(0, (m.at - start) / 1000) }));
      fs.writeFileSync(path.join(outDir, 'beats.json'), `${JSON.stringify({ version: 1, beats }, null, 2)}\n`);
    }
    return file;
  }
}
