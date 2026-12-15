'use strict';

const test = require('node:test');
const assert = require('node:assert');
const sbs = require('./side-by-side');

test('a clip puts the before on the left and the after on the right, each labelled, from its own start', () => {
  const clip = sbs.CLIPS[0];
  const args = sbs.clipArgs({ before: 'b.mp4', after: 'a.mp4', clip, out: 'o.mp4' });
  assert.strictEqual(args[args.indexOf('-ss') + 1], String(clip.before));
  const afterSeek = args.indexOf('-ss', args.indexOf('-ss') + 1);
  assert.strictEqual(args[afterSeek + 1], String(clip.after));
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.match(graph, /\[s0\]\[s1\]hstack/);
  assert.match(graph, /Before \(film of 2026-11-30\)/);
  assert.match(graph, /After\\: Camera moves.*bw-qqtg, bw-dsgg/);
});

test('every built change of the epic has a clip naming its bead', () => {
  const beads = sbs.CLIPS.flatMap((c) => c.beads);
  for (const b of ['bw-qqtg', 'bw-dsgg', 'bw-mcqv']) assert.ok(beads.includes(b), b);
});
