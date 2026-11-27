#!/usr/bin/env node
'use strict';

/*
 * PreToolUse hook (matcher: Bash|PowerShell): denies a merge or close of a dispatched bead unless
 * verify passed. Contract: docs/design/conventions.md#merge-mode.
 *
 * Wired twice: in .claude/settings.json, loaded from $CLAUDE_PROJECT_DIR (a bead's own worktree --
 * kept for manual sessions started without going through the extension, which carry no
 * --plugin-dir); and, since bw-jhhv.2, in plugin/hooks/hooks.json, copied unmodified into
 * plugin/hooks/merge-gate.js by scripts/kit/build-plugin.js and loaded from
 * ${CLAUDE_PLUGIN_ROOT} -- the extension's own pinned install, never a worktree, so a bead can no
 * longer edit the gate its own dispatched session runs under (docs/decisions.md "Tool and
 * workpiece", bw-nqdy/bw-nmde).
 *
 * A bead is dispatched when it has a `dispatch_sling` record (bw-zywh.3) or any `dispatch-*` label
 * (src/dispatch/conventions.ts). Since bw-eptd.6 there is no `dispatch-human` exception: a manual /bead
 * claim is `dispatch-running` like a slung bead, so it is gated the same way. Verify passed when metadata
 * `verify` is JSON with `passed: true` (written by verifyBead, src/dispatch/verify.ts). A dispatched bead
 * with no branch work (no `git_branch` recorded, or a branch with nothing beyond main and a clean
 * worktree: `noBranchWork`) has nothing to verify or merge, so it closes directly. Beads never
 * dispatched are not gated. Command gated: `bd close <id>...`.
 *
 * Deterministic state only. Every ambiguity allows (unreadable bead, no ids, bad stdin): a false
 * denial blocks legitimate work with no way round it, and a false allow is today's behaviour.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { bd, reviewCriteriaOf } = require('./handoff.js');
const { resolveMainBranch, recordedTargetBranch } = require('../../kit/hooks/lib/main-branch.js');

const GUARD = 'merge-gate';

/*
 * bw-vzgs.1: the kit-version tag appended to every denial, same format as kit/hooks/lib/rule-id.js
 * but reimplemented locally -- this file ships into the plugin build with only handoff.js alongside
 * it (see header comment), so it cannot require anything else from kit/hooks/lib. The merge gate's
 * own "kit version" is the commit this file was built from (its own directory's git HEAD, whether
 * that's this dev checkout or the plugin/ copy build-plugin.js produced from it, both still inside
 * the same git working tree at build time), or 'dev' once packaged into the VSIX and installed
 * somewhere with no .git at all.
 */
let versionMemo;
function pluginVersion() {
  if (versionMemo !== undefined) return versionMemo;
  const r = spawnSync('git', ['-C', __dirname, 'rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8', windowsHide: true });
  versionMemo = r.status === 0 && r.stdout.trim() ? r.stdout.trim() : 'dev';
  return versionMemo;
}

function ruleId(rule) {
  return `[rule:${GUARD}/${rule} kit:${pluginVersion()}]`;
}

const BEAD_ID = /^[A-Za-z][A-Za-z0-9_]*-[A-Za-z0-9][A-Za-z0-9._-]*$/;
const FLAGS_WITH_VALUE = new Set(['-C', '-p', '--reason', '--db', '--project']);
const strip = (t) => t.replace(/^["']|["']$/g, '');

/** Bead ids a command closes (`bd close ...`); none for prose that merely mentions them. */
function targetIds(command) {
  const ids = [];
  const take = (tokens) => {
    for (let i = 0; i < tokens.length; i++) {
      const t = strip(tokens[i]);
      if (FLAGS_WITH_VALUE.has(t)) i++;
      else if (!t.startsWith('-') && BEAD_ID.test(t)) ids.push(t);
    }
  };
  // Only a segment that *starts* with the command counts, so a commit message quoting it does not.
  for (const seg of (command || '').split(/[;&|\r\n]+/)) {
    const m = /^\s*(?:\S*[\\/])?bd(?:\.exe|\.cmd)?\s+close\b(.*)$/i.exec(seg);
    if (m) take(m[1].trim().split(/\s+/).filter(Boolean));
  }
  return [...new Set(ids)];
}

/** Criterion numbers a `review_approval` value (JSON string or object) approves; none when absent or unreadable. */
function approvedCriteria(raw) {
  let v = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return []; }
  }
  return v && Array.isArray(v.criteria) ? v.criteria.filter(Number.isInteger) : [];
}

/** A dispatched bead whose verify passed still needs its [review] criteria approved at Merge (bw-puwb.1). */
function reviewDecision(bead) {
  const approved = new Set(approvedCriteria((bead.metadata || {}).review_approval));
  const missing = reviewCriteriaOf(bead.acceptance_criteria).filter((n) => !approved.has(n));
  if (missing.length === 0) return { allow: true };
  return {
    allow: false,
    rule: 'review-not-approved',
    reason: `${bead.id} is a dispatched bead with [review] criteria not approved at Merge (criterion ${missing.join(', ')}). ` +
      'Only the user approves them, by pressing Merge... in the Beadweaver cockpit, which records review_approval ' +
      '(docs/design/conventions.md#merge-verbs-bw-rdcs10). Do not merge or close it around that.',
  };
}

/**
 * `{allow: true}` or `{allow: false, reason}` for one bead as `bd show --json` returns it. `branchHasNoWork`
 * (main() reads it from git with `noBranchWork`) lets a dispatched bead with nothing to merge close; absent, it
 * is false, so the pure decision denies.
 */
function decide(bead, { branchHasNoWork = false } = {}) {
  const labels = bead.labels || [];
  const dispatched = !!(bead.metadata || {}).dispatch_sling || labels.some((l) => l.startsWith('dispatch-'));
  if (!dispatched) return { allow: true };
  let v = (bead.metadata || {}).verify;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { v = undefined; }
  }
  if (v && v.passed === true) return reviewDecision(bead);
  if (branchHasNoWork) return { allow: true };
  const why = v ? `verify did not pass${v.reason ? `: ${v.reason}` : ''}` : 'there is no verify result';
  return {
    allow: false,
    rule: 'verify-not-passed',
    reason: `${bead.id} is a dispatched bead and ${why}. It cannot be merged or closed until verify passes ` +
      '(docs/design/conventions.md#merge-mode). Run verify; do not work around this gate.',
  };
}

/*
 * Queue-only mode (bw-rdcs.11: BW_QUEUE_ONLY=1, default ON via .claude/settings.json). Gas Town's rule: only
 * the merge queue advances main. The queue runs git itself in the extension host, never through a Claude
 * hook, so denying Claude sessions cannot lock it out. Was default OFF while the coordinator's only
 * sanctioned merge path was a Claude-run merge wrapper + git push (which would have deadlocked);
 * flipped on once manual beads got their own path to Ready to merge (Submit, bw-rdcs.19/.20).
 */
const QUEUE = 'Only the merge queue advances main (docs/decisions.md, bw-rdcs.11). ';
const queueOnlyEnabled = (env) => (env || {}).BW_QUEUE_ONLY === '1';

/** True when `git push` args (after `push`) could update main/master: bare, HEAD, --all/--mirror, or naming main/master. */
function pushTouchesMain(args, targetBranch) {
  if (args.includes('--all') || args.includes('--mirror')) return true;
  const pos = args.filter((a) => !a.startsWith('-'));
  const refs = pos.slice(1); // after the remote
  if (refs.length === 0) return true;
  return refs.some((r) => {
    const dst = strip(r).replace(/^\+/, '').split(':').pop();
    // A wildcard destination (`refs/heads/*`) pushes every matching branch: it can move main if the glob matches it.
    if (dst.includes('*')) {
      const glob = new RegExp(`^${dst.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
      const names = ['main', 'master', ...(targetBranch ? [targetBranch] : [])];
      if (names.some((n) => glob.test(n) || glob.test(`refs/heads/${n}`))) return true;
    }
    // The repo's recorded target branch (bw-rjqy) is guarded as main is.
    return dst === 'HEAD' || /^(refs\/heads\/)?(main|master)$/.test(dst) || (!!targetBranch && (dst === targetBranch || dst === `refs/heads/${targetBranch}`));
  });
}

/** Runs git in `cwd`; its stdout on exit 0, else null (not found, bad ref, no git) -- never throws. */
function gitOrNull(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? r.stdout : null;
}

/** The repo's main branch, else null: kit/hooks/lib/main-branch.js, the one resolver the kit's hooks share (bw-ktag), so a
 * repo with both main and master picks the same branch here as in bd-close-guard.js. It sits beside handoff.js's own
 * kit/hooks/lib/handoff.js, so the plugin build and the VSIX carry it the same way (.vscodeignore). */
function resolveIntegrationBranch(cwd) {
  return resolveMainBranch(cwd);
}

/**
 * True when the bead's branch is at or behind its integration branch -- zero commits beyond it --
 * and its worktree has no uncommitted changes: bd-close-guard's own merged+clean checks already
 * hold, so there is nothing for the queue to merge. False, never throws, on any ambiguity (no
 * recorded worktree/branch, worktree missing on disk, unreadable git state) -- the existing
 * queue-only denial then stands (today's behaviour); a false allow here would let a bead with
 * real, unmerged work close without ever reaching the queue.
 */
function branchHasNoWorkBeyondMain(bead) {
  const meta = (bead && bead.metadata) || {};
  const worktreePath = meta.git_worktree_path;
  const branch = meta.git_branch;
  if (!worktreePath || !branch || !fs.existsSync(worktreePath)) return false;
  const baseRef = resolveIntegrationBranch(worktreePath);
  if (!baseRef) return false;
  if (gitOrNull(worktreePath, ['merge-base', '--is-ancestor', branch, baseRef]) === null) return false;
  const status = gitOrNull(worktreePath, ['status', '--porcelain']);
  return status !== null && status.trim() === '';
}

/**
 * True when the bead has no branch work to verify or merge (bw-eptd.6): no `git_branch` recorded (a manual claim
 * whose lazy workspace was never created), or `branchHasNoWorkBeyondMain`. Never throws.
 */
function noBranchWork(bead) {
  return !((bead && bead.metadata) || {}).git_branch || branchHasNoWorkBeyondMain(bead);
}

/** `{reason, rule}` for a command under queue-only mode, else null. `bead` is the `bd show` of a `bd close` target, if known. */
function queueOnlyReason(command, bead, cwd = process.cwd()) {
  for (const seg of (command || '').split(/[;&|\r\n]+/)) {
    const g = /^\s*git\s+(?:-C\s+\S+\s+)?push\b(.*)$/i.exec(seg);
    const target = g ? recordedTargetBranch(cwd) : null; // read only for a push segment
    if (g && pushTouchesMain(g[1].trim().split(/\s+/).filter(Boolean), target)) {
      return { rule: 'queue-only-push-main', reason: `${QUEUE}git push of ${target || 'main'} is not available to Claude sessions.` };
    }
    if (bead && /^\s*(?:(?:\S*[\\/])?bd(?:\.exe|\.cmd)?\s+close)\b/i.test(seg) && (bead.metadata || {}).git_branch) {
      if (branchHasNoWorkBeyondMain(bead)) continue;
      return {
        rule: 'queue-only-close-branch',
        reason: `${QUEUE}${bead.id} has a bead branch, so it ends at Ready to merge (hand off with scripts/dispatch/handoff.js) and the queue closes it after merging.`,
      };
    }
  }
  return null;
}

function hookOutput(reason, rule) {
  return JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `${reason} ${ruleId(rule)}` },
  });
}

function main() {
  let command;
  try {
    command = JSON.parse(require('node:fs').readFileSync(0, 'utf8')).tool_input.command;
  } catch {
    return 0;
  }
  if (queueOnlyEnabled(process.env)) {
    const r = queueOnlyReason(command, null);
    if (r) {
      process.stdout.write(hookOutput(r.reason, r.rule));
      return 0;
    }
  }
  for (const id of targetIds(command)) {
    let bead;
    try {
      bead = JSON.parse(bd(['show', id, '--json']))[0];
    } catch {
      continue;
    }
    if (!bead) continue;
    if (queueOnlyEnabled(process.env)) {
      const r = queueOnlyReason(command, bead);
      if (r) {
        process.stdout.write(hookOutput(r.reason, r.rule));
        return 0;
      }
    }
    const d = decide(bead, { branchHasNoWork: noBranchWork(bead) });
    if (!d.allow) {
      process.stdout.write(hookOutput(d.reason, d.rule));
      return 0;
    }
  }
  return 0;
}

if (require.main === module) process.exit(main());

module.exports = { targetIds, decide, pushTouchesMain, hookOutput, queueOnlyReason, queueOnlyEnabled, branchHasNoWorkBeyondMain, noBranchWork };
