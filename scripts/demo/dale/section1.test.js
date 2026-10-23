'use strict';

// The Dale cut's section 1 (bw-dbjw.4): the shared terminal-chaos take, held for the script's 0:20-0:50 window, with
// the "lol only 4?" toast drawn on for the co-worker line only, then the slide for 0:50-1:15.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const s1 = require('./section1');

const filterOf = (args) => args[args.indexOf('-filter_complex') + 1];
const ARGS = { take: 'take/recording.mp4', slide: 'take/slide.png', toast: 'dale/toast.png', out: 'out/section1.mp4', width: 3840, height: 2088 };

test('the toast sits in the bottom-right corner, enabled for the co-worker line window only', () => {
  const filter = filterOf(s1.composeArgs(ARGS));
  const overlay = filter.split(';').find((f) => f.includes('overlay='));
  assert.ok(overlay, filter);
  assert.match(overlay, new RegExp(`overlay=x=W-w-${s1.MARGIN}:y=H-h-${s1.MARGIN}`), 'anchored to the right and bottom edges');
  const { start, end } = s1.TOAST_WINDOW;
  assert.ok(overlay.includes(`enable='between(t,${start},${end})'`), overlay);
});

test("the co-worker window lies inside the terminals' 30s and after the three lines before it", () => {
  const { start, end } = s1.TOAST_WINDOW;
  assert.strictEqual(s1.SEGMENTS.terminals, 30, '0:20-0:50');
  assert.strictEqual(s1.SEGMENTS.slide, 25, '0:50-1:15');
  assert.ok(start > s1.SEGMENTS.terminals / 2, 'the co-worker paragraph is the last of four, past the middle');
  assert.ok(end <= s1.SEGMENTS.terminals, 'gone before the cut to the slide');
});

test('the toast is composited onto the terminals before the slide is joined, so the slide never carries it', () => {
  const filter = filterOf(s1.composeArgs(ARGS));
  const chains = filter.split(';');
  const overlayAt = chains.findIndex((f) => f.includes('overlay='));
  const concatAt = chains.findIndex((f) => f.includes('concat='));
  assert.ok(overlayAt >= 0 && concatAt > overlayAt, filter);
  const slideChain = chains.find((f) => f.startsWith('[2:v]'));
  assert.ok(slideChain && !slideChain.includes('overlay'), 'the slide input goes straight to concat');
  assert.match(chains[concatAt], /^\[t\]\[s\]concat=n=2:v=1:a=0/);
});

test('the terminals are held (last frame cloned) to exactly 30s and the slide fills the frame for 25s', () => {
  const args = s1.composeArgs(ARGS);
  const filter = filterOf(args);
  assert.match(filter, /\[0:v\]tpad=stop_mode=clone:stop=-1,trim=duration=30,setpts=PTS-STARTPTS/);
  assert.match(filter, /\[2:v\]scale=3840:2088:force_original_aspect_ratio=increase,crop=3840:2088/);
  assert.deepStrictEqual(args.slice(args.indexOf(ARGS.slide) - 7, args.indexOf(ARGS.slide) + 1), ['-loop', '1', '-framerate', '30', '-t', '25', '-i', ARGS.slide]);
  assert.strictEqual(args.at(-1), ARGS.out);
});

test('a window passed in replaces the default; one outside the terminals is refused', () => {
  assert.ok(filterOf(s1.composeArgs({ ...ARGS, window: { start: 20, end: 26 } })).includes("enable='between(t,20,26)'"));
  assert.deepStrictEqual(s1.parseWindow('18.5-29'), { start: 18.5, end: 29 });
  assert.throws(() => s1.parseWindow('25-31'), /inside the terminals' 0-30s/);
  assert.throws(() => s1.parseWindow('20-10'), /start before its end/);
});

test('the toast is a fictional colleague in a fictional workspace, saying the line the script gives', () => {
  assert.strictEqual(s1.TOAST.message, 'lol only 4? 🙃');
  assert.doesNotMatch(`${s1.TOAST.name} ${s1.TOAST.workspace}`, /slack|teams|discord|georg|anthropic|beadweaver/i);
  assert.ok(fs.statSync(path.join(__dirname, 'toast.png')).size > 0, 'the generated toast.png is committed beside the script');
});

test('parseArgs reads --section 1, --record, --from, --out and --toast-at', () => {
  const a = s1.parseArgs(['--section', '1', '--record', '--out', 'x', '--toast-at', '17-29']);
  assert.strictEqual(a.record, true);
  assert.strictEqual(a.out, path.resolve('x'));
  assert.deepStrictEqual(a.window, { start: 17, end: 29 });
  assert.strictEqual(s1.parseArgs(['--from', 'docs/demos/bw-jfdv']).from, path.resolve('docs/demos/bw-jfdv'));
  assert.throws(() => s1.parseArgs(['--section', '2']), /only section 1/);
});
