'use strict';
const test = require('node:test');
const assert = require('node:assert');
const latency = require('../metrics/latency.js');
const { slowestPhaseOf, realSamplesSection, MIN_SAMPLES } = require('./run-tracing-demo.js');

const sample = (action, shownMs, phases) => ({ action, class: 'bd write', outcome: 'ok', marks: { actual: { shownMs } }, ...(phases ? { phases } : {}) });

test('slowestPhaseOf reads the slowest phase off the by-action line', () => {
  const text = '  beadweaver.launchBead [bd write] n=1: perceived 1/1; ok; slowest dispatch; slowest phase bd update 812ms\n';
  assert.deepStrictEqual(slowestPhaseOf(text, 'beadweaver.launchBead'), { name: 'bd update', ms: 812 });
  assert.strictEqual(slowestPhaseOf(text, 'beadweaver.holdBead'), null);
});

test('realSamplesSection states the count when too few samples carry phases, and never pads', () => {
  const all = [sample('beadweaver.launchBead', 5000), sample('beadweaver.launchBead', 6000, [{ name: 'bd update', durationMs: 900 }])];
  const text = realSamplesSection(all, latency, { home: '~/.beadweaver', asOf: '2026-11-09' });
  assert.match(text, /\*\*Sling\*\*: 1 sample\(s\) with a phase breakdown \(2 recorded in all/);
  assert.match(text, /\*\*Merge\.\.\.\*\*: 0 sample\(s\) with a phase breakdown/);
  assert.doesNotMatch(text, /call most often longest/);
});

test('realSamplesSection gives the phase breakdown once enough samples carry phases', () => {
  const all = Array.from({ length: MIN_SAMPLES }, (_, i) => sample('beadweaver.launchBead', 1000 + i, [{ name: 'bd update', durationMs: 700 + i }]));
  const text = realSamplesSection(all, latency, { home: '~/.beadweaver', asOf: '2026-11-09' });
  assert.match(text, new RegExp(`\\*\\*Sling\\*\\*: ${MIN_SAMPLES} sample\\(s\\) with phases, p95 actual shown 1004 ms; the call most often longest: \`bd update\``));
});
