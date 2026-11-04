import * as assert from 'assert';
import { PAINT_ACK_TYPE, PAINT_ID_FIELD, PaintChannel, PaintEvent, PaintHost, paintAckScript, setPaintListener, setResponsiveListener } from '../../../metrics/paintTrace';
import { configureTrace, TraceEvent } from '../../../metrics/trace';

interface FakeHost extends PaintHost {
  posted: unknown[];
  fromPage(message: unknown): void;
  dispose(): void;
}

const fakeHost = (): FakeHost => {
  const listeners: ((m: unknown) => unknown)[] = [];
  const disposers: (() => unknown)[] = [];
  const host: FakeHost = {
    posted: [],
    webview: {
      html: '',
      postMessage: async (m) => (host.posted.push(m), true),
      onDidReceiveMessage: (l) => (listeners.push(l), { dispose: () => undefined }),
    },
    onDidDispose: (l) => (disposers.push(l), { dispose: () => undefined }),
    fromPage: (m) => listeners.forEach((l) => l(m)),
    dispose: () => disposers.forEach((d) => d()),
  };
  return host;
};

const collect = (): TraceEvent[] => {
  const events: TraceEvent[] = [];
  configureTrace({ write: (e) => events.push(e) });
  return events;
};

const PAGE = `<html><head><meta http-equiv="Content-Security-Policy" content="script-src 'nonce-abc123';"></head><body></body></html>`;

suite('paint trace (bw-tqzp)', () => {
  teardown(() => configureTrace(undefined));

  test('AC1: a page build and a post each yield a view-build span and a send-to-painted span', async () => {
    const events = collect();
    const host = fakeHost();
    const channel = new PaintChannel('bead', host);
    channel.setHtml(() => PAGE);
    await channel.post({ type: 'updated' });
    const build = events.find((e) => e.cat === 'view');
    assert.strictEqual(build?.ph, 'X');
    assert.strictEqual(build?.name, 'build bead');
    const paints = events.filter((e) => e.cat === 'paint' && e.ph === 'b');
    assert.deepStrictEqual(paints.map((e) => e.args?.kind), ['html', 'post']);
    const id = (host.posted[0] as Record<string, unknown>)[PAINT_ID_FIELD];
    assert.strictEqual(id, paints[1].args?.paintId);
    assert.ok(host.webview.html.includes(String(paints[0].args?.paintId)), 'the page carries its own paint id');
    assert.ok(host.webview.html.includes(`<script nonce="abc123">`), 'the injected script reuses the page nonce');
    channel.dispose();
  });

  test('AC2: an ack for update N closes N\'s span and no other', async () => {
    const events = collect();
    const host = fakeHost();
    const channel = new PaintChannel('dispatch', host);
    await channel.post({ type: 'model' });
    await channel.post({ type: 'model' });
    const [a, b] = host.posted.map((m) => (m as Record<string, string>)[PAINT_ID_FIELD]);
    assert.notStrictEqual(a, b);
    host.fromPage({ type: PAINT_ACK_TYPE, id: b });
    const ended = events.filter((e) => e.ph === 'e');
    assert.strictEqual(ended.length, 1);
    const begun = events.filter((e) => e.ph === 'b');
    assert.strictEqual(ended[0].id, begun[1].id, 'the second update\'s span closed');
    assert.deepStrictEqual(ended[0].args, { painted: true });
    // A repeat or unknown ack closes nothing.
    host.fromPage({ type: PAINT_ACK_TYPE, id: b });
    host.fromPage({ type: PAINT_ACK_TYPE, id: 'nope#1' });
    assert.strictEqual(events.filter((e) => e.ph === 'e').length, 1);
    channel.dispose();
  });

  test('AC2: a missing ack leaves the span marked unfinished, not dropped', async () => {
    const events = collect();
    const host = fakeHost();
    const channel = new PaintChannel('dispatch', host);
    await channel.post({ type: 'model' });
    host.dispose();
    const end = events.find((e) => e.ph === 'e');
    assert.ok(end, 'the span is ended, not dropped');
    assert.strictEqual(end.args?.unfinished, true);
    assert.strictEqual(end.id, events.find((e) => e.ph === 'b')?.id);
  });

  test('AC2: a page replaced before it loaded marks the earlier page span unfinished', () => {
    const events = collect();
    const host = fakeHost();
    const channel = new PaintChannel('bead', host);
    channel.setHtml(() => PAGE);
    channel.setHtml(() => PAGE);
    const ends = events.filter((e) => e.ph === 'e');
    assert.strictEqual(ends.length, 1);
    assert.strictEqual(ends[0].args?.why, 'superseded');
    channel.dispose();
  });

  test('AC3: with tracing off the host stamps no id, injects no script, and records nothing', async () => {
    let writes = 0;
    configureTrace({ write: () => writes++ });
    configureTrace(undefined);
    const host = fakeHost();
    const channel = new PaintChannel('bead', host);
    channel.setHtml(() => PAGE);
    await channel.post({ type: 'updated' });
    assert.strictEqual(host.webview.html, PAGE);
    assert.deepStrictEqual(host.posted, [{ type: 'updated' }]);
    assert.strictEqual(writes, 0);
  });

  test('AC3: the page script acks only a message that carries an id, so an untraced page sends nothing', () => {
    const run = (messageData: unknown, htmlId: string) => {
      const sent: unknown[] = [];
      let onMessage!: (e: unknown) => void;
      const win = {
        acquireVsCodeApi: () => ({ postMessage: (m: unknown) => sent.push(m) }),
        requestAnimationFrame: (f: () => void) => f(),
        addEventListener: (t: string, l: (e: unknown) => void) => {
          if (t === 'message') {
            onMessage = l;
          }
        },
      };
      new Function('window', paintAckScript(htmlId))(win);
      onMessage({ data: messageData });
      return sent;
    };
    assert.deepStrictEqual(run({ type: 'model' }, ''), [], 'no id, no ack');
    assert.deepStrictEqual(run({ type: 'model', [PAINT_ID_FIELD]: 'dispatch#7' }, ''), [{ type: PAINT_ACK_TYPE, id: 'dispatch#7' }]);
  });
});

/** A fake window with a virtual clock, timers and a PerformanceObserver the test feeds long tasks into. */
function responsiveRig(htmlId = '') {
  let t = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let nextTimer = 1;
  const sent: { at: number; m: Record<string, unknown> }[] = [];
  let onMessage!: (e: unknown) => void;
  let observe!: (entries: { startTime: number; duration: number }[]) => void;
  const doc = { touched: 0 };
  const win: Record<string, unknown> = {
    acquireVsCodeApi: () => ({ postMessage: (m: Record<string, unknown>) => sent.push({ at: t, m }) }),
    requestAnimationFrame: (f: () => void) => f(),
    performance: { now: () => t },
    setTimeout: (fn: () => void, ms: number) => {
      timers.push({ at: t + ms, fn, id: nextTimer });
      return nextTimer++;
    },
    clearTimeout: (id: number) => {
      const i = timers.findIndex((x) => x.id === id);
      if (i >= 0) {
        timers.splice(i, 1);
      }
    },
    PerformanceObserver: function (cb: (list: { getEntries(): unknown[] }) => void) {
      observe = (entries) => cb({ getEntries: () => entries });
      return { observe: () => undefined };
    },
    document: new Proxy({}, { get: () => { doc.touched++; return undefined; } }),
    addEventListener: (type: string, l: (e: unknown) => void) => {
      if (type === 'message') {
        onMessage = l;
      }
    },
  };
  new Function('window', paintAckScript(htmlId))(win);
  /** Advances the clock to `to`, running due timers in order. */
  const advance = (to: number) => {
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (!next || next.at > to) {
        break;
      }
      timers.shift();
      t = next.at;
      next.fn();
    }
    t = to;
  };
  return {
    sent,
    doc,
    win,
    advance,
    paint: (id: string) => onMessage({ data: { [PAINT_ID_FIELD]: id } }),
    longTask: (startTime: number, duration: number) => observe([{ startTime, duration }]),
    responsive: () => sent.filter((s) => s.m.type === 'bwResponsive'),
  };
}

suite('paintTrace responsive probe (bw-pjwd.2)', () => {
  test('AC1 responsive: with no long task the report arrives 300 ms after paint', () => {
    const r = responsiveRig();
    r.paint('dispatch#1');
    r.advance(299);
    assert.strictEqual(r.responsive().length, 0);
    r.advance(300);
    assert.deepStrictEqual(r.responsive().map((s) => [s.at, s.m]), [[300, { type: 'bwResponsive', id: 'dispatch#1' }]]);
  });

  test('AC1 responsive: a 120 ms long task 100 ms after paint delays the report until 300 ms after it ends', () => {
    const r = responsiveRig();
    r.paint('dispatch#1');
    r.advance(220);
    r.longTask(100, 120);
    r.advance(519);
    assert.strictEqual(r.responsive().length, 0);
    r.advance(520);
    assert.deepStrictEqual(r.responsive().map((s) => s.at), [520]);
  });

  test('AC1 responsive: a task of 50 ms or less is not a long task', () => {
    const r = responsiveRig();
    r.paint('dispatch#1');
    r.advance(200);
    r.longTask(150, 50);
    r.advance(300);
    assert.deepStrictEqual(r.responsive().map((s) => s.at), [300]);
  });

  test('AC1 responsive: a pending request holds the report until it settles', () => {
    const r = responsiveRig();
    const pending = r.win.bwPending as (d: number) => void;
    pending(1);
    r.paint('bead#2');
    r.advance(1000);
    assert.strictEqual(r.responsive().length, 0, 'held while the request is pending');
    pending(-1);
    assert.deepStrictEqual(r.responsive().map((s) => s.at), [1000], 'quiet and settled: reported at once');
  });

  test('AC1 responsive: a newer paint restarts the wait and reports once, for the latest id', () => {
    const r = responsiveRig();
    r.paint('dispatch#1');
    r.advance(200);
    r.paint('dispatch#2');
    r.advance(499);
    assert.strictEqual(r.responsive().length, 0);
    r.advance(500);
    assert.deepStrictEqual(r.responsive().map((s) => [s.at, s.m.id]), [[500, 'dispatch#2']]);
    r.advance(2000);
    assert.strictEqual(r.responsive().length, 1);
  });

  test('AC1 responsive: the host hears the report through the channel listener', async () => {
    const heard: unknown[] = [];
    setResponsiveListener((e) => heard.push(e));
    try {
      const host = fakeHost();
      const channel = new PaintChannel('bead', host);
      assert.strictEqual(channel.onMessage({ type: 'bwResponsive', id: 'bead#4' }), true);
      assert.deepStrictEqual(heard, [{ panel: 'bead', id: 'bead#4' }]);
      channel.dispose();
    } finally {
      setResponsiveListener(undefined);
    }
  });
});

suite('paintTrace observational only (bw-pjwd.2)', () => {
  const FORBIDDEN = ['getBoundingClientRect', 'offsetWidth', 'offsetHeight', 'offsetTop', 'scrollIntoView', 'scrollTo', 'getComputedStyle', 'innerHTML', 'appendChild', 'insertBefore'];

  test('AC2 observational: the injected script source uses none of the layout-reading or DOM-writing APIs', () => {
    const src = paintAckScript('x#1');
    for (const api of FORBIDDEN) {
      assert.ok(!src.includes(api), `script must not use ${api}`);
    }
    assert.ok(!/\bdocument\b/.test(src), 'script must not touch document');
  });

  for (const panel of ['dispatch', 'dispatchStrip', 'issuesList', 'decision', 'bead', 'askForm']) {
    test(`AC2 observational: ${panel}: mutation and render-function counts match with latency on and off`, () => {
      const run = (withScript: boolean) => {
        let renders = 0;
        let mutations = 0;
        let onMessage!: (e: unknown) => void;
        const win: Record<string, unknown> = {
          acquireVsCodeApi: () => ({ postMessage: () => undefined }),
          requestAnimationFrame: (f: () => void) => f(),
          performance: { now: () => 0 },
          setTimeout: () => 1,
          clearTimeout: () => undefined,
          PerformanceObserver: function () { return { observe: () => undefined }; },
          document: new Proxy({}, { get: () => { throw new Error('the script touched document'); } }),
          // The page's own listener: renders (one call, one mutation) per message, whether or not it is stamped.
          addEventListener: (type: string, l: (e: unknown) => void) => {
            if (type === 'message') {
              const prev = onMessage;
              onMessage = (e) => {
                prev?.(e);
                l(e);
              };
            }
          },
        };
        if (withScript) {
          new Function('window', paintAckScript(`${panel}#0`))(win);
        }
        (win.addEventListener as (t: string, l: (e: unknown) => void) => void)('message', () => {
          renders++;
          mutations++;
        });
        for (const n of [1, 2, 3]) {
          onMessage({ data: { type: 'model', n, ...(withScript ? { [PAINT_ID_FIELD]: `${panel}#${n}` } : {}) } });
        }
        return { renders, mutations };
      };
      assert.deepStrictEqual(run(true), run(false));
      assert.deepStrictEqual(run(false), { renders: 3, mutations: 3 });
    });
  }

  test('AC2 observational: the probe never reads or writes the page document while it observes', () => {
    const r = responsiveRig('dispatch#1');
    r.paint('dispatch#2');
    r.longTask(10, 90);
    (r.win.bwPending as (d: number) => void)(1);
    (r.win.bwPending as (d: number) => void)(-1);
    r.advance(1000);
    assert.strictEqual(r.doc.touched, 0);
  });
});

suite('paintTrace latency mode (bw-pjwd.1)', () => {
  teardown(() => {
    setPaintListener(undefined);
    configureTrace(undefined);
  });

  test('AC4: with the trace file off, paint ids are stamped, acked to the listener, and nothing is traced', async () => {
    let traced = 0;
    configureTrace({ write: () => traced++ });
    configureTrace(undefined);
    const heard: PaintEvent[] = [];
    setPaintListener((e) => heard.push(e));
    const host = fakeHost();
    const channel = new PaintChannel('dispatch', host);
    channel.setHtml(() => PAGE);
    await channel.post({ type: 'model' });
    const postId = (host.posted[0] as Record<string, string>)[PAINT_ID_FIELD];
    assert.ok(postId, 'the post carries a paint id');
    assert.ok(host.webview.html.includes('bwPaintAck'), 'the page carries the ack script');
    host.fromPage({ type: PAINT_ACK_TYPE, id: postId, digest: 'rows=3' });
    assert.deepStrictEqual(heard, [{ panel: 'dispatch', id: postId, kind: 'post', digest: 'rows=3' }]);
    host.fromPage({ type: PAINT_ACK_TYPE, id: postId });
    assert.strictEqual(heard.length, 1, 'a repeated ack is not heard twice');
    assert.strictEqual(traced, 0, 'no trace file is written');
    channel.dispose();
  });

  test('AC4: the page script puts the view-supplied digest on the ack', () => {
    const sent: unknown[] = [];
    let onMessage!: (e: unknown) => void;
    const win = {
      bwPaintDigest: () => 'rows=3',
      acquireVsCodeApi: () => ({ postMessage: (m: unknown) => sent.push(m) }),
      requestAnimationFrame: (f: () => void) => f(),
      addEventListener: (t: string, l: (e: unknown) => void) => {
        if (t === 'message') {
          onMessage = l;
        }
      },
    };
    new Function('window', paintAckScript(''))(win);
    onMessage({ data: { type: 'model', [PAINT_ID_FIELD]: 'dispatch#9' } });
    assert.deepStrictEqual(sent, [{ type: PAINT_ACK_TYPE, id: 'dispatch#9', digest: 'rows=3' }]);
  });
});
