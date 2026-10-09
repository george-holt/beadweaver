#!/usr/bin/env node
'use strict';

/*
 * Validate a dispatch handoff and write it to the bead's metadata.
 * Contract: docs/design/conventions.md#handoff-metadata (key names: src/dispatch/conventions.ts).
 *
 * Usage:  node scripts/dispatch/handoff.js <bead-id> <handoff.json | ->
 *
 * The JSON is an object with: outcome (done|blocked|needs-input), summary, handoff, tests_touched
 * ([{test, reason}], may be empty), ac_evidence ([{criterion, met, evidence}]), and question
 * (required when needs-input). `criterion` is the 1-based number of the acceptance criterion;
 * criteria are the non-blank lines of the bead's acceptance_criteria with list markers stripped
 * (a one-paragraph criteria field is one criterion). Every criterion needs exactly one entry.
 * outcome done is also refused unless, in the current directory (run it from the worktree), the
 * worktree is clean and the branch has commits beyond main.
 * Nothing is written to the bead unless the whole handoff validates.
 *
 * Shipped inside the extension (not the repo being worked): the launcher passes this file's absolute
 * path to /bw-dispatch as its second argument (bw-rdcs.16). CONTRACT is the version the shipped
 * .claude/commands/bw-dispatch.md names in its `bw-handoff-contract` marker; a test keeps them equal.
 * handoff_at (ISO UTC) is written with the handoff keys and is not in CONTRACT: the script adds it itself, the
 * session's JSON and the command file are unchanged, so that did not move CONTRACT (bw-rzuv.2). CONTRACT 3 (bw-cemq):
 * a `met: false` ac_evidence entry must carry attempt {command, exit, output_tail}. CONTRACT 4 (bw-phxb.9): a met
 * entry for a criterion whose text names a command in backticks must carry check {command, exit}. CONTRACT 5 (bw-svkc): a
 * criterion whose text starts with [review] (declared by the bead's author) is judged by a human at Merge; its entry carries
 * review (what to judge and where the evidence is on the branch) and done is accepted with it; review on any other criterion is refused.
 * BW_HANDOFF_BD, when set, is a JS file run with node in place of `bd` (tests only).
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const CONTRACT = 5;
const OUTCOMES = ['done', 'blocked', 'needs-input'];
const HANDOFF_AT = 'handoff_at';
const KEYS = ['outcome', 'summary', 'question', 'tests_touched', 'handoff', 'ac_evidence'];

function criteriaOf(text) {
  if (typeof text !== 'string') return [];
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').trim())
    .filter((l) => l.length > 0);
}

const REVIEW_MARKER = /^\[review\]/i;

/** 1-based numbers of the criteria whose text, after the number or list marker, starts with [review]. */
function reviewCriteriaOf(text) {
  return criteriaOf(text).flatMap((c, i) => (REVIEW_MARKER.test(c) ? [i + 1] : []));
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

function checkErrors(c, at) {
  if (c === null || typeof c !== 'object' || Array.isArray(c)) {
    return [`${at}: this criterion names a command, so the entry needs check {command, exit}: the command you ran and its exit code`];
  }
  const errs = Object.keys(c).filter((k) => !['command', 'exit'].includes(k)).map((k) => `${at}.check: unknown key "${k}"`);
  if (!isText(c.command)) errs.push(`${at}.check.command must be a non-empty string`);
  if (!Number.isInteger(c.exit)) errs.push(`${at}.check.exit must be an integer exit code`);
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
  if (h.outcome === 'needs-input' && !isText(h.question)) {
    errs.push('question is required when outcome is needs-input');
  } else if (h.question !== undefined && !isText(h.question)) {
    errs.push('question must be a non-empty string when present');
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

  const criteria = criteriaOf(acceptanceCriteria);
  const reviewNumbers = reviewCriteriaOf(acceptanceCriteria);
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
      errs.push(`${at}: criterion ${e.criterion} is a [review] criterion, so the entry needs review: what the human should judge and where the evidence is on the branch`);
    } else if (!isReview && e.review !== undefined) {
      errs.push(`${at}: criterion ${e.criterion} is not a [review] criterion, so the entry may not carry review`);
    } else if (e.review !== undefined && !isText(e.review)) {
      errs.push(`${at}: review must be a non-empty string when present`);
    }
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

/** Problems with the branch state that make a `done` claim untrustworthy; none for other outcomes. */
function branchErrors(outcome, state) {
  if (outcome !== 'done') return [];
  const errs = [];
  const files = state.porcelain.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (files.length > 0) {
    errs.push(`done requires a clean worktree; commit everything first. Uncommitted or untracked: ${files.map((l) => l.slice(3)).join(', ')}`);
  }
  if (state.ahead === 0) {
    errs.push('done requires the branch to have commits beyond its merge base with main; it has no commits');
  }
  return errs;
}

/**
 * Reads git state in `cwd`: `git status --porcelain` and commits ahead of `base`. `ignoreFile`, if
 * given, is the handoff JSON being submitted: a session may write it inside the worktree, and it
 * must not make its own `done` look dirty (bw-zsxb). Untracked files are listed one by one so a
 * lone file in a new directory can be told from its neighbours.
 */
function inspectBranch(cwd, base, ignoreFile) {
  const git = (...a) => {
    const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${a[0]} failed: ${r.stderr || r.error}`);
    return r.stdout;
  };
  let porcelain = git('status', '--porcelain', '--untracked-files=all');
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

/**
 * On Windows bd is an npm .cmd shim, which spawn cannot run without a shell, and a shell would
 * mangle free-text metadata values (&, %, quotes). Run the shim's bd.js with node directly.
 */
function bdCommand() {
  if (process.env.BW_HANDOFF_BD) return [process.execPath, [process.env.BW_HANDOFF_BD]];
  if (process.platform !== 'win32') return ['bd', []];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const js = path.join(dir, 'node_modules', '@beads', 'bd', 'bin', 'bd.js');
    if (dir && fs.existsSync(path.join(dir, 'bd.cmd')) && fs.existsSync(js)) {
      return [process.execPath, [js]];
    }
  }
  return ['bd', []];
}

function bd(args) {
  const [cmd, pre] = bdCommand();
  const r = spawnSync(cmd, [...pre, ...args], { encoding: 'utf8', shell: false });
  if (r.status !== 0) throw new Error(`bd ${args[0]} failed: ${r.stderr || r.error}`);
  return r.stdout;
}

function main(argv) {
  const [id, src] = argv;
  if (!id || !src) {
    process.stderr.write('Usage: node scripts/dispatch/handoff.js <bead-id> <handoff.json | ->\n');
    return 2;
  }
  let handoff;
  try {
    handoff = JSON.parse(fs.readFileSync(src === '-' ? 0 : src, 'utf8'));
  } catch (e) {
    process.stderr.write(`Rejected: cannot read handoff JSON: ${e.message}\n`);
    return 1;
  }
  const bead = JSON.parse(bd(['show', id, '--json']))[0];
  const errs = validateHandoff(handoff, bead.acceptance_criteria);
  if (errs.length > 0) {
    process.stderr.write(`Rejected, nothing written to ${id}:\n${errs.map((e) => `  - ${e}`).join('\n')}\n`);
    return 1;
  }
  if (handoff.outcome === 'done') {
    let berrs;
    try {
      berrs = branchErrors('done', inspectBranch(process.cwd(), 'main', src === '-' ? undefined : src));
    } catch (e) {
      berrs = [`cannot inspect the branch: ${e.message}`];
    }
    if (berrs.length > 0) {
      process.stderr.write(`Rejected, nothing written to ${id}:\n${berrs.map((e) => `  - ${e}`).join('\n')}\n`);
      return 1;
    }
  }
  bd(['update', id, ...metadataArgs(handoff)]);
  const written = JSON.parse(bd(['show', id, '--json']))[0].metadata || {};
  const missing = [...KEYS.filter((k) => handoff[k] !== undefined), HANDOFF_AT].filter((k) => written[k] === undefined);
  if (missing.length > 0) {
    process.stderr.write(`Wrote ${id} but read-back is missing: ${missing.join(', ')}\n`);
    return 1;
  }
  process.stdout.write(`Handoff written to ${id} and read back (${[...KEYS.filter((k) => handoff[k] !== undefined), HANDOFF_AT].join(', ')}).\n`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { CONTRACT, branchErrors, inspectBranch, criteriaOf, reviewCriteriaOf, validateHandoff, metadataArgs, bd };
