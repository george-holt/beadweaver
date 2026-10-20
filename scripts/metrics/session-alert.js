#!/usr/bin/env node
'use strict';
/**
 * SessionStart hook (bw-bgxc, epic bw-zttx): prints active breaches from
 * `<home>/metrics/breaches.json` (scripts/metrics/alerts.js, bw-bfgh) and each one's age, so a
 * regression surfaces the moment a session starts instead of waiting for the next `npm run metrics`.
 * Prints nothing when the file is missing, unreadable, malformed, or holds no breaches -- "never
 * checked" and "checked, found nothing" both mean silence here, same as the status bar (bw-mqwq).
 * Never fails session start: every error is swallowed and the process exits 0 regardless.
 */
const fs = require('node:fs');
const { defaultHome, breachesPath } = require('./alerts.js');

/** `asOf` (an ISO string) worded relative to `now` -- "just now", "N minute(s) ago", "N hour(s) ago",
 * "N day(s) ago". `null` for an unparseable `asOf`, so the caller can omit the age rather than print
 * "NaN minutes ago". */
function ageWords(asOf, now = Date.now()) {
  const t = Date.parse(asOf);
  if (Number.isNaN(t)) return null;
  const mins = Math.floor(Math.max(0, now - t) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

const boundText = (t) => (t && typeof t.min === 'number' ? `>= ${t.min}` : t && typeof t.max === 'number' ? `<= ${t.max}` : '');

/** The lines to print for a parsed breaches.json (`{as_of, breaches}`), or `[]` for nothing to print --
 * no breaches, or a shape too malformed to read as one. */
function breachLines(data, now = Date.now()) {
  if (!data || !Array.isArray(data.breaches) || data.breaches.length === 0) return [];
  const age = ageWords(data.as_of, now);
  const suffix = age ? ` (${age})` : '';
  return data.breaches.map((b) => `BREACH ${b.metric}: ${b.value} (threshold ${boundText(b.threshold)})${suffix}`);
}

/** Active breach lines for `home` (default `defaultHome()`) as of `now` -- `[]` for a missing file, a
 * read error, malformed JSON, or no breaches. Never throws. */
function activeBreachLines(home = defaultHome(), now = Date.now()) {
  let text;
  try {
    text = fs.readFileSync(breachesPath(home), 'utf8');
  } catch {
    return [];
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  try {
    return breachLines(data, now);
  } catch {
    return [];
  }
}

/** Prints the active breach lines for `home`, swallowing every error so a broken metrics file never
 * blocks session start. */
function run(home, now) {
  try {
    for (const line of activeBreachLines(home, now)) console.log(line);
  } catch {
    /* never fail session start */
  }
}

if (require.main === module) {
  run();
  process.exitCode = 0;
}

module.exports = { ageWords, breachLines, activeBreachLines, run };
