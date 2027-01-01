import * as assert from 'assert';
import * as vm from 'vm';
import { RECORDING_SCRIPT, recordingPlayerHtml, ReviewRecording } from '../../../views/recordingReviewHtml';

/**
 * bw-czcn.6: the player's switch, sequence mode, Fill the editor and keys. Runs the real `RECORDING_SCRIPT` against a
 * minimal fake page with two fake videos.
 */

const CHAPTERS = [
  { start: 0, end: 4, before: true },
  { start: 4, end: 9, before: true },
  { start: 9, end: 12, before: false },
];

class El {
  readonly listeners: Record<string, ((e: any) => void)[]> = {};
  readonly style: Record<string, string> = {};
  readonly attrs: Record<string, string> = {};
  readonly classes = new Set<string>();
  readonly classList = {
    add: (c: string) => void this.classes.add(c),
    remove: (c: string) => void this.classes.delete(c),
    contains: (c: string) => this.classes.has(c),
    toggle: (c: string, on?: boolean): boolean => {
      const next = on ?? !this.classes.has(c);
      next ? this.classes.add(c) : this.classes.delete(c);
      return next;
    },
  };
  readonly found: Record<string, El[]> = {};
  hidden = false;
  disabled = false;
  value = '';
  textContent = '';
  clientWidth = 940;
  clientHeight = 800;
  offsetTop = 0;
  constructor(readonly tagName = 'DIV') {}
  getAttribute(name: string): string | null {
    return name in this.attrs ? this.attrs[name] : null;
  }
  setAttribute(name: string, value: string): void {
    this.attrs[name] = value;
  }
  addEventListener(type: string, cb: (e: any) => void): void {
    (this.listeners[type] ??= []).push(cb);
  }
  fire(type: string, event: Record<string, unknown> = {}): void {
    (this.listeners[type] ?? []).forEach((cb) => cb({ target: this, ...event }));
  }
  querySelector(selector: string): El | null {
    return this.found[selector]?.[0] ?? null;
  }
  querySelectorAll(selector: string): El[] {
    return this.found[selector] ?? [];
  }
  closest(): El | null {
    return null;
  }
}

class Video extends El {
  currentTime = 0;
  paused = true;
  ended = false;
  play(): Promise<void> {
    this.paused = false;
    this.ended = false;
    this.fire('play');
    return Promise.resolve();
  }
  pause(): void {
    if (!this.paused) {
      this.paused = true;
      this.fire('pause');
    }
  }
}

function load(opts: { afterOnly?: boolean; state?: unknown } = {}) {
  let state: unknown = opts.state;
  const frames: (() => void)[] = [];
  const pane = (which: string) => {
    const el = new El('FIGURE');
    el.attrs['data-which'] = which;
    el.found.video = [new Video('VIDEO')];
    return el;
  };
  const panes = opts.afterOnly ? [pane('after')] : [pane('before'), pane('after')];
  const videos = panes.map((p) => p.found.video[0] as Video);
  const chapters = CHAPTERS.map((c, i) => {
    const el = new El('BUTTON');
    Object.assign(el.attrs, { 'data-chapter': String(i), 'data-start': String(c.start), 'data-end': String(c.end), 'data-before': String(c.before && !opts.afterOnly) });
    return el;
  });
  const player = new El();
  Object.assign(player.attrs, { 'data-width': '940', 'data-height': '300' });
  const named = Object.fromEntries(
    ['.rv-unshown', '.rv-toggle', '.rv-head', '.rv-clock', '.rv-label', '.rv-screen', '.rv-before', '.rv-after', '.rv-mode', '.rv-fill-button'].map((s) => [s, new El(s === '.rv-mode' ? 'SELECT' : 'BUTTON')]),
  );
  for (const [selector, el] of Object.entries(named)) {
    player.found[selector] = [el];
  }
  player.found['.rv-pane'] = panes;
  player.found['.rv-chap'] = chapters;
  const block = new El();
  const document = new El();
  Object.assign(document, { body: new El('BODY') });
  document.found['.rv-player'] = [player];
  document.found['.review-block'] = [block];
  const window = { scrollY: 0, scrollTo: () => {} };
  const vscode = { getState: () => state, setState: (s: unknown) => void (state = s), postMessage: () => {} };
  class ResizeObserver {
    observe(): void {}
  }
  const requestAnimationFrame = (cb: () => void) => void frames.push(cb);
  new vm.Script(RECORDING_SCRIPT).runInContext(vm.createContext({ document, window, vscode, ResizeObserver, requestAnimationFrame }));

  const el = (selector: string) => named[selector];
  return {
    panes,
    videos,
    after: videos[videos.length - 1],
    block,
    el,
    state: () => state as Record<string, unknown>,
    /** Which recordings are on screen. */
    shown: () => panes.filter((p) => !p.hidden).map((p) => p.attrs['data-which']),
    /** A key pressed with the focus on `target` (the page itself by default). Returns whether the page took it. */
    key(key: string, target: El = new El('BODY'), extra: Record<string, unknown> = {}): boolean {
      let taken = false;
      document.fire('keydown', { key, target, preventDefault: () => void (taken = true), ...extra });
      return taken;
    },
    /** Playback reaching `t`: every video moves there and the next animation frame runs. */
    playTo(t: number): void {
      videos.forEach((v) => (v.currentTime = t));
      frames.splice(0).forEach((cb) => cb());
    },
  };
}

const times = (page: ReturnType<typeof load>) => page.videos.map((v) => v.currentTime);

suite('recording keys (bw-czcn.6)', () => {
  test('Space plays, then pauses', () => {
    const page = load();
    assert.ok(page.key(' '), 'Space does not also scroll the page');
    assert.ok(page.videos.every((v) => !v.paused));
    page.key(' ');
    assert.ok(page.videos.every((v) => v.paused));
  });

  test('B switches between before and after at the same moment', () => {
    const page = load();
    page.playTo(5.5);
    page.key('b');
    assert.deepStrictEqual(page.shown(), ['before']);
    assert.deepStrictEqual(times(page), [5.5, 5.5]);
    page.key('B');
    assert.deepStrictEqual(page.shown(), ['after']);
    assert.deepStrictEqual(times(page), [5.5, 5.5]);
  });

  test('the arrow keys go to the next criterion, and back to the start of this one or the one before', () => {
    const page = load();
    page.key('ArrowRight');
    assert.deepStrictEqual(times(page), [4, 4]);
    page.playTo(7);
    page.key('ArrowLeft');
    assert.deepStrictEqual(times(page), [4, 4], 'more than a second in: the start of this clip');
    page.key('ArrowLeft');
    assert.deepStrictEqual(times(page), [0, 0], 'at its start: the clip before');
    page.playTo(10);
    page.key('ArrowRight');
    assert.deepStrictEqual(times(page), [10, 10], 'the last clip has no next one, so the moment stays');
  });

  test('F fills the editor and leaves it, and Escape leaves it', () => {
    const page = load();
    page.key('f');
    assert.ok(page.block.classes.has('rv-fill'));
    page.key('F');
    assert.ok(!page.block.classes.has('rv-fill'));
    page.key('f');
    page.key('Escape');
    assert.ok(!page.block.classes.has('rv-fill'));
    page.key('Escape');
    assert.ok(!page.block.classes.has('rv-fill'), 'Escape only leaves');
  });

  test('no key acts while the user is typing in a field', () => {
    const editable = Object.assign(new El(), { isContentEditable: true });
    for (const field of [new El('INPUT'), new El('TEXTAREA'), new El('SELECT'), editable]) {
      const page = load();
      page.playTo(5);
      for (const key of [' ', 'b', 'f', 'ArrowLeft', 'ArrowRight']) {
        assert.ok(!page.key(key, field), `${key} stays with the field`);
      }
      assert.ok(page.videos.every((v) => v.paused), field.tagName);
      assert.deepStrictEqual(times(page), [5, 5]);
      assert.deepStrictEqual(page.shown(), ['before', 'after']);
      assert.ok(!page.block.classes.has('rv-fill'));
    }
  });

  test('a key with Ctrl, Alt or Meta is left to VS Code', () => {
    const page = load();
    for (const modifier of ['ctrlKey', 'altKey', 'metaKey']) {
      page.key('f', undefined, { [modifier]: true });
    }
    assert.ok(!page.block.classes.has('rv-fill'));
  });

  test('Space on a button outside the player still presses that button', () => {
    const page = load();
    const button = new El('BUTTON');
    button.closest = ((selector: string) => (selector.includes('button') ? button : null)) as El['closest'];
    assert.ok(!page.key(' ', button));
    assert.ok(page.videos.every((v) => v.paused));
  });

  test('the hint line names the keys', () => {
    const rec: ReviewRecording = { width: 940, height: 300, after: 'a', before: 'b', chapters: [{ criterion: 1, start: 0, end: 4, before: true }] };
    const hint = /<p class="rv-hint[^"]*">([\s\S]*?)<\/p>/.exec(recordingPlayerHtml(rec, []))?.[1] ?? '';
    assert.deepStrictEqual([...hint.matchAll(/<kbd>([^<]+)<\/kbd>/g)].map((m) => m[1]), ['Space', 'B', '←', '→', 'F', 'Esc']);
  });
});

suite('recording player: one at a time, before then after, fill the editor (bw-czcn.6)', () => {
  test('the Before and After buttons keep the moment, and say which is shown', () => {
    const page = load();
    page.playTo(6);
    page.el('.rv-before').fire('click');
    assert.deepStrictEqual(page.shown(), ['before']);
    assert.strictEqual(page.el('.rv-before').attrs['aria-pressed'], 'true');
    assert.strictEqual(page.el('.rv-after').attrs['aria-pressed'], 'false');
    assert.strictEqual(page.el('.rv-mode').value, 'switch');
    page.el('.rv-after').fire('click');
    assert.deepStrictEqual(page.shown(), ['after']);
    assert.deepStrictEqual(times(page), [6, 6]);
  });

  test("Play before, then after plays a criterion's clip from before, then the same clip from after", () => {
    const page = load();
    page.playTo(6);
    page.el('.rv-mode').value = 'sequence';
    page.el('.rv-mode').fire('change');
    assert.deepStrictEqual(times(page), [4, 4], 'from the start of the clip being watched');
    page.el('.rv-toggle').fire('click');
    assert.deepStrictEqual(page.shown(), ['before']);
    page.playTo(8.98);
    assert.deepStrictEqual(page.shown(), ['after']);
    assert.deepStrictEqual(times(page), [4, 4]);
    page.playTo(8.98);
    assert.deepStrictEqual(times(page), [9, 9], 'then the next clip');
    assert.deepStrictEqual(page.shown(), ['after'], 'which the before recording does not show');
    page.playTo(11.98);
    assert.ok(page.after.paused, 'the last clip ends the sequence');
  });

  test('a clip that ends the recording still plays again from after', () => {
    const page = load();
    page.el('.rv-mode').value = 'sequence';
    page.el('.rv-mode').fire('change');
    page.el('.rv-toggle').fire('click');
    page.playTo(3.98);
    assert.deepStrictEqual(page.shown(), ['after']);
    page.after.paused = true;
    page.after.ended = true;
    page.after.currentTime = 4;
    page.after.fire('ended');
    assert.ok(!page.after.paused);
    assert.deepStrictEqual(times(page), [4, 4]);
  });

  test('both at once is the default, and an after-only recording has nothing to switch to', () => {
    assert.deepStrictEqual(load().shown(), ['before', 'after']);
    const page = load({ afterOnly: true });
    page.key('b');
    assert.deepStrictEqual(page.shown(), ['after']);
  });

  test('filling the editor draws the recording up to twice its recorded size', () => {
    const page = load();
    const screen = page.el('.rv-screen');
    screen.clientWidth = 2000;
    screen.clientHeight = 900;
    page.key('f');
    assert.strictEqual(screen.style.flexDirection, 'column', 'one above the other shows them larger here');
    assert.deepStrictEqual(page.panes.map((p) => p.style.width), ['1406px', '1406px']);
    assert.strictEqual(page.el('.rv-fill-button').textContent, 'Back to the page');
    page.key('b');
    assert.strictEqual(page.panes[0].style.width, '1880px', 'one alone, capped at twice the recorded size');
    page.key('f');
    assert.strictEqual(screen.style.flexDirection, '');
    assert.strictEqual(page.panes[0].style.width, '');
    assert.strictEqual(page.el('.rv-fill-button').textContent, 'Fill the editor');
  });

  test('the way of comparing is kept when the page is redrawn', () => {
    const page = load();
    page.key('b');
    assert.deepStrictEqual(load({ state: page.state() }).shown(), ['before']);
  });
});
