#!/usr/bin/env node
'use strict';
/**
 * Thresholds and breaches (bw-bfgh, epic bw-zttx): alerts stay off until
 * scripts/metrics/thresholds.json (checked in, so a threshold change is a reviewable diff) names at
 * least one threshold -- it starts empty, so a fresh checkout never alerts on an unset baseline.
 *
 * A threshold is keyed by a metric's frame key (scripts/metrics/frame.js rows, e.g. "ai.land_rate")
 * and carries `min` and/or `max`: {"ai.land_rate": {"min": 70, "reason": "..."}}. `reason` is for the
 * human reading the diff; this module never prints it.
 *
 * A metric with no value for the window it is checked against (a data gap -- too little data, or
 * none yet) is neither a pass nor a breach: it prints the gap instead of being silently counted ok.
 *
 * Breaches print first, then gaps, then passes, so a regression is the first thing read. When
 * thresholds are configured, `~/.beadweaver/metrics/breaches.json` (or `BEADWEAVER_HOME`'s) is
 * written every run -- even an empty breach list -- with an `as_of` time the session-start hook and
 * the status bar (bw-bgxc, bw-mqwq) use to show the file's age. Alerts off writes no file at all:
 * nothing to warn about with no threshold set is different from "checked, found nothing."
 */
const fs = require('node:fs');
const path = require('node:path');
const { defaultHome } = require('./frame.js');

const THRESHOLDS_FILE = path.join(__dirname, 'thresholds.json');

/** thresholds.json (or `file`), parsed: `{}` when missing, empty, or not a plain object -- alerts
 * stay off rather than throwing on a malformed checked-in file. */
function loadThresholds(file = THRESHOLDS_FILE) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return {};
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {};
  }
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
}

/** 'breach' | 'gap' (no value for this window) | 'ok'. */
function verdictOf(threshold, value) {
  if (value === null || value === undefined) return 'gap';
  if (typeof threshold.min === 'number' && value < threshold.min) return 'breach';
  if (typeof threshold.max === 'number' && value > threshold.max) return 'breach';
  return 'ok';
}

/** Every metric (of `metrics`, each `{key, label, window, value, gap?}`) that has a configured
 * threshold, evaluated against it: `{key, label, window, value, threshold, verdict, gap}`. A metric
 * with no configured threshold is left out -- this module only ever speaks about metrics a human
 * chose to alert on. */
function evaluate(thresholds, metrics) {
  const out = [];
  for (const m of metrics || []) {
    const threshold = thresholds[m.key];
    if (!threshold) continue;
    const verdict = verdictOf(threshold, m.value);
    out.push({
      key: m.key,
      label: m.label || m.key,
      window: m.window,
      value: m.value,
      threshold,
      verdict,
      gap: verdict === 'gap' ? m.gap || 'no data for this window' : null,
      ...(m.cause ? { cause: m.cause } : {}),
    });
  }
  return out;
}

const boundText = (t) => (typeof t.min === 'number' ? `>= ${t.min}` : `<= ${t.max}`);

function verdictLine(v) {
  if (v.verdict === 'gap') return `${v.label} (${v.window}): gap -- ${v.gap} (threshold ${boundText(v.threshold)})`;
  if (v.verdict === 'breach') return `${v.label} (${v.window}): BREACH ${v.value} (threshold ${boundText(v.threshold)})${v.cause ? `, caused by ${v.cause}` : ''}`;
  return `${v.label} (${v.window}): ok ${v.value} (threshold ${boundText(v.threshold)})`;
}

const VERDICT_ORDER = { breach: 0, gap: 1, ok: 2 };

/** The alerts section text, plus the breaches to persist, given the loaded `thresholds`, this run's
 * `metrics` and how many weeks are collected so far (for the baseline message). `breaches` is `null`
 * when alerts are off (`thresholds` is empty) -- the caller must then write no breaches file at all;
 * otherwise it is an array (possibly empty) ready for `writeBreaches`. */
function alertsReport(thresholds, metrics, { weeksCollected = 0 } = {}) {
  if (Object.keys(thresholds || {}).length === 0) {
    const weeks = `${weeksCollected} week${weeksCollected === 1 ? '' : 's'} collected`;
    return { text: `alerts off: baseline (${weeks})\n`, breaches: null };
  }
  const verdicts = evaluate(thresholds, metrics).sort((a, b) => VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict]);
  const text = (verdicts.length ? verdicts.map(verdictLine).join('\n') : 'no thresholds matched this run\'s metrics') + '\n';
  const breaches = verdicts.filter((v) => v.verdict === 'breach').map((v) => ({ metric: v.key, value: v.value, threshold: v.threshold, ...(v.cause ? { cause: v.cause } : {}) }));
  return { text, breaches };
}

function breachesPath(home) {
  return path.join(home, 'metrics', 'breaches.json');
}

/** Writes `~/.beadweaver/metrics/breaches.json` (or `home`'s): `{as_of, breaches}`. Called only when
 * `alertsReport`'s `breaches` is non-null -- an empty array is still written, so the status bar can
 * tell "checked, nothing breached" from "never checked." */
function writeBreaches(home, asOf, breaches) {
  const file = breachesPath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ as_of: asOf, breaches: breaches || [] }, null, 2) + '\n');
  return file;
}

if (require.main === module) {
  const thresholds = loadThresholds();
  const { text } = alertsReport(thresholds, [], { weeksCollected: 0 });
  console.log(text);
}

module.exports = {
  THRESHOLDS_FILE,
  loadThresholds,
  evaluate,
  verdictOf,
  alertsReport,
  breachesPath,
  writeBreaches,
  defaultHome,
};
