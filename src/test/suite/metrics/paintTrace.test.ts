import * as assert from 'assert';
import { PAINT_ACK_TYPE, PAINT_ID_FIELD, PaintChannel, PaintEvent, PaintHost, paintAckScript, setPaintListener } from '../../../metrics/paintTrace';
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
