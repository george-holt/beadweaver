#!/usr/bin/env node
'use strict';
/**
 * What recording freeze profiles costs (bw-axfv, docs/design/delivery-metrics.md "Freeze profiles"):
 *
 *   node scripts/metrics/freezeProfileCost.js [rounds=3] [seconds=10]
 *
 * Runs the same synthetic host workload (about 1 ms of JSON work a turn, one turn after another on setImmediate)
 * with the V8 sampling profiler off and on at src/metrics/freezeProfiler.ts's interval, alternating `rounds` times,
 * and prints the event-loop delay p50, p99 and max (ms, `perf_hooks.monitorEventLoopDelay`) and the turns completed
 * per second for each. The profiler is the one src/metrics/freezeProfiler.ts runs: `Profiler.start` on an in-process
 * `inspector.Session`, restarted every 10 s.
 */
const inspector = require('node:inspector');
const { monitorEventLoopDelay } = require('node:perf_hooks');

const INTERVAL_US = 1000;
const SEGMENT_MS = 10000;
const rounds = Number(process.argv[2] ?? 3);
const seconds = Number(process.argv[3] ?? 10);

const payload = { id: 1, rows: Array.from({ length: 200 }, (_, i) => ({ i, name: `bead-${i}`, labels: ['a', 'b', 'c'] })) };
const turn = () => JSON.parse(JSON.stringify(payload)).rows.length;

function runOnce(profile) {
  return new Promise((resolve) => {
    const session = new inspector.Session();
    let segment;
    const post = (m, p) => new Promise((r) => session.post(m, p, (e, res) => r(res)));
    const start = async () => {
      if (!profile) return;
      session.connect();
      await post('Profiler.enable');
      await post('Profiler.setSamplingInterval', { interval: INTERVAL_US });
      await post('Profiler.start');
      segment = setInterval(async () => {
        await post('Profiler.stop');
        await post('Profiler.start');
      }, SEGMENT_MS);
    };
    start().then(() => {
      const h = monitorEventLoopDelay({ resolution: 10 });
      h.enable();
      let turns = 0;
      const t0 = Date.now();
      const tick = () => {
        turn();
        turns++;
        // setImmediate, not a timer: on Windows an active profiler also raises the system timer resolution, which would show up as a faster loop.
        if (Date.now() - t0 < seconds * 1000) setImmediate(tick);
        else {
          h.disable();
          clearInterval(segment);
          if (profile) session.disconnect();
          resolve({ p50: h.percentile(50) / 1e6, p99: h.percentile(99) / 1e6, max: h.max / 1e6, perSecond: turns / seconds });
        }
      };
      tick();
    });
  });
}

(async () => {
  const runs = { off: [], on: [] };
  for (let i = 0; i < rounds; i++) {
    runs.off.push(await runOnce(false));
    runs.on.push(await runOnce(true));
  }
  const mean = (xs, k) => xs.reduce((a, r) => a + r[k], 0) / xs.length;
  console.log(`freeze-profile cost: ${rounds} round(s) of ${seconds} s each, sampling every ${INTERVAL_US} us`);
  for (const mode of ['off', 'on']) {
    const rs = runs[mode];
    console.log(
      `  recording ${mode.padEnd(3)}: p50 ${mean(rs, 'p50').toFixed(2)} ms, p99 ${mean(rs, 'p99').toFixed(2)} ms, max ${mean(rs, 'max').toFixed(1)} ms, ${mean(rs, 'perSecond').toFixed(0)} turns/s` +
        `   (p99 per round: ${rs.map((r) => r.p99.toFixed(2)).join(', ')})`
    );
  }
})();
