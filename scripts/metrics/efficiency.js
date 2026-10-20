#!/usr/bin/env node
'use strict';
/**
 * Efficiency measures (bw-jbnb.10, epic bw-jbnb): did the reliability work help?
 *
 *   node scripts/metrics/report.js --efficiency [repo] [--all]
 *
 * Built on failures.js's ledger (episodes, spend source, attribution), per ISO week and per bead
 * type (`issue_type`), over work beads only -- spikes (issue_type or label `spike`) and decision
 * beads are reported apart, since spend that buys an answer rather than a change is not waste;
 * epics too, since a container has no sessions of its own.
 *
 * - Waste share: spend on sessions whose work never landed / total spend. A session never landed
 *   when it was charged to a failure episode (the attempt that failed), or its bead closed without
 *   landing (close_reason says abandoned, won't do, duplicate, superseded, obsolete). An open
 *   bead's unfailed sessions are pending: in the total, not waste. Week = the session's end.
 * - Unit cost: per landed bead (week of closed_at), its whole spend over every session -- median and
 *   p90, each with a 1000-sample bootstrap 95% interval. A landed bead with no spend data is a gap.
 * - Value-weighted output: landed beads weighted by priority (P0 5 .. P4 1) as set at creation:
 *   `priority_at_creation` metadata when the bead carries it, else its current priority, and the
 *   row says how many used the current one (bd keeps no creation-time priority of its own).
 * - Human attention per landed bead: take-over, answer, merge and set-aside verb events.
 * - Interventions (scripts/metrics/interventions.json, checked in) are marked on the week they fall in.
 *
 * Each row counts its beads by spend source (t = transcripts, u = dispatch_usage, - = none).
 * Medians, not means: one bead was 53% of the 2026-10-20 audit's spend.
 */
const fs = require('node:fs');
const path = require('node:path');
const frame = require('./frame.js');
const { ledger, isLanded, median, quantile, bootstrapCI, usd, ci, SOURCES } = require('./failures.js');

const INTERVENTIONS_FILE = path.join(__dirname, 'interventions.json');
const PRIORITY_WEIGHT = { 0: 5, 1: 4, 2: 3, 3: 2, 4: 1 };
const HUMAN_VERBS = ['take-over', 'answer', 'merge', 'set-aside'];
const NOT_LANDED = /abandon|won'?t (do|fix)|wontfix|not planned|duplicate|superseded|obsolete/i;
const DEFAULT_WEEKS = 8;
const MAX_TYPES = 8;

/** 'spike' | 'decision' | 'epic' | 'work'. An epic is a container (no sessions of its own), so
 * counting it as a landed bead would add a unit-cost gap and value for no work. */
function groupOf(bead) {
  if (bead.issue_type === 'decision') return 'decision';
  if (bead.issue_type === 'epic') return 'epic';
  if (bead.issue_type === 'spike' || (bead.labels || []).includes('spike')) return 'spike';
  return 'work';
}

/** Closed, and not closed as abandoned / won't do / duplicate. */
function isLandedWork(bead) {
  return isLanded(bead) && !NOT_LANDED.test(bead.close_reason || '');
}

function loadInterventions(file = INTERVENTIONS_FILE) {
  try {
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

const p90 = (xs) => quantile(xs, 0.9);
const sumOf = (xs) => xs.reduce((a, b) => a + b, 0);

function creationPriority(bead) {
  const set = Number((bead.metadata || {}).priority_at_creation);
  if (Number.isInteger(set) && set in PRIORITY_WEIGHT) return { p: set, current: false };
  return { p: Number(bead.priority), current: true };
}

/** The measures of one row from its spend slices ({cost, fate, beadId, sessionId}: a session's spend,
 * cut at failure episodes -- failures.js attribute) and landed ledger rows. */
function measures(sessions, landedRows, comments, beadSources) {
  const spend = sumOf(sessions.map((s) => s.cost));
  const wasted = sumOf(sessions.filter((s) => s.fate === 'wasted').map((s) => s.cost));
  const pending = sumOf(sessions.filter((s) => s.fate === 'pending').map((s) => s.cost));
  const unitCosts = landedRows.filter((r) => r.spend.total !== null).map((r) => r.spend.total);
  const attention = sumOf(
    landedRows.map((r) => (comments[r.bead.id] || []).filter((t) => {
      const m = /^bw-event (.*)$/s.exec(t);
      if (!m) return false;
      try {
        const e = JSON.parse(m[1]);
        return e.v === 1 && e.kind === 'verb' && HUMAN_VERBS.includes(e.name);
      } catch {
        return false;
      }
    }).length),
  );
  const prios = landedRows.map((r) => creationPriority(r.bead));
  const sources = Object.fromEntries(SOURCES.map((s) => [s, 0]));
  for (const src of beadSources.values()) sources[src]++;
  return {
    spend,
    wasted,
    pending,
    landedSpend: spend - wasted - pending,
    sessions: new Set(sessions.map((s) => `${s.beadId}\t${s.sessionId}`)).size,
    wasteShare: spend > 0 ? (100 * wasted) / spend : null,
    landed: landedRows.length,
    unitCosts,
    unitGaps: landedRows.length - unitCosts.length,
    unitMedian: median(unitCosts),
    unitMedianCI: bootstrapCI(unitCosts, median),
    unitP90: p90(unitCosts),
    unitP90CI: bootstrapCI(unitCosts, p90, { seed: 2 }),
    value: sumOf(prios.map((x) => PRIORITY_WEIGHT[x.p] || 0)),
    valueFromCurrent: prios.filter((x) => x.current).length,
    attention,
    attentionPerLanded: landedRows.length ? attention / landedRows.length : null,
    sources,
  };
}

function efficiencyReport(data, { interventions = loadInterventions() } = {}) {
  const comments = data.comments || {};
  const rows = ledger(data);
  const sessions = []; // work beads' spend slices: {beadId, sessionId, type, week, cost, fate, source}
  const apart = new Map();
  for (const r of rows) {
    const group = groupOf(r.bead);
    const landed = isLandedWork(r.bead);
    if (group !== 'work') {
      const a = apart.get(group) || { group, beads: 0, landed: 0, spend: 0, gaps: 0 };
      a.beads++;
      if (landed) a.landed++;
      if (r.spend.total === null) a.gaps++;
      else a.spend += r.spend.total;
      apart.set(group, a);
      continue;
    }
    for (const s of r.slices) {
      if (!s.at) continue;
      const fate = s.charged !== null || (isLanded(r.bead) && !landed) ? 'wasted' : landed ? 'landed' : 'pending';
      sessions.push({ beadId: r.bead.id, sessionId: s.sessionId, type: r.bead.issue_type || 'unknown', week: frame.isoWeek(s.at), cost: s.cost, fate, source: r.spend.source });
    }
  }
  const work = rows.filter((r) => groupOf(r.bead) === 'work');
  const landedRows = work.filter((r) => isLandedWork(r.bead));
  const sourceOf = new Map(work.map((r) => [r.bead.id, r.spend.source]));
  const beadSources = (ids) => new Map([...new Set(ids)].map((id) => [id, sourceOf.get(id)]));

  const marksOf = (week) => interventions.filter((i) => i && i.date && frame.isoWeek(`${i.date}T12:00:00Z`) === week).map((i) => i.bead);
  const weekKeys = new Set([...sessions.map((s) => s.week), ...landedRows.map((r) => frame.isoWeek(r.bead.closed_at)), ...interventions.filter((i) => i && i.date).map((i) => frame.isoWeek(`${i.date}T12:00:00Z`))]);
  const weeks = [...weekKeys].sort().map((week) => {
    const ss = sessions.filter((s) => s.week === week);
    const lr = landedRows.filter((r) => frame.isoWeek(r.bead.closed_at) === week);
    return { week, ...measures(ss, lr, comments, beadSources([...ss.map((s) => s.beadId), ...lr.map((r) => r.bead.id)])), marks: marksOf(week) };
  });

  const typeKeys = new Set(work.map((r) => r.bead.issue_type || 'unknown'));
  const types = [...typeKeys]
    .map((type) => {
      const ss = sessions.filter((s) => s.type === type);
      const lr = landedRows.filter((r) => (r.bead.issue_type || 'unknown') === type);
      return { type, ...measures(ss, lr, comments, beadSources([...ss.map((s) => s.beadId), ...lr.map((r) => r.bead.id)])) };
    })
    .filter((t) => t.sessions || t.landed)
    .sort((a, b) => b.spend - a.spend || a.type.localeCompare(b.type));

  const order = ['spike', 'decision', 'epic'];
  return { weeks, types, apart: [...apart.values()].sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group)), interventions };
}

// ---------------------------------------------------------------------------
// Rendering: one line per row, the frame's n < 5 rule for the waste share.
// ---------------------------------------------------------------------------

function wasteText(m) {
  if (m.wasteShare === null) return frame.NO_DATA;
  return frame.formatValue({ kind: 'percent', value: m.wasteShare, n: m.sessions, count: Number(m.wasted.toFixed(2)), of: Number(m.spend.toFixed(2)) }).replace(/^([\d.]+)\/([\d.]+)$/, '$$$1/$$$2');
}

function unitText(m) {
  if (m.unitMedian === null) return `unit ${frame.NO_DATA}`;
  if (m.unitCosts.length < frame.MIN_N_FOR_RATE) return `unit med ${usd(m.unitMedian)} p90 ${usd(m.unitP90)} (n<${frame.MIN_N_FOR_RATE})`;
  return `unit med ${usd(m.unitMedian)} ${ci(m.unitMedianCI)} p90 ${usd(m.unitP90)} ${ci(m.unitP90CI)}`;
}

function rowText(label, m) {
  const parts = [
    label,
    `spend ${usd(m.spend)}`,
    `waste ${wasteText(m)} (n=${m.sessions})`,
    `landed ${m.landed}`,
    unitText(m) + (m.unitGaps ? ` gap ${m.unitGaps}` : ''),
    `value ${m.value}${m.valueFromCurrent ? `*${m.valueFromCurrent}` : ''}`,
    `attn ${m.attentionPerLanded === null ? frame.NO_DATA : m.attentionPerLanded.toFixed(1)}`,
    `t${m.sources.transcripts} u${m.sources.dispatch_usage} -${m.sources.none}`,
  ];
  return parts.join('  ');
}

function renderEfficiency(r, { all = false } = {}) {
  const lines = ['efficiency by ISO week (work beads; spikes, decisions and epics apart)'];
  const shown = all ? r.weeks : r.weeks.slice(-DEFAULT_WEEKS);
  if (shown.length < r.weeks.length) lines.push(`  (${r.weeks.length - shown.length} earlier weeks hidden; --all shows them)`);
  for (const w of shown) lines.push(`  ${rowText(w.week, w)}${w.marks.length ? `  <- ${w.marks.join(', ')}` : ''}`);
  if (!r.weeks.length) lines.push(`  ${frame.NO_DATA}`);
  lines.push('by bead type, all weeks');
  const width = Math.max(4, ...r.types.map((t) => t.type.length));
  const types = all ? r.types : r.types.slice(0, MAX_TYPES);
  for (const t of types) lines.push(`  ${rowText(t.type.padEnd(width), t)}`);
  if (types.length < r.types.length) lines.push(`  (${r.types.length - types.length} more types with less spend; --all shows them)`);
  for (const a of r.apart) lines.push(`apart: ${a.group} ${a.beads} beads, ${a.landed} closed, spend ${usd(a.spend)}${a.gaps ? `, gap ${a.gaps} with no spend data` : ''}`);
  lines.push('  definition: waste = spend on sessions charged to a failure episode or on beads closed without landing,');
  lines.push('  over all work spend in the week the session ended (open beads count as pending, not waste). unit = a');
  lines.push('  landed bead\'s whole spend, by close week: median and p90 with 1000-sample bootstrap 95% intervals.');
  lines.push('  value = landed beads weighted P0 5 .. P4 1 at creation (*n: n used current priority, no creation record).');
  lines.push('  attn = take-over/answer/merge/set-aside verbs per landed bead. t/u/- = beads by spend source');
  lines.push('  (transcripts, dispatch_usage, none). <- = intervention (scripts/metrics/interventions.json) that week.');
  return lines.join('\n') + '\n';
}

module.exports = {
  PRIORITY_WEIGHT,
  HUMAN_VERBS,
  INTERVENTIONS_FILE,
  groupOf,
  isLandedWork,
  loadInterventions,
  efficiencyReport,
  renderEfficiency,
};
