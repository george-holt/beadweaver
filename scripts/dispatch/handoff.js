#!/usr/bin/env node
'use strict';

/*
 * Validate a dispatch handoff and write it to the bead's metadata.
 * Contract: docs/design/conventions.md#handoff-metadata (key names: src/dispatch/conventions.ts).
 *
 * Usage:  node scripts/dispatch/handoff.js <bead-id> <handoff.json | ->
 *
 * The JSON is an object with: outcome (done|blocked|needs-input|no-change), summary, handoff, tests_touched
 * ([{test, reason}], may be empty), ac_evidence ([{criterion, met, evidence}]), and decision
 * (required when outcome is blocked or needs-input, refused when done -- see CONTRACT 6 below;
 * question is an optional legacy field). `criterion` is the 1-based number of the acceptance criterion;
 * criteria are the non-blank lines of the bead's acceptance_criteria with list markers stripped
 * (inline numbering "1. a 2. b 3. c" on one line is separate criteria, bw-xmqt; a plain one-paragraph
 * criteria field is one criterion). Every criterion needs exactly one entry.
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
 * CONTRACT 6 (bw-bmtp.1): a blocked or needs-input handoff carries a structured decision -- {ask (<=30 words), options
 * (2-4 of {label (<=6 words), consequence (<=25 words)}), recommendation ({option naming one of the options' labels, why
 * (<=25 words)}), if_unanswered (optional)} -- instead of (or alongside) the free-text question field, so the human reads
 * a decision with options, never an engineering log; decision is refused on a done handoff.
 * CONTRACT 7 (bw-jjmt): a criterion whose text starts with [after-merge] is a human step only possible once the queue has merged; its
 * met entry carries after_merge (the step a human does and what they should see) and done is accepted with it; after_merge on any
 * other criterion is refused.
 * bw-msxj.14 (no CONTRACT change: both optional, nothing a session must send moved): an ac_evidence entry may carry
 * points (array of non-empty strings, the Merge screen's bullets) and media (array of branch-relative .png/.gif/.mp4/.svg
 * paths shown inline under the criterion); a wrong type is refused.
 * bw-xncg.1 (no CONTRACT change: nothing a session sends moved): the same write moves the bead to dispatch-verifying,
 * replacing its dispatch-* label, unless it is held or the queues or cleanup own it (lib/handoff.js labelChange); the
 * labels are read back with the keys.
 * CONTRACT 8 (bw-mnwm): outcome no-change, for a bead that needs no change (already fixed, a duplicate, a wrong premise):
 * summary is the reason the user reads, tests_touched and ac_evidence are empty, decision is refused, and the worktree is
 * clean with no commits beyond main.
 * BW_HANDOFF_BD, when set, is a JS file run with node in place of `bd` (tests only).
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { resolveMainBranch, comparableRef } = require('../../kit/hooks/lib/main-branch.js');

const { integrityProblems, readChange } = require('../../kit/hooks/lib/test-integrity.js');
const { CONTRACT, HANDOFF_AT, KEYS, branchErrors, inspectBranch, criteriaOf, reviewCriteriaOf, afterMergeCriteriaOf, validateHandoff, metadataArgs, labelChange, labelArgs, labelErrors } = require('../../kit/hooks/lib/handoff.js');

/**
 * On Windows bd is an npm .cmd shim, which spawn cannot run without a shell, and a shell would
 * mangle free-text metadata values (&, %, quotes). Run the shim's bd.js with node directly.
 */
/** @returns {[string, string[]]} */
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

/** A git runner for `cwd` returning stdout, as readChange takes it (bw-kakc). */
function gitIn(cwd) {
  return (...a) => {
    const r = spawnSync('git', ['-C', cwd, '-c', 'core.quotepath=off', ...a], { encoding: 'utf8', maxBuffer: 1 << 28 });
    if (r.status !== 0) throw new Error(`git ${a[0]} failed: ${r.stderr || r.error}`);
    return r.stdout;
  };
}

const DEMO_MEDIA_KEY = 'demo_media';

/**
 * The repo-relative folder of bead `id`'s demo (`.beads/bw-media/<id>`, in the main checkout, shared by every worktree)
 * when it holds a file, else undefined. A bead worktree sits at `<main>/.beads/worktrees/<id>`; any other `cwd` is taken
 * to be the main checkout. Same layout as src/dispatch/demoMedia.ts and scripts/demo/media-dir.js.
 */
function demoMediaPath(id, cwd) {
  const at = cwd.replace(/\\/g, '/').toLowerCase().indexOf('/.beads/worktrees/');
  const main = at < 0 ? cwd : cwd.slice(0, at);
  const rel = `.beads/bw-media/${id}`;
  const hasFile = (dir) => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).some((e) => e.isFile() || (e.isDirectory() && hasFile(path.join(dir, e.name))));
    } catch {
      return false;
    }
  };
  return hasFile(path.join(main, ...rel.split('/'))) ? rel : undefined;
}

/**
 * `io` replaces the process's bd, git branch reader and output streams; the extension-host parity test runs main
 * in-process with fakes (handoffParity.test.ts, bw-xncg.1), since that tier may not start a process.
 */
function main(argv, io = {}) {
  const run = io.bd || bd;
  // The default reader measures against the repo's own main branch (bw-ktag); resolved only here, so an injected reader spawns nothing.
  const inspect = io.inspectBranch || ((cwd, base, ignoreFile) => inspectBranch(cwd, base || comparableRef(cwd, resolveMainBranch(cwd) || 'main'), ignoreFile));
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const [id, src] = argv;
  if (!id || !src) {
    stderr.write('Usage: node scripts/dispatch/handoff.js <bead-id> <handoff.json | ->\n');
    return 2;
  }
  let handoff;
  try {
    handoff = JSON.parse(fs.readFileSync(src === '-' ? 0 : src, 'utf8'));
  } catch (e) {
    stderr.write(`Rejected: cannot read handoff JSON: ${e.message}\n`);
    return 1;
  }
  const bead = JSON.parse(run(['show', id, '--json']))[0];
  const errs = validateHandoff(handoff, bead.acceptance_criteria);
  if (errs.length > 0) {
    stderr.write(`Rejected, nothing written to ${id}:\n${errs.map((e) => `  - ${e}`).join('\n')}\n`);
    return 1;
  }
  if (handoff.outcome === 'done' || handoff.outcome === 'no-change') {
    let berrs;
    try {
      berrs = branchErrors(handoff.outcome, inspect(process.cwd(), undefined, src === '-' ? undefined : src));
    } catch (e) {
      berrs = [`cannot inspect the branch: ${e.message}`];
    }
    if (berrs.length > 0) {
      stderr.write(`Rejected, nothing written to ${id}:\n${berrs.map((e) => `  - ${e}`).join('\n')}\n`);
      return 1;
    }
  }
  if (handoff.outcome === 'done') {
    // bw-kakc: the same test-integrity verdict verify will give, before anything is written.
    let ierrs = [];
    try {
      // An injected branch reader means a fake branch: there is no real diff to read unless the test supplies one.
      const change = io.readChange ? io.readChange() : io.inspectBranch ? undefined : readChange(gitIn(process.cwd()), comparableRef(process.cwd(), resolveMainBranch(process.cwd()) || 'main'));
      if (change) ierrs = integrityProblems({ ...change, touched: handoff.tests_touched });
    } catch (e) {
      ierrs = []; // cannot read the diff here: verify still checks it
    }
    if (ierrs.length > 0) {
      stderr.write(`Rejected, nothing written to ${id} (test-integrity, as verify would reject it):\n${ierrs.map((e) => `  - ${e}`).join('\n')}\n`);
      return 1;
    }
  }
  // One write: the handoff keys, handoff_at and the move to dispatch-verifying (bw-xncg.1).
  const change = labelChange(bead.labels);
  // bw-vbsy.1: the demo's path is evidence too: recorded when the shared folder holds files.
  const demo = demoMediaPath(id, io.cwd || process.cwd());
  const demoArgs = demo ? ['--set-metadata', `${DEMO_MEDIA_KEY}=${demo}`] : [];
  // bw-mnwm: an earlier blocked handoff's ask is not this one's, and no-change writes none over it.
  const unset = handoff.outcome === 'no-change' ? ['decision', 'question'].filter((k) => handoff[k] === undefined && bead.metadata?.[k] !== undefined) : [];
  run(['update', id, ...metadataArgs(handoff), ...unset.flatMap((k) => ['--unset-metadata', k]), ...demoArgs, ...labelArgs(bead.labels)]);
  const after = JSON.parse(run(['show', id, '--json']))[0];
  const written = after.metadata || {};
  const missing = [...KEYS.filter((k) => handoff[k] !== undefined), HANDOFF_AT, ...(demo ? [DEMO_MEDIA_KEY] : [])].filter((k) => written[k] === undefined);
  if (missing.length > 0) {
    stderr.write(`Wrote ${id} but read-back is missing: ${missing.join(', ')}\n`);
    return 1;
  }
  const lerrs = labelErrors(change, after.labels);
  if (lerrs.length > 0) {
    stderr.write(`Wrote ${id} but the labels read back wrong: ${lerrs.join('; ')}\n`);
    return 1;
  }
  const moved = change ? `; now ${change.add}` : '; labels kept';
  stdout.write(`Handoff written to ${id} and read back (${[...KEYS.filter((k) => handoff[k] !== undefined), HANDOFF_AT].join(', ')}${moved}).\n`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { CONTRACT, demoMediaPath, branchErrors, inspectBranch, criteriaOf, reviewCriteriaOf, afterMergeCriteriaOf, validateHandoff, metadataArgs, bd, main };
