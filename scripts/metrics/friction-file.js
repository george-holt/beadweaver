#!/usr/bin/env node
'use strict';
/**
 * File a bead per false-denial class, and verify each fix after it is installed (bw-vzgs.6, epic bw-vzgs).
 *
 *   node scripts/metrics/friction-file.js [<dir|file.jsonl>...] [--apply] [--home <dir>]
 *        [--days 14] [--min-denials 5] [--min-sessions 3]
 *
 * Reads denials through guards.js extractDenials() (default: every project dir under
 * ~/.claude/projects) and keys each false-verdict denial by its cluster key, `<guard>/<rule>`.
 * The beads it files carry that key as metadata `friction_class`, so the next run finds them.
 * For each class, in order:
 *   - a linked bead still open                      -> nothing to do ("open-bead")
 *   - a linked bead closed with a merged_commit the installed guard version contains
 *                                                   -> verify the fix: denials since install;
 *     under 7 days installed "verifying"; then none "fixed, verified", some "regressed" (a note is
 *     appended to that bead, once per installed version)
 *   - a linked bead closed with a merged_commit not installed yet -> "fix-not-installed"
 *   - otherwise, over threshold (default 5 denials or 3 sessions in 14 days) -> file a bug ("file")
 * Dry run by default: bd is only read. --apply writes.
 *
 * Bead text carries only counts, session counts, the rule id, kit versions, dates and a synthetic
 * shape -- never command or message text ("Friction data stays on this machine", bw-vzgs); a rule
 * id or kit version that is not a plain token is replaced with guards.js anonTag().
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { extractDenials, anonTag, defaultHome } = require('./guards.js');
const { generateId } = require('../../kit/hooks/lib/bead-id.js');

const DAY = 86400000;
const VERIFY_DAYS = 7;
const METADATA_KEY = 'friction_class';

/**
 * The guard version installed in this checkout, {version, installedAt} or null. Today the kit's
 * .claude/kit/VERSION (its mtime is the install time); when bw-jhhv moves the guards into the
 * plugin, only this function changes.
 */
function installedGuardVersion({ root = process.cwd() } = {}) {
  const file = path.join(root, '.claude', 'kit', 'VERSION');
  try {
    const version = fs.readFileSync(file, 'utf8').trim();
    if (!version) return null;
    return { version, installedAt: fs.statSync(file).mtimeMs };
  } catch {
    return null;
  }
}

/** A plain token (an id, a sha) passes; anything else is anonymised so no free text reaches a bead. */
function token(s) {
  return typeof s === 'string' && /^[\w.:-]{1,80}$/.test(s) ? s : anonTag(s);
}

/** guards.js clusterKey() with each part passed through token(): the key is bead metadata, so it is held to the same rule as bead text. */
function classKey(r) {
  return `${token(r.guard)}/${token(r.rule)}`;
}

/** False-verdict denials inside the last `days`, grouped by cluster key. */
function falseClasses(records, { now = Date.now(), days = 14 } = {}) {
  const since = now - days * DAY;
  const by = new Map();
  for (const r of records) {
    if (r.verdict !== 'false' || r.ts == null || r.ts < since || r.ts > now) continue;
    const key = classKey(r);
    const c = by.get(key) || { key, guard: r.guard, rule: r.rule, denials: 0, sessionIds: new Set(), kitVersions: new Set(), tools: new Set(), first: r.ts, last: r.ts };
    c.denials++;
    c.sessionIds.add(r.sessionId);
    if (r.kitVersion) c.kitVersions.add(r.kitVersion);
    if (r.toolName) c.tools.add(r.toolName);
    c.first = Math.min(c.first, r.ts);
    c.last = Math.max(c.last, r.ts);
    by.set(key, c);
  }
  return [...by.values()].map((c) => ({ ...c, sessions: c.sessionIds.size })).sort((a, b) => b.denials - a.denials || a.key.localeCompare(b.key));
}

/** False-verdict denials of one class at or after `since`. */
function countSince(records, key, since) {
  return records.filter((r) => r.verdict === 'false' && r.ts != null && r.ts >= since && classKey(r) === key).length;
}

function day(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function bugTitle(c) {
  return `Guard false denials: ${token(c.guard)}/${token(c.rule)} (${c.denials} in ${c.sessions} session${c.sessions === 1 ? '' : 's'})`;
}

function bugDescription(c, { days, minDenials, minSessions }) {
  const rule = `${token(c.guard)}/${token(c.rule)}`;
  const kits = [...c.kitVersions].map(token).sort();
  const tools = [...c.tools].map(token).sort();
  return [
    `Filed by scripts/metrics/friction-file.js (bw-vzgs.6): the guard rule ${rule} was judged a false denial ${c.denials} time(s) across ${c.sessions} session(s) between ${day(c.first)} and ${day(c.last)} (threshold: ${minDenials} denials or ${minSessions} sessions in ${days} days).`,
    '',
    `Rule id: ${rule}`,
    `Kit versions seen: ${kits.length ? kits.join(', ') : 'unknown (denials predate rule ids)'}`,
    `Suggested synthetic shape: a ${tools.length ? tools.join(' or ') : 'tool'} call that ${rule} denies and that the friction verdict judges false; write it as a must-allow corpus entry (kit/test/corpus/) without weakening any must-deny entry.`,
    '',
    `No transcript text is quoted here ("Friction data stays on this machine", bw-vzgs). Rerun \`node scripts/metrics/guards.js <transcripts>\` locally to see the denials. When this bead merges, friction-file.js verifies the fix once the installed guard version contains its merged_commit.`,
  ].join('\n');
}

function regressedMarker(version) {
  return `friction-file: regressed after install of kit ${token(version)}`;
}

function regressedNote(c, { version, installedAt, sinceInstall, now }) {
  const days = Math.floor((now - installedAt) / DAY);
  return `${regressedMarker(version)} -- ${sinceInstall} false denial(s) of ${token(c.guard)}/${token(c.rule)} in the ${days} day(s) since install (${(sinceInstall / Math.max(days, 1)).toFixed(2)}/day).`;
}

function isOpen(b) {
  return b.status !== 'closed';
}

/**
 * Plans, and with `apply` performs, one action per class. `bd(argv) -> stdout` and
 * `git.isAncestor(commit, version) -> bool` are injected so tests run against stubs.
 * Returns {classes: [{key, action, status, bead?, denials, sessions, sinceInstall?}], text}.
 */
function frictionFile({ records, now = Date.now(), bd, git, installed, apply = false, days = 14, minDenials = 5, minSessions = 3, randomIndexes }) {
  const linked = JSON.parse(bd(['list', '--all', '--flat', '--limit', '0', '--has-metadata-key', METADATA_KEY, '--json']) || '[]');
  const byKey = new Map();
  for (const b of linked) {
    const key = b.metadata && b.metadata[METADATA_KEY];
    if (typeof key !== 'string') continue;
    byKey.set(key, (byKey.get(key) || []).concat(b));
  }
  const classes = falseClasses(records, { now, days });
  const keys = new Set(classes.map((c) => c.key).concat([...byKey.keys()]));
  const out = [];

  for (const key of [...keys].sort()) {
    const c = classes.find((x) => x.key === key) || { key, guard: key.split('/')[0], rule: key.split('/').slice(1).join('/'), denials: 0, sessions: 0, kitVersions: new Set(), tools: new Set() };
    const beads = byKey.get(key) || [];
    const row = { key, denials: c.denials, sessions: c.sessions };

    const open = beads.find(isOpen);
    if (open) {
      out.push({ ...row, action: 'open-bead', status: 'open bead', bead: open.id });
      continue;
    }

    const merged = beads.filter((b) => b.metadata && typeof b.metadata.merged_commit === 'string').sort((a, b) => String(b.closed_at || '').localeCompare(String(a.closed_at || '')));
    const fixed = installed ? merged.find((b) => git.isAncestor(b.metadata.merged_commit, installed.version)) : null;
    if (fixed) {
      const sinceInstall = countSince(records, key, installed.installedAt);
      const age = now - installed.installedAt;
      if (age < VERIFY_DAYS * DAY) {
        out.push({ ...row, action: 'verifying', status: `verifying (${Math.floor(age / DAY)} of ${VERIFY_DAYS} days)`, bead: fixed.id, sinceInstall });
      } else if (sinceInstall === 0) {
        out.push({ ...row, action: 'verified', status: 'fixed, verified', bead: fixed.id, sinceInstall });
      } else {
        const noted = String(fixed.notes || '').includes(regressedMarker(installed.version));
        if (apply && !noted) bd(['update', fixed.id, '--append-notes', regressedNote(c, { ...installed, sinceInstall, now })]);
        out.push({ ...row, action: 'regressed', status: noted ? 'regressed (already noted)' : 'regressed', bead: fixed.id, sinceInstall });
      }
      continue;
    }
    if (merged.length) {
      out.push({ ...row, action: 'fix-not-installed', status: 'fix merged, not installed yet', bead: merged[0].id });
      continue;
    }

    if (c.denials >= minDenials || c.sessions >= minSessions) {
      let id = null;
      if (apply) {
        id = generateId({ exists: (candidate) => beadExists(bd, candidate), ...(randomIndexes ? { randomIndexes } : {}) });
        bd(['create', '--id', id, '--type', 'bug', '--priority', '2', '--title', bugTitle(c), '--description', bugDescription(c, { days, minDenials, minSessions }), '--metadata', JSON.stringify({ [METADATA_KEY]: key }), '--json']);
      }
      out.push({ ...row, action: 'file', status: apply ? 'filed' : 'would file', bead: id });
    }
  }

  const lines = [apply ? 'friction-file (applied)' : 'friction-file (dry run; --apply writes)'];
  for (const r of out) lines.push(`  ${r.status.padEnd(30)} ${token(r.key.split('/')[0])}/${token(r.key.split('/').slice(1).join('/'))}  ${r.denials} denials, ${r.sessions} sessions${r.sinceInstall != null ? `, ${r.sinceInstall} since install` : ''}${r.bead ? `  ${r.bead}` : ''}`);
  if (!out.length) lines.push('  no false-denial class over threshold, and no linked bead to verify');
  return { classes: out, text: lines.join('\n') + '\n' };
}

function beadExists(bd, id) {
  try {
    bd(['show', id, '--json']);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// CLI.
// ---------------------------------------------------------------------------

function parseArgs(args) {
  const o = { dirs: [], apply: false, home: defaultHome(), days: 14, minDenials: 5, minSessions: 3 };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--apply') o.apply = true;
    else if (a === '--home') o.home = args[++i];
    else if (a === '--days') o.days = Number(args[++i]);
    else if (a === '--min-denials') o.minDenials = Number(args[++i]);
    else if (a === '--min-sessions') o.minSessions = Number(args[++i]);
    else o.dirs.push(a);
  }
  return o;
}

function defaultTranscriptDirs() {
  const root = path.join(os.homedir(), '.claude', 'projects');
  try {
    return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(root, e.name));
  } catch {
    return [];
  }
}

function realBd(argv) {
  const { runBd } = require('../../kit/hooks/lib/bd-common.js');
  return runBd(argv).out;
}

const realGit = {
  isAncestor(commit, version) {
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', commit, version], { stdio: 'ignore', windowsHide: true });
      return true;
    } catch {
      return false; // not an ancestor, or either commit unknown here
    }
  },
};

if (require.main === module) {
  const o = parseArgs(process.argv.slice(2));
  const { records } = extractDenials(o.dirs.length ? o.dirs : defaultTranscriptDirs(), { home: o.home });
  const { text } = frictionFile({ records, bd: realBd, git: realGit, installed: installedGuardVersion(), apply: o.apply, days: o.days, minDenials: o.minDenials, minSessions: o.minSessions });
  process.stdout.write(text);
}

module.exports = { frictionFile, falseClasses, installedGuardVersion, parseArgs };
