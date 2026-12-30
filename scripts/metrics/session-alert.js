#!/usr/bin/env node
'use strict';
/**
 * SessionStart hook (bw-bgxc, epic bw-zttx): prints active breaches from
 * `<home>/metrics/breaches.json` (scripts/metrics/alerts.js, bw-bfgh) and each one's age, so a
 * regression surfaces the moment a session starts instead of waiting for the next `npm run metrics`.
 * Prints nothing when the file is missing, unreadable, malformed, or holds no breaches -- "never
 * checked" and "checked, found nothing" both mean silence here, same as the status bar (bw-mqwq).
 * Never fails session start: every error is swallowed and the process exits 0 regardless.
 *
 * On Windows it also says when the host collector has written no sample in 24 hours (bw-erfe): a
 * missing measurement is a gap, never a breach, so breaches.json alone stayed silent about it.
 */
const fs = require('node:fs');
const path = require('node:path');
const { defaultHome, breachesPath } = require('./alerts.js');

const SAMPLE_STALE_MS = 24 * 60 * 60 * 1000;
const TAIL_BYTES = 64 * 1024;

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

/** The `at` of the newest host sample under `home`, or null. Reads only the tail of the newest day
 * file: 14 days of samples are too much to read at every session start. */
function newestSampleAt(home) {
  const dir = path.join(home, 'metrics', 'host');
  let names;
  try {
    names = fs.readdirSync(dir).filter((n) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(n)).sort().reverse();
  } catch {
    return null;
  }
  for (const name of names) {
    let fd;
    try {
      fd = fs.openSync(path.join(dir, name), 'r');
      const size = fs.fstatSync(fd).size;
      const buf = Buffer.alloc(Math.min(size, TAIL_BYTES));
      const read = fs.readSync(fd, buf, 0, buf.length, size - buf.length);
      for (const line of buf.toString('utf8', 0, read).split('\n').reverse()) {
        try {
          const { at } = JSON.parse(line);
          if (!Number.isNaN(Date.parse(at))) return at;
        } catch {
          /* blank, torn, or cut by the tail */
        }
      }
    } catch {
      /* try the day before */
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
  return null;
}

/** One line when no host sample is younger than SAMPLE_STALE_MS, else `[]`; always `[]` off Windows,
 * where no collector runs. */
function hostSampleLines(home = defaultHome(), now = Date.now(), platform = process.platform) {
  if (platform !== 'win32') return [];
  const at = newestSampleAt(home);
  if (at && now - Date.parse(at) < SAMPLE_STALE_MS) return [];
  const last = at ? `last one ${ageWords(at, now)}` : 'none on record';
  return [`NO HOST SAMPLES in the last 24 hours (${last}): the Beadweaver extension collects them while a window on this repository is open`];
}

/** Prints the active breach lines for `home`, then the missing-samples line, swallowing every error
 * so a broken metrics file never blocks session start. */
function run(home, now, platform) {
  try {
    for (const line of activeBreachLines(home, now)) console.log(line);
    for (const line of hostSampleLines(home, now, platform)) console.log(line);
  } catch {
    /* never fail session start */
  }
}

if (require.main === module) {
  run();
  process.exitCode = 0;
}

module.exports = { ageWords, breachLines, activeBreachLines, hostSampleLines, run };
