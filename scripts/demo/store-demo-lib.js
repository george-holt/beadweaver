'use strict';

/*
 * The pure parts of `npm run demo:store` (bw-ejdw, epic bw-kxaq): turning measured figures into the walkthrough the
 * user reads. No I/O here, so scripts/demo/store-demo-lib.test.js can pin it. Rule (AC2): a figure is never printed
 * without the command that produced it, so a row without one is refused rather than rendered.
 */

const fmt = (v, digits = 1) => (v === null || v === undefined || Number.isNaN(v) ? 'unknown' : Number(v).toFixed(digits));

/** One line for a backup push: what happened, and in how long. `p` is `{ok, detail, seconds}`. */
function pushLine(p) {
  if (!p) return 'not run';
  return `${p.ok ? 'succeeded' : 'FAILED'}${p.seconds === null || p.seconds === undefined ? '' : ` in ${fmt(p.seconds)} s`}${p.detail ? ` (${p.detail})` : ''}`;
}

/** What the autopush hook last recorded for the live store (kit/hooks/bd-dolt-autopush.js writes `dolt-push-<key>.json`). */
function pushStateOf(state) {
  if (!state) return { ok: false, seconds: null, detail: 'no autopush state recorded' };
  if (state.last_result === 'error') return { ok: false, seconds: null, detail: `last automatic push failed: ${String(state.last_error || '(not recorded)').split('\n')[0]}` };
  return { ok: true, seconds: null, detail: `last automatic push succeeded at ${state.last_success_at || 'an unknown time'}` };
}

/**
 * The rows of the figures table. `f` is `{before, after}`, each `{storeSizeMb, commits, fsckSeconds, push, writes}`
 * plus `commands` (the same keys, each the command that produced that figure).
 */
function figureRows(f) {
  const rows = [
    ['Commits in the store', fmt(f.before.commits, 0), f.before.commands.commits, fmt(f.after.commits, 0), f.after.commands.commits],
    ['Store size on disk (MB)', fmt(f.before.storeSizeMb), f.before.commands.size, fmt(f.after.storeSizeMb), f.after.commands.size],
    ['Integrity-check seconds', fmt(f.before.fsckSeconds), f.before.commands.fsck, fmt(f.after.fsckSeconds), f.after.commands.fsck],
    ['Backup push', pushLine(f.before.push), f.before.commands.push, pushLine(f.after.push), f.after.commands.push],
    ['bd writes per landed bead', fmt(f.before.writes, 0), f.before.commands.writes, fmt(f.after.writes, 0), f.after.commands.writes],
  ];
  for (const r of rows) {
    if (!r[2] || !r[4]) throw new Error(`the figure "${r[0]}" has no command naming how it was produced`);
  }
  return rows;
}

const cell = (s) => String(s).replace(/\|/g, '\\|');
const code = (s) => '`' + String(s).replace(/`/g, "'") + '`';

/** The figures as a markdown table: figure, before, its command, after, its command. */
function figuresTable(f) {
  const lines = ['| Figure | Before | Command | After | Command |', '|---|---|---|---|---|'];
  for (const [name, b, bc, a, ac] of figureRows(f)) lines.push(`| ${cell(name)} | ${cell(b)} | ${cell(code(bc))} | ${cell(a)} | ${cell(code(ac))} |`);
  return lines.join('\n');
}

/** The whole walkthrough. `x` is `{date, liveDir, figures, conversionReport, timeline: {bead, rows, shot}, notes: []}`. */
function walkthrough(x) {
  const t = x.timeline;
  return `# Demo: an aged store behaves like a new one (bw-ejdw)

Reproduce: \`npm run demo:store\` (generated ${x.date}).

**The problem this epic solves (bw-kxaq):** a project run for weeks made its bead store grow to gigabytes of history, so the
integrity check before the backup push timed out, the backup stopped being updated, and every write got slower. After the
conversion the same project behaves like a new one: the store holds the current work, the journal holds what happened,
and the backup push succeeds.

## 1. The figures, before and after

Every figure below names the command that produced it. **Before** is this repo's live store (\`${x.liveDir}\`), read
only. **After** is a scratch copy of the same project converted by \`scripts/store/convert.js --rehearse\`: the live
store itself is converted by the user, not by this demo (store guard; no push from a session).

${figuresTable(x.figures)}

${x.notes.map((n) => `- ${n}`).join('\n')}

## 2. The conversion, as it reported itself

Printed by \`node scripts/store/convert.js --rehearse <scratch copy>\` on the scratch copy of the live project:

\`\`\`
${x.conversionReport.trim()}
\`\`\`

Zero differences means every bead, date, label, dependency and comment in the old export is in the new one, apart from the
keys the data-placement table moved to the journal (docs/design/data-placement.md).

## 3. A bead that predates the conversion

\`${t.bead}\` was created and worked **before** the conversion, with ${t.eventCount} events in its comment history and a
rating, a note and two measurements stored on the bead. The demo then ran \`node scripts/store/convert.js --rehearse\`
on its workspace, opened VS Code on the converted store, and opened the bead panel. Its Timeline (${t.rows} rows) is
drawn from the ${t.eventCount} comment events that came through the re-import; each of the demo's phases and steps is there
(its events are stamped three weeks back; the comments' own dates are the demo run's, because the demo wrote them just
now).

![The bead panel's Timeline for a bead that predates the conversion](screenshots/01-old-bead-timeline.png)

The values the conversion moved off the bead, read back after it (\`measurementsOf\` in kit/hooks/lib/journal-reader.js, and
\`bd show ${t.bead} --json\`): ${t.moved}. The panel does not display these four values, so they are shown here, not in the
screenshot.
`;
}

module.exports = { fmt, pushLine, pushStateOf, figureRows, figuresTable, walkthrough };
