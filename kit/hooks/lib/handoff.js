'use strict';

/*
 * The handoff contract's validator, shared by scripts/dispatch/handoff.js (dispatched sessions; shipped in the
 * vsix) and kit/hooks/bd-submit.js (manual /bead sessions, bw-rdcs.20). It lives in the kit because the kit is
 * tracked and so present in every bead worktree, which a path inside the vsix is not. Contract and CONTRACT
 * history: the header of scripts/dispatch/handoff.js and docs/design/conventions.md#handoff-metadata.
 * Pure apart from inspectBranch (reads git); it never calls bd.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {
  LABEL_VERIFYING,
  LABEL_MERGING,
  LABEL_PARKED,
  LABEL_QUEUED,
  LABEL_CLEANUP_PENDING,
  DISPATCH_LABEL_PREFIX,
} = require('./dispatch-labels');

const CONTRACT = 8;
/** `no-change` (contract 8, bw-mnwm): the bead needs no change (already fixed, a duplicate, a wrong premise); `summary` says why. */
const OUTCOMES = ['done', 'blocked', 'needs-input', 'no-change'];
const HANDOFF_AT = 'handoff_at';
const KEYS = ['outcome', 'summary', 'question', 'tests_touched', 'handoff', 'ac_evidence', 'decision'];

/**
 * The criteria of an acceptance text: one per non-blank line, list marker stripped. A line that is itself inline
 * numbering ("1. a 2. b 3. c", bw-xmqt) is several: it must start with "1." or "1)" and carry at least one more marker,
 * each marker whitespace-delimited and numbered in sequence (1, 2, 3 ...); only the markers in that unbroken run split,
 * so "keep version 1.2 working" or "see 3) above" stays one. Copies of this rule: src/dispatch/verify.ts and
 * scripts/metrics/review-history.js (kit/hooks/lib/manual-criteria.js uses this one); keep them in step.
 */
function criteriaOf(text) {
  if (typeof text !== 'string') return [];
  return text
    .split(/\r?\n/)
    .flatMap(splitInline)
    .map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').trim())
    .filter((l) => l.length > 0);
}

/** One line -> its inline-numbered parts (the line itself when it is not inline numbering). */
function splitInline(line) {
  const markers = [];
  const re = /(?:^|\s)(\d+)[.)](?=\s)/g;
  let m;
  while ((m = re.exec(line)) !== null) {
    if (Number(m[1]) !== markers.length + 1) continue;
    if (markers.length === 0 && line.slice(0, m.index + m[0].length - m[1].length - 1).trim() !== '') break;
    markers.push(m.index);
  }
  if (markers.length < 2) return [line];
  return markers.map((start, i) => line.slice(start, markers[i + 1] ?? line.length));
}

const REVIEW_MARKER = /^\[review\]/i;

/** 1-based numbers of the criteria whose text, after the number or list marker, starts with [review]. */
function reviewCriteriaOf(text) {
  return criteriaOf(text).flatMap((c, i) => (REVIEW_MARKER.test(c) ? [i + 1] : []));
}

const AFTER_MERGE_MARKER = /^\[after-merge\]/i;

/** 1-based numbers of the criteria whose text starts with [after-merge]: a human step only possible once the queue has merged (contract 7, bw-jjmt). */
function afterMergeCriteriaOf(text) {
  return criteriaOf(text).flatMap((c, i) => (AFTER_MERGE_MARKER.test(c) ? [i + 1] : []));
}

const isText = (v) => typeof v === 'string' && v.trim().length > 0;

/** An unmet criterion carries the run it cost: `attempt: {command, exit, output_tail}` (bw-cemq). */
function attemptErrors(a, at) {
  if (a === null || typeof a !== 'object' || Array.isArray(a)) {
    return [`${at}: a criterion that is not met needs attempt {command, exit, output_tail}: the command you ran to try to meet or check it`];
  }
  const errs = Object.keys(a).filter((k) => !['command', 'exit', 'output_tail'].includes(k)).map((k) => `${at}.attempt: unknown key "${k}"`);
  if (!isText(a.command)) errs.push(`${at}.attempt.command must be a non-empty string`);
  if (!Number.isInteger(a.exit)) errs.push(`${at}.attempt.exit must be an integer exit code`);
  if (typeof a.output_tail !== 'string') errs.push(`${at}.attempt.output_tail must be a string (may be empty)`);
  return errs;
}

/** A criterion that names a command in backticks makes its met entry carry `check: {command, exit}` (bw-phxb.9). */
const namesCommand = (criterion) => /`[^`]+`/.test(criterion);

const wordCount = (s) => s.trim().split(/\s+/).filter(Boolean).length;
const withinWords = (s, max) => isText(s) && wordCount(s) <= max;

const DECISION_KEYS = ['ask', 'options', 'recommendation', 'if_unanswered'];
const OPTION_KEYS = ['label', 'consequence'];
const RECOMMENDATION_KEYS = ['option', 'why'];

/**
 * Problems with a `decision` (contract 6, bw-bmtp.1): the human's ask, 2-4 options with
 * consequences, and a recommendation -- so a blocked or needs-input handoff is a decision with
 * options, never a free-text engineering log.
 */
function decisionErrors(d, at) {
  if (d === null || typeof d !== 'object' || Array.isArray(d)) {
    return [`${at} must be an object: {ask, options, recommendation}`];
  }
  const errs = Object.keys(d).filter((k) => !DECISION_KEYS.includes(k)).map((k) => `${at}: unknown key "${k}"`);
  if (!withinWords(d.ask, 30)) errs.push(`${at}.ask must be a non-empty string of at most 30 words`);

  if (!Array.isArray(d.options) || d.options.length < 2 || d.options.length > 4) {
    errs.push(`${at}.options must be an array of 2-4 options`);
  } else {
    d.options.forEach((o, i) => {
      const oAt = `${at}.options[${i}]`;
      if (o === null || typeof o !== 'object' || Array.isArray(o)) {
        errs.push(`${oAt} must be an object: {label, consequence}`);
        return;
      }
      errs.push(...Object.keys(o).filter((k) => !OPTION_KEYS.includes(k)).map((k) => `${oAt}: unknown key "${k}"`));
      if (!withinWords(o.label, 6)) errs.push(`${oAt}.label must be a non-empty string of at most 6 words`);
      if (!withinWords(o.consequence, 25)) errs.push(`${oAt}.consequence must be a non-empty string of at most 25 words`);
    });
  }

  if (d.recommendation === null || typeof d.recommendation !== 'object' || Array.isArray(d.recommendation)) {
    errs.push(`${at}.recommendation must be an object: {option, why}`);
  } else {
    const r = d.recommendation;
    errs.push(...Object.keys(r).filter((k) => !RECOMMENDATION_KEYS.includes(k)).map((k) => `${at}.recommendation: unknown key "${k}"`));
    if (!withinWords(r.why, 25)) errs.push(`${at}.recommendation.why must be a non-empty string of at most 25 words`);
    const labels = Array.isArray(d.options) ? d.options.filter((o) => o && typeof o === 'object' && !Array.isArray(o)).map((o) => o.label) : [];
    if (!isText(r.option) || !labels.includes(r.option)) {
      errs.push(`${at}.recommendation.option must name one of the options' labels`);
    }
  }

  if (d.if_unanswered !== undefined && !isText(d.if_unanswered)) {
    errs.push(`${at}.if_unanswered must be a non-empty string when present`);
  }
  return errs;
}

function checkErrors(c, at) {
  if (c === null || typeof c !== 'object' || Array.isArray(c)) {
    return [`${at}: this criterion names a command, so the entry needs check {command, exit}: the command you ran and its exit code`];
  }
  const errs = Object.keys(c).filter((k) => !['command', 'exit'].includes(k)).map((k) => `${at}.check: unknown key "${k}"`);
  if (!isText(c.command)) errs.push(`${at}.check.command must be a non-empty string`);
  if (!Number.isInteger(c.exit)) errs.push(`${at}.check.exit must be an integer exit code`);
  return errs;
}

/**
 * Optional presentation fields on an ac_evidence entry (bw-msxj.14): `points`, the evidence as bullets for the Merge
 * screen's card, and `media`, branch-relative image/video paths it shows inline under the criterion.
 */
function presentationErrors(e, at) {
  const errs = [];
  if (e.points !== undefined && (!Array.isArray(e.points) || !e.points.every(isText))) {
    errs.push(`${at}.points must be an array of non-empty strings when present`);
  }
  const relative = (p) => isText(p) && !/^[/\\~]/.test(p) && !/^[A-Za-z]:/.test(p) && !p.split(/[/\\]/).includes('..');
  if (e.media !== undefined && (!Array.isArray(e.media) || !e.media.every(relative))) {
    errs.push(`${at}.media must be an array of branch-relative paths (no absolute or .. paths) when present`);
  }
  return errs;
}

/** Returns a list of problems; empty means the handoff is acceptable. */
function validateHandoff(h, acceptanceCriteria) {
  if (h === null || typeof h !== 'object' || Array.isArray(h)) {
    return ['handoff must be a JSON object'];
  }
  const errs = [];
  for (const k of Object.keys(h)) {
    if (!KEYS.includes(k)) errs.push(`unknown key "${k}"`);
  }
  if (!OUTCOMES.includes(h.outcome)) errs.push(`outcome must be one of ${OUTCOMES.join(', ')}`);
  if (!isText(h.summary)) errs.push('summary must be a non-empty string');
  if (!isText(h.handoff)) errs.push('handoff must be a non-empty string');
  if (h.question !== undefined && !isText(h.question)) {
    errs.push('question must be a non-empty string when present');
  }
  // contract 6 (bw-bmtp.1): the human's ask is now the structured `decision`, never free-text
  // `question` alone -- `question` stays a valid, optional legacy field so an older stored
  // handoff still reads back, but a new blocked or needs-input write needs `decision`.
  if (h.outcome === 'done' || h.outcome === 'no-change') {
    if (h.decision !== undefined) errs.push(`decision may not be present when outcome is ${h.outcome}`);
  } else {
    if (h.decision === undefined) errs.push('decision is required when outcome is blocked or needs-input');
    else errs.push(...decisionErrors(h.decision, 'decision'));
  }

  if (!Array.isArray(h.tests_touched)) {
    errs.push('tests_touched must be an array (empty if none)');
  } else {
    h.tests_touched.forEach((t, i) => {
      if (!t || !isText(t.test) || !isText(t.reason)) {
        errs.push(`tests_touched[${i}] needs a non-empty test and reason`);
      }
    });
  }

  // No change was made, so there is nothing to give evidence for and no test was touched. Both stay present and empty, so
  // the write replaces what an earlier handoff left on the bead.
  if (h.outcome === 'no-change') {
    if (Array.isArray(h.tests_touched) && h.tests_touched.length > 0) errs.push('tests_touched must be empty when outcome is no-change');
    if (!Array.isArray(h.ac_evidence) || h.ac_evidence.length > 0) errs.push('ac_evidence must be empty when outcome is no-change: the reason goes in summary and handoff');
    return errs;
  }

  const criteria = criteriaOf(acceptanceCriteria);
  const reviewNumbers = reviewCriteriaOf(acceptanceCriteria);
  const afterMergeNumbers = afterMergeCriteriaOf(acceptanceCriteria);
  if (criteria.length === 0) {
    errs.push('the bead has no acceptance criteria to give evidence for');
  }
  if (!Array.isArray(h.ac_evidence)) {
    errs.push('ac_evidence must be an array with one entry per acceptance criterion');
    return errs;
  }
  const seen = new Set();
  h.ac_evidence.forEach((e, i) => {
    const at = `ac_evidence[${i}]`;
    if (!e || typeof e !== 'object') return errs.push(`${at} must be an object`);
    if (!Number.isInteger(e.criterion) || e.criterion < 1 || e.criterion > criteria.length) {
      return errs.push(`${at}: no such criterion ${JSON.stringify(e.criterion)} (1-${criteria.length})`);
    }
    if (seen.has(e.criterion)) errs.push(`${at}: duplicate entry for criterion ${e.criterion}`);
    seen.add(e.criterion);
    if (typeof e.met !== 'boolean') errs.push(`${at}: met must be true or false`);
    if (!isText(e.evidence)) {
      errs.push(`${at}: evidence must be non-empty (the test or command and its result, or why not met)`);
    }
    const isReview = reviewNumbers.includes(e.criterion);
    if (isReview && e.met !== false && !isText(e.review)) {
      errs.push(`${at}: criterion ${e.criterion} is a [review] criterion, so the entry needs review: what the user should judge and where the evidence is on the branch`);
    } else if (!isReview && e.review !== undefined) {
      errs.push(`${at}: criterion ${e.criterion} is not a [review] criterion, so the entry may not carry review`);
    } else if (e.review !== undefined && !isText(e.review)) {
      errs.push(`${at}: review must be a non-empty string when present`);
    }
    const isAfterMerge = afterMergeNumbers.includes(e.criterion);
    if (isAfterMerge && e.met !== false && !isText(e.after_merge)) {
      errs.push(`${at}: criterion ${e.criterion} is an [after-merge] criterion, so the entry needs after_merge: the step the user does once it has merged and what they should see`);
    } else if (!isAfterMerge && e.after_merge !== undefined) {
      errs.push(`${at}: criterion ${e.criterion} is not an [after-merge] criterion, so the entry may not carry after_merge`);
    } else if (e.after_merge !== undefined && !isText(e.after_merge)) {
      errs.push(`${at}: after_merge must be a non-empty string when present`);
    }
    errs.push(...presentationErrors(e, at));
    if (e.met === false) errs.push(...attemptErrors(e.attempt, at));
    else if (namesCommand(criteria[e.criterion - 1])) errs.push(...checkErrors(e.check, at));
    if (e.met === false && h.outcome === 'done') {
      errs.push(`${at}: criterion ${e.criterion} is not met, so outcome cannot be done`);
    }
  });
  criteria.forEach((c, i) => {
    if (!seen.has(i + 1)) errs.push(`ac_evidence has no entry for criterion ${i + 1}: ${c}`);
  });
  return errs;
}

/** Problems with the branch state that make a `done` or `no-change` claim untrustworthy; none for other outcomes. */
function branchErrors(outcome, state) {
  if (outcome !== 'done' && outcome !== 'no-change') return [];
  const errs = [];
  const files = state.porcelain.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (files.length > 0) {
    const fix = outcome === 'done' ? 'commit everything first' : 'discard them, or hand off done with a commit';
    errs.push(`${outcome} requires a clean worktree; ${fix}. Uncommitted or untracked: ${files.map((l) => l.slice(3)).join(', ')}`);
  }
  if (outcome === 'no-change') {
    if (state.ahead > 0) errs.push('no-change requires a branch with no commits beyond main; work that was committed is handed off done');
  } else if (state.ahead === 0) {
    errs.push('done requires the branch to have commits beyond its merge base with main; it has no commits');
  }
  return errs;
}

function isDevice(file) {
  try {
    return fs.lstatSync(file).isCharacterDevice();
  } catch {
    return false;
  }
}

/**
 * Reads git state in `cwd`: `git status --porcelain` and commits ahead of `base`. `ignoreFile`, if
 * given, is the handoff JSON being submitted: a session may write it inside the worktree, and it
 * must not make its own `done` look dirty (bw-zsxb). Untracked files are listed one by one so a
 * lone file in a new directory can be told from its neighbours.
 */
function inspectBranch(cwd, base, ignoreFile, device = isDevice) {
  const git = (...a) => {
    const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${a[0]} failed: ${r.stderr || r.error}`);
    return r.stdout;
  };
  // The Linux sandbox lays device files over protected names (.bashrc, .mcp.json, ...), which status lists as untracked
  // and git cannot add (bw-dhns.7).
  let porcelain = git('status', '--porcelain', '--untracked-files=all')
    .split('\n')
    .filter((l) => !(l.startsWith('?? ') && device(path.join(cwd, l.slice(3).replace(/^"|"$/g, '')))))
    .join('\n');
  if (ignoreFile) {
    const own = path.resolve(fs.realpathSync(ignoreFile));
    const top = fs.realpathSync(cwd);
    porcelain = porcelain.split(/\r?\n/).filter((l) => l.trim() !== '' &&
      path.resolve(top, l.slice(3).replace(/^"|"$/g, '')) !== own).map((l) => `${l}\n`).join('');
  }
  return { porcelain, ahead: Number(git('rev-list', '--count', `${base}..HEAD`).trim()) };
}

/** `bd update` arguments setting one metadata key per present handoff key. */
function metadataArgs(h, now = new Date().toISOString()) {
  const args = [];
  for (const k of KEYS) {
    if (h[k] === undefined) continue;
    const v = typeof h[k] === 'string' ? h[k] : JSON.stringify(h[k]);
    args.push('--set-metadata', `${k}=${v}`);
  }
  // The script stamps the time, never the session: the reconciler compares it with dispatch_started_at (bw-rzuv.2).
  args.push('--set-metadata', `${HANDOFF_AT}=${now}`);
  return args;
}

/*
 * A handoff enters Verifying at once (bw-xncg, docs/decisions.md): the write that stores the handoff also replaces the
 * bead's dispatch-* label with dispatch-verifying, in that one bd update so no read sees two (bw-yyag). Mirrors
 * src/dispatch/reconcile.ts: a held bead (`hold`, conventions.ts isHeld) and one whose next step is someone else's
 * (NOT_VERIFIABLE there) keep their labels, and a bead with no dispatch-* label is not pulled into the lifecycle.
 */
const VERIFYING = LABEL_VERIFYING;
const HOLD = 'hold';
const NOT_VERIFIABLE = [LABEL_MERGING, LABEL_PARKED, LABEL_QUEUED, LABEL_CLEANUP_PENDING];

/** The label change a handoff makes to a bead carrying `labels`: {add, remove}, or null for none. Pure. */
function labelChange(labels) {
  const all = labels || [];
  const dispatch = all.filter((l) => l.startsWith(DISPATCH_LABEL_PREFIX));
  if (dispatch.length === 0 || all.includes(HOLD) || dispatch.some((l) => NOT_VERIFIABLE.includes(l))) return null;
  return { add: VERIFYING, remove: dispatch.filter((l) => l !== VERIFYING) };
}

/** `bd update` arguments for labelChange(labels); [] when it makes none. */
function labelArgs(labels) {
  const change = labelChange(labels);
  if (!change) return [];
  return ['--add-label', change.add, ...change.remove.flatMap((l) => ['--remove-label', l])];
}

/** Read-back problems: the labels after the write (`after`) do not show `change`. */
function labelErrors(change, after) {
  if (!change) return [];
  const labels = after || [];
  return [
    ...(labels.includes(change.add) ? [] : [`label ${change.add} missing`]),
    ...change.remove.filter((l) => labels.includes(l)).map((l) => `label ${l} still set`),
  ];
}

/** The metadata key that names the session that owns a bead (bd-claim.js writes it, bd-submit.js clears it). */
const SESSION_KEY = 'claude_session_id';

/**
 * Why a Submit by `sessionId` of `bead` (a `bd show --json` record) is refused before anything is read or written, as a list of
 * one message, or [] when it may go on. Pure, so a unit test calls it with a plain object and no bd store (bw-fmsy). The first
 * rule that fails is the only one reported, in this order: the session owns the bead; the bead carries a dispatch-* label.
 * A bead with no dispatch-* label would be accepted by `bd update` and then never verified: nothing in the lifecycle reads it.
 */
function submitRefusals(bead, id, sessionId) {
  if (((bead.metadata || {})[SESSION_KEY]) !== sessionId) {
    return [`this session does not own ${id}; only the session that claimed it can submit it`];
  }
  if (!(bead.labels || []).some((l) => l.startsWith(DISPATCH_LABEL_PREFIX))) {
    return [
      `${id} carries no dispatch-* label, so nothing would verify its handoff: claim it with dispatchHumanLabel on (.claude/kit/config.json), which makes it dispatch-running`,
    ];
  }
  return [];
}

module.exports = { SESSION_KEY, submitRefusals, CONTRACT, OUTCOMES, HANDOFF_AT, KEYS, branchErrors, inspectBranch, criteriaOf, reviewCriteriaOf, afterMergeCriteriaOf, validateHandoff, metadataArgs, labelChange, labelArgs, labelErrors };
