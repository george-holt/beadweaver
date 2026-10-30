'use strict';
// Run: node --test scripts/shadow-report.test.js
const test = require('node:test');
const assert = require('node:assert');
const { shadowReport, formatMarkdown, parseRuns } = require('./shadow-report.js');

const at = (d) => `2026-11-0${d}T12:00:00.000Z`;
const shadow = (over) => ({ tier: 'kit', at: at(2), scope: 'shadow', source: 'shadow', beads: ['bw-a'], passed: 3, failed: 0, failingTests: [], durationMs: 60000, ...over });

test('parseRuns skips blank and malformed lines', () => {
  assert.deepStrictEqual(parseRuns(`{"tier":"kit"}\n\nnot json\n{"tier":"e2e"}\n`), [{ tier: 'kit' }, { tier: 'e2e' }]);
});

test('bw-atnb AC3: per tier, shadow runs only, failures split bead-caused vs recurring; wall and CPU time per bead', () => {
  const runs = [
    shadow({ beads: ['bw-a'], durationMs: 60000, cpu: { machineBusyS: 120 } }),
    shadow({ beads: ['bw-b'], failed: 1, failingTests: ['t-new'], durationMs: 120000, cpu: { machineBusyS: 200 } }),
    // also red on main's own baseline: recurring, not this bead's doing
    shadow({ beads: ['bw-c'], failed: 1, failingTests: ['t-main'], durationMs: 60000 }),
    { tier: 'kit', at: at(1), source: 'baseline', branch: 'HEAD', failed: 1, failingTests: ['t-main'], durationMs: 1 },
    // red in shadow runs of 3 or more other beads: recurring
    ...['bw-d', 'bw-e', 'bw-f', 'bw-g'].map((b) => shadow({ tier: 'integration', beads: [b], failed: 1, failingTests: ['t-flaky'], durationMs: 300000 })),
    shadow({ tier: 'e2e', beads: ['bw-a'], failed: 1, failingTests: ['demo: setup: no VS Code'], setupFailed: true, durationMs: 30000 }),
    // not shadow, or outside the window: ignored
    { tier: 'kit', at: at(2), scope: 'full', failed: 1, failingTests: ['x'], durationMs: 9 },
    shadow({ at: '2026-10-01T00:00:00.000Z', failed: 1, failingTests: ['old'] }),
  ];
  const r = shadowReport(runs, { since: at(1), until: at(8) });
  const kit = r.tiers.find((t) => t.tier === 'kit');
  assert.deepStrictEqual(
    { runs: kit.runs, beads: kit.beads, failing: kit.failingRuns, beadCaused: kit.beadCaused, recurring: kit.recurring, setup: kit.setupFailed, wallS: kit.wallS, cpuS: kit.cpuS, cpuRuns: kit.cpuRuns },
    { runs: 3, beads: 3, failing: 2, beadCaused: 1, recurring: 1, setup: 0, wallS: 240, cpuS: 320, cpuRuns: 2 },
  );
  assert.deepStrictEqual(kit.beadCausedBeads, ['bw-b']);
  const integ = r.tiers.find((t) => t.tier === 'integration');
  assert.strictEqual(integ.beadCaused, 0);
  assert.strictEqual(integ.recurring, 4);
  const e2e = r.tiers.find((t) => t.tier === 'e2e');
  assert.strictEqual(e2e.setupFailed, 1);
  assert.strictEqual(e2e.beadCaused, 0, 'a setup failure is not the bead\'s doing');
  // per bead: bw-a 60s kit + 30s e2e; bw-b 120s; bw-c 60s; bw-d..g 300s each
  assert.deepStrictEqual(r.perBead.beads, 7);
  assert.strictEqual(r.perBead.medianWallS, 300);
  assert.strictEqual(r.perBead.maxWallS, 300);
  assert.strictEqual(r.days, 7);
  assert.strictEqual(r.beadCausedPerWeek, 1);
});

test('formatMarkdown prints one row per tier and a per-bead line, CPU as "not recorded" when no run has it', () => {
  const r = shadowReport([shadow({ tier: 'e2e', durationMs: 90000 })], { since: at(1), until: at(8) });
  const md = formatMarkdown(r);
  assert.match(md, /\| Tier \| Shadow runs \| Beads \| Bead-caused failures \| Recurring \| Setup failed \| Wall time \| CPU time \|/);
  assert.match(md, /\| e2e \| 1 \| 1 \| 0 \| 0 \| 0 \| 1\.5 min \| not recorded \|/);
  assert.match(md, /median 1\.5 min/);
});
