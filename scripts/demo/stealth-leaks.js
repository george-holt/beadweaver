'use strict';
/*
 * What a teammate must never see (bw-dfsv.8, docs/design/stealth.md): the Stealth demo captures the teammate's views of
 * the repo (git status, git ls-remote origin, git log origin/main, the pull request's title, body and branch) and fails
 * if any of them carries a trace of Beads: a .beads path, a refs/dolt ref, a bead/ branch or the bead's id.
 */

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The patterns, each with what it names in the report. The bead id is added per run. */
const TRACES = [
  [/(?:^|[\s/"'])\.beads(?:[\s/"']|$)/m, 'a .beads path'],
  [/refs\/dolt\b/, 'a refs/dolt ref'],
  [/(?:^|[\s/"'])bead\//m, 'a bead/ branch'],
];

/** One sentence per trace, `<view>: <what> (<the line>)`, in a stable order. `views` = { status, lsRemote, log, pr: { title, body, branch } }. */
function findTeammateLeaks(views, beadId) {
  const idRe = beadId ? new RegExp(`(?<![A-Za-z0-9-])${escapeRe(beadId)}(?![A-Za-z0-9-])`, 'i') : undefined;
  const flat = [
    ['status', views.status],
    ['lsRemote', views.lsRemote],
    ['log', views.log],
    ...(views.tree === undefined ? [] : [['tree', views.tree]]),
    ['pr.title', views.pr?.title],
    ['pr.body', views.pr?.body],
    ['pr.branch', views.pr?.branch],
  ];
  const leaks = [];
  for (const [name, text] of flat) {
    if (typeof text !== 'string') {
      leaks.push(`${name}: the view was not captured`);
      continue;
    }
    for (const line of text.split(/\r?\n/)) {
      for (const [re, what] of TRACES) {
        if (re.test(line)) leaks.push(`${name}: ${what} (${line.trim()})`);
      }
      if (idRe && idRe.test(line)) leaks.push(`${name}: the bead id ${beadId} (${line.trim()})`);
    }
  }
  return leaks;
}

/** Throws listing every leak; returns when the views are clean. */
function assertTeammateViewsClean(views, beadId) {
  const leaks = findTeammateLeaks(views, beadId);
  if (leaks.length > 0) {
    throw new Error(`a teammate would see a trace of Beads:\n${leaks.map((l) => `  ${l}`).join('\n')}`);
  }
}

module.exports = { findTeammateLeaks, assertTeammateViewsClean };
