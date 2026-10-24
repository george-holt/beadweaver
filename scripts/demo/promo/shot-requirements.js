'use strict';

/*
 * The events.json each promo shot's beat needs (bw-vzhd.13 AC 1, as revised by bw-vzhd.22), in one place: the dry
 * run's own assertion (src/test/demo/promoShot*.demo.ts calls assertShotEvents after `finish`) and capture-all.js's
 * check of a recorded take (bw-vzhd.14) both read it, so the take is held to exactly what the dry run asserts.
 *
 * `events` is events.json's array ({ t, kind, beadId }), already limited to the shot's own beads (capture-and-export.js
 * `finish`'s `ids`). Each requirement returns the failures it finds; none means the shot's events are what it needs.
 */

/** Shot 3's batch size: shot3.js seeds this many beads unless given --count (20 until 2026-10-22; six read as a batch). */
const SHOT3_COUNT = 6;

function byBead(events) {
  const beads = new Map();
  for (const e of events) {
    if (!beads.has(e.beadId)) beads.set(e.beadId, []);
    beads.get(e.beadId).push(e.kind);
  }
  return beads;
}

/** Every bead in `events` (at least one) has each of `kinds`. */
function everyBeadHas(events, kinds) {
  const beads = byBead(events);
  if (beads.size === 0) return [`expected a ${kinds[0]} event; got no events`];
  const failures = [];
  for (const [id, seen] of beads) {
    for (const kind of kinds) if (!seen.includes(kind)) failures.push(`expected a ${kind} event for ${id}; got ${JSON.stringify(seen)}`);
  }
  return failures;
}

/** No bead in `events` has a merged event. */
function noneMerged(events, why) {
  return events.filter((e) => e.kind === 'merged').map((e) => `${e.beadId} must not merge in this shot: ${why}`);
}

/** In every bead, `first` happens before `then` (the last `then` when `last` is set). */
function inOrder(events, first, then, { last = false } = {}) {
  const failures = [];
  for (const [id, seen] of byBead(events)) {
    const a = seen.indexOf(first);
    const b = last ? seen.lastIndexOf(then) : seen.indexOf(then);
    if (a !== -1 && b !== -1 && a > b) failures.push(`${id}: ${first} comes before ${then}`);
  }
  return failures;
}

const REQUIREMENTS = {
  // Dispatch into a hidden terminal, stopping at Ready to merge.
  2: (events) => [
    ...everyBeadHas(events, ['dispatched', 'running', 'verify-pass']),
    ...inOrder(events, 'dispatched', 'verify-pass'),
    ...noneMerged(events, 'agents never merge'),
  ],
  // The batch, each landed through its decision screen.
  3: (events, { merged = SHOT3_COUNT } = {}) => {
    const got = events.filter((e) => e.kind === 'merged').length;
    return got >= merged ? [] : [`expected >= ${merged} merged events; got ${got}`];
  },
  // The ask, answered, then Ready to merge.
  4: (events) => everyBeadHas(events, ['dispatched', 'running', 'verify-pass']),
  // One bead conflicts on landing, its own session fixes it, the fix is verified again, and it merges (bw-eptd.8).
  5: (events) => {
    const beads = [...byBead(events)];
    const fixed = ([, seen]) => {
      const conflict = seen.indexOf('conflict');
      const verified = seen.indexOf('verify-pass', conflict);
      return conflict !== -1 && verified !== -1 && seen.indexOf('merged', verified) !== -1;
    };
    if (beads.some(fixed)) return [];
    return [`expected one bead with conflict, then verify-pass, then merged events; got ${JSON.stringify(Object.fromEntries(beads))}`];
  },
  // The decision screen's Merge, after verify. Verify happens before a recorded take starts (getting to Ready to merge
  // is shot 2's footage), so events.json need not hold verify-pass; the dry run asserts "Verified" on the decision
  // screen instead. Any verify-pass it does hold comes before the merge.
  7: (events) => [...everyBeadHas(events, ['merged']), ...inOrder(events, 'verify-pass', 'merged', { last: true })],
  // The guard's denial; the bead never lands.
  8: (events) => [...everyBeadHas(events, ['dispatched']), ...noneMerged(events, 'the guard denied it')],
};

/** Events per kind, e.g. `{ dispatched: 1, merged: 20 }`. */
function countKinds(events) {
  const counts = {};
  for (const e of events) counts[e.kind] = (counts[e.kind] ?? 0) + 1;
  return counts;
}

/** `{ ok, counts, failures }` for shot `shot`'s events. `opts.merged` is shot 3's expected count. */
function checkShotEvents(shot, events, opts = {}) {
  const req = REQUIREMENTS[shot];
  if (!req) throw new Error(`no event requirements for shot ${shot}`);
  const failures = req(events, opts);
  return { ok: failures.length === 0, counts: countKinds(events), failures };
}

/** For the dry runs: throws naming every failure, else returns the counts. */
function assertShotEvents(shot, events, opts) {
  const r = checkShotEvents(shot, events, opts);
  if (!r.ok) throw new Error(`shot ${shot} events: ${r.failures.join('; ')}`);
  return r.counts;
}

module.exports = { checkShotEvents, assertShotEvents, countKinds, SHOT3_COUNT };
