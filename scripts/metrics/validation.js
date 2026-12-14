'use strict';
/**
 * The validation report (bw-tfwx.15, docs/design/delivery-metrics.md "Validation report"): what the validation loop costs and
 * what it catches, beside the failures and efficiency reports.
 *
 *   node scripts/metrics/report.js --validation [repo] [--since <iso>]
 *
 * Reads three things, all already kept, and writes nothing:
 * - the bead journal's `validation` events (src/dispatch/validateRequest.ts): an agent's requests, whether a kept result
 *   answered one (`reused`), its `durationMs`, the `causes` of a failure and the loop's `stop` events;
 * - the run records Beadweaver keeps under `<git-common-dir>/beadweaver/runs/`: a validation a gate run (`requestedBy`
 *   `verify`, `queue`, ...), with its start and end. An agent's own runs are in the journal and are left out here, so no run
 *   is counted twice;
 * - the bead rows: `handoff_at`, `closed_at`, `merged_commit` and a red-main bead's `culprit_bead`.
 *
 * Definitions. A request is a `result` event that was served (`passed`, `failed`, `stopped`); a refused or unavailable one is
 * not. Who asked: `agent` for the journal, else the run record's `requestedBy`. Reuse share: the agent's requests a kept result
 * answered / every request; a gate's reuse is not recorded, so it is not in the numerator. Minutes: the journal's `durationMs`
 * plus each gate run's end minus start. Caught: a failed run that really ran (not reused). An optional request is an agent's
 * request for a validation that no gate run covered on the same bead; it found nothing when it passed. A period with no
 * requests prints "no validation requests", never a table of zeros.
 */
const fs = require('node:fs');

const EVENT_PREFIX = 'bw-event ';
const NONE = 'no validation requests\n';
const MIN = 60000;
const HOUR = 3600000;

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
function median(xs) {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const inPeriod = (iso, sinceMs) => Number.isNaN(sinceMs) || (iso && Date.parse(iso) >= sinceMs);

/** A bead's journal comments -> its `validation` events (a comment that is not one, or does not parse, is skipped). */
function validationEvents(texts) {
  const out = [];
  for (const t of texts || []) {
    if (typeof t !== 'string' || !t.startsWith(EVENT_PREFIX)) continue;
    try {
      const e = JSON.parse(t.slice(EVENT_PREFIX.length));
      if (e && e.kind === 'validation' && typeof e.validation === 'string' && typeof e.at === 'string') out.push(e);
    } catch {
      /* a torn line */
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

const served = (e) => e.edge === 'result' && (e.state === 'passed' || e.state === 'failed' || e.state === 'stopped');
const ranFailed = (e) => e.state === 'failed' && e.reused !== true;
const runMinutes = (r) => (r.endedAt && r.startedAt ? Math.max(0, Date.parse(r.endedAt) - Date.parse(r.startedAt)) / MIN : 0);

/** The report's numbers for `{beads, comments: {id: [text]}, runs: [run record], since}`. */
function validationReport({ beads = [], comments = {}, runs = [], since } = {}) {
  const sinceMs = since ? Date.parse(since) : NaN;
  const byValidation = new Map();
  const row = (name) => {
    if (!byValidation.has(name)) byValidation.set(name, { validation: name, asked: {}, requests: 0, reused: 0, minutes: 0, caught: 0, optionalNothing: 0 });
    return byValidation.get(name);
  };
  const landedIds = new Set(beads.filter((b) => b.status === 'closed' && b.closed_at && b.metadata && b.metadata.merged_commit).map((b) => b.id));
  const beadMinutes = new Map();
  const addMinutes = (beadIds, m) => {
    for (const id of beadIds) beadMinutes.set(id, (beadMinutes.get(id) || 0) + m);
  };
  const ask = (v, who) => {
    v.asked[who] = (v.asked[who] || 0) + 1;
    v.requests += 1;
  };

  // gate runs: which (bead, validation) pairs a gate covered, so an agent's ask for one of them was not optional
  const gateRuns = runs.filter((r) => r && r.validation && r.requestedBy && r.requestedBy !== 'agent' && inPeriod(r.startedAt, sinceMs));
  const covered = new Set(gateRuns.flatMap((r) => (r.beads || []).map((b) => `${b}\t${r.validation}`)));
  for (const r of gateRuns) {
    const v = row(r.validation);
    ask(v, r.requestedBy);
    const m = runMinutes(r);
    v.minutes += m;
    addMinutes(r.beads || [], m);
    if (r.state === 'failed') v.caught += 1;
  }

  const causeBeads = new Map();
  const stops = new Map();
  for (const [beadId, texts] of Object.entries(comments)) {
    for (const e of validationEvents(texts).filter((x) => inPeriod(x.at, sinceMs))) {
      if (e.edge === 'stop' && e.stop) {
        const s = stops.get(e.stop) || { stop: e.stop, count: 0, beadIds: new Set() };
        s.count += 1;
        s.beadIds.add(beadId);
        stops.set(e.stop, s);
        continue;
      }
      if (!served(e)) continue;
      const v = row(e.validation);
      ask(v, 'agent');
      if (e.reused === true) {
        v.reused += 1;
        continue;
      }
      const m = (Number(e.durationMs) || 0) / MIN;
      v.minutes += m;
      addMinutes([beadId], m);
      if (ranFailed(e)) {
        v.caught += 1;
        for (const c of e.causes || []) {
          if (!causeBeads.has(c)) causeBeads.set(c, new Set());
          causeBeads.get(c).add(beadId);
        }
      } else if (e.state === 'passed' && !covered.has(`${beadId}\t${e.validation}`)) {
        v.optionalNothing += 1;
      }
    }
  }

  const landed = beads.filter((b) => landedIds.has(b.id) && inPeriod(b.closed_at, sinceMs));
  const handoffToMerged = landed
    .filter((b) => b.metadata.handoff_at && !Number.isNaN(Date.parse(b.metadata.handoff_at)))
    .map((b) => (Date.parse(b.closed_at) - Date.parse(b.metadata.handoff_at)) / HOUR)
    .filter((h) => h >= 0);
  const landedMinutes = sum(landed.map((b) => beadMinutes.get(b.id) || 0));
  const reachedTarget = beads.filter((b) => b.metadata && b.metadata.culprit_bead && landedIds.has(b.metadata.culprit_bead)).length;

  return {
    validations: [...byValidation.values()].sort((a, b) => a.validation.localeCompare(b.validation)),
    landed: landed.length,
    handoffToMergedHours: median(handoffToMerged),
    minutesPerLanded: landed.length ? landedMinutes / landed.length : null,
    reachedTarget,
    causes: [...causeBeads.entries()].map(([cause, ids]) => ({ cause, beads: ids.size })).sort((a, b) => b.beads - a.beads || a.cause.localeCompare(b.cause)),
    stops: [...stops.values()].map((s) => ({ stop: s.stop, count: s.count, beads: s.beadIds.size })).sort((a, b) => a.stop.localeCompare(b.stop)),
  };
}

function table(columns, rows) {
  const width = columns.map((c, i) => Math.max(c.length, ...rows.map((r) => r[i].length)));
  const line = (cells) => cells.map((c, i) => c.padEnd(width[i])).join('  ').trimEnd();
  return [line(columns), ...rows.map(line)].join('\n') + '\n';
}

function renderValidation(r) {
  if (!r.validations.length) return NONE;
  const pct = (n, d) => `${Math.round((100 * n) / d)}%`;
  const rows = r.validations.map((v) => [
    v.validation,
    Object.keys(v.asked).sort().map((k) => `${k}:${v.asked[k]}`).join(' '),
    pct(v.reused, v.requests),
    v.minutes.toFixed(1),
    String(v.caught),
    String(v.optionalNothing),
  ]);
  const out = [table(['validation', 'asked', 'reused', 'minutes', 'caught', 'optional found nothing'], rows)];
  out.push(
    [
      `handoff to merged (median): ${r.handoffToMergedHours === null ? 'no data' : `${r.handoffToMergedHours.toFixed(1)} h`} over ${r.landed} landed bead(s)`,
      `validation minutes per landed bead: ${r.minutesPerLanded === null ? 'no data' : r.minutesPerLanded.toFixed(1)}`,
      `failures that reached the target after merge: ${r.reachedTarget}`,
    ].join('\n') + '\n',
  );
  out.push(r.causes.length ? `failure causes, by beads hit\n${table(['beads hit', 'cause'], r.causes.map((c) => [`${c.beads} bead${c.beads === 1 ? '' : 's'}`, c.cause]))}` : 'failure causes: none\n');
  out.push(r.stops.length ? `loop stop reasons\n${table(['stop', 'count', 'beads'], r.stops.map((s) => [s.stop, String(s.count), String(s.beads)]))}` : 'loop stop reasons: none\n');
  out.push('reuse counts only an agent request a kept result answered; a gate run that reused a result is not recorded.\n');
  return out.join('\n');
}

/** A JSON file's value. */
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/**
 * `report.js --validation` with its arguments (`argv` includes `--validation`). `--beads-json`, `--comments-json` and
 * `--runs-json` read the three inputs from files instead of the repo's store and run records (the tests); `load(repo)` is the
 * real reader, passed in by report.js. Prints through `write`; returns the exit code.
 */
function runValidationCli(argv, write, load) {
  const opt = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const since = opt('--since');
  const beadsFile = opt('--beads-json');
  let data;
  if (beadsFile) {
    const commentsFile = opt('--comments-json');
    const runsFile = opt('--runs-json');
    data = { beads: readJson(beadsFile), comments: commentsFile ? readJson(commentsFile) : {}, runs: runsFile ? readJson(runsFile) : [] };
  } else {
    const next = argv[argv.indexOf('--validation') + 1];
    data = load(next && !next.startsWith('--') ? next : undefined);
  }
  write(renderValidation(validationReport({ ...data, ...(since ? { since } : {}) })));
  return 0;
}

module.exports = { validationEvents, validationReport, renderValidation, runValidationCli };
