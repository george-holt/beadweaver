#!/usr/bin/env node
'use strict';

/*
 * A scripted stand-in for a dispatched Claude session, for the unattended Lite v0 demo
 * (scripts/demo/run-lite-v0.js). Set as `beadweaver.lite.sessionCommand`:
 *
 *   node <beadweaver>/scripts/demo/fake-session.js {id} [--ask <id>[,<id>...]]
 *
 * Run from the bead repo (a first launch) or the bead's worktree (a relaunch). It does what a real
 * session's /bw-dispatch does, minus the thinking: makes the bead's worktree (`.beads/worktrees/<id>`,
 * branch `bead/<id>`) and stamps it in metadata, then writes a handoff through
 * scripts/dispatch/handoff.js. A bead named in --ask whose notes carry no answer yet gets a
 * `needs-input` handoff; anything else gets one committed file and a `done` handoff with evidence
 * for every acceptance criterion. It never claims, merges or closes. It writes nothing real: the
 * committed file says it came from this script.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { bd, criteriaOf, reviewCriteriaOf, afterMergeCriteriaOf } = require('../dispatch/handoff');

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${(r.stderr || '').trim()}`);
  return r.stdout.trim();
}

/** The main checkout, from either it or one of its worktrees. */
function repoRoot(cwd) {
  return path.dirname(git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'));
}

function show(id) {
  const out = bd(['show', id, '--json']);
  const v = JSON.parse(out);
  return Array.isArray(v) ? v[0] : v;
}

function ensureWorktree(root, id) {
  const wt = path.join(root, '.beads', 'worktrees', id).replace(/\\/g, '/');
  const branch = `bead/${id}`;
  if (!fs.existsSync(wt)) {
    const exists = spawnSync('git', ['rev-parse', '--verify', '--quiet', branch], { cwd: root }).status === 0;
    git(root, 'worktree', 'add', ...(exists ? [wt, branch] : ['-b', branch, wt, 'main']));
  }
  bd(['update', id, '--set-metadata', `git_worktree_path=${wt}`, '--set-metadata', `git_branch=${branch}`]);
  return { wt, branch };
}

function writeHandoff(id, handoff, cwd) {
  const file = path.join(os.tmpdir(), `fake-session-${id}-${process.pid}.json`);
  fs.writeFileSync(file, JSON.stringify(handoff, null, 2));
  try {
    const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'dispatch', 'handoff.js'), id, file], { encoding: 'utf8', stdio: 'inherit', cwd });
    if (r.status !== 0) throw new Error(`handoff.js rejected the handoff for ${id}`);
  } finally {
    fs.rmSync(file, { force: true });
  }
}

/** `--linger <seconds>`: how long the session stays alive before it hands off (a demo needs it visibly in flight). */
function lingerSeconds(argv) {
  const at = argv.indexOf('--linger');
  const n = at >= 0 ? Number(argv[at + 1]) : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** The line a harness reads from the session's log: its pid (to see whether it outlives a window) and the session id it was given. */
function sessionFacts(argv, pid) {
  const at = argv.indexOf('--session-id');
  return `[scripted session] ${argv[0]}: pid ${pid}, session ${at >= 0 && argv[at + 1] ? argv[at + 1] : '(none)'}`;
}

/**
 * Where a scripted session's cost transcript goes (bw-jbnb.12): the same `<config dir>/projects/<worktree slug>/<session>.jsonl`
 * the extension's spend alert reads (src/views/sessionOutput.ts transcriptPath). Refuses without CLAUDE_CONFIG_DIR, so a
 * scripted session never writes into the real ~/.claude.
 */
function spendTranscriptPath(env, worktree, session) {
  if (!env.CLAUDE_CONFIG_DIR) throw new Error('--spend needs CLAUDE_CONFIG_DIR set to a throwaway directory');
  if (!session) throw new Error('--spend needs the session id (--session-id)');
  return path.join(env.CLAUDE_CONFIG_DIR, 'projects', worktree.replace(/[^A-Za-z0-9]/g, '-'), `${session}.jsonl`);
}

/** One transcript line with the session's cumulative cost, in Claude Code's own `cost-state` shape (src/dispatch/capacity.ts usageFromTranscript). */
function costStateRow(totalUsd) {
  const usd = Math.round(totalUsd * 100) / 100;
  return JSON.stringify({ type: 'cost-state', totalCostUSD: usd, modelUsage: { 'claude-opus-5-5': { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: usd } } });
}

/** Lingers `seconds`, appending a cost-state line `usdPerStep` higher every 2 s: a session whose spend keeps climbing. */
function lingerSpending(file, seconds, usdPerStep) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const end = Date.now() + seconds * 1000;
  for (let total = usdPerStep; Date.now() < end; total += usdPerStep) {
    fs.appendFileSync(file, costStateRow(total) + '\n');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
  }
}

/** The needs-input handoff: a structured decision (contract 6), plus the legacy free-text question unless `decisionOnly`. */
function askHandoff(id, bead, decisionOnly) {
  return {
    outcome: 'needs-input',
    summary: 'Nothing built yet: the bead leaves a choice open.',
    handoff: 'Scripted session: stops before building and asks, as a real session would on an unspecified choice.',
    ...(decisionOnly ? {} : { question: `Which languages should ${id} support, and should the choice be a flag or an environment variable?` }),
    // Decision handoff contract (bw-bmtp.1): a blocked/needs-input handoff needs a structured decision, not only
    // the free-text question above.
    decision: {
      ask: `Which languages should ${id} support, and a flag or an env var to choose one?`,
      options: [
        { label: 'English, French, Spanish; a flag', consequence: 'Three languages, selected with --lang; simplest to build and test.' },
        { label: 'English, French, Spanish; an env var', consequence: 'Same three languages, selected by an environment variable instead.' },
      ],
      recommendation: { option: 'English, French, Spanish; a flag', why: 'A flag is explicit per invocation and needs no environment setup.' },
    },
    tests_touched: [],
    ac_evidence: criteriaOf(bead.acceptance_criteria).map((_, i) => ({ criterion: i + 1, met: false, evidence: 'not started: waiting on an answer', attempt: { command: '(scripted session)', exit: 0, output_tail: '' } })),
  };
}

/**
 * BW_FAKE_QUIET (the explainer film's harness, bw-decx): the session prints no `[scripted session]` line, so its terminal
 * shows only what a real one would -- the question and the typed answer. Unset, every other demo prints as before.
 */
const isQuiet = (env) => Boolean(env.BW_FAKE_QUIET) && env.BW_FAKE_QUIET !== '0';

/** A `console.log` that prints nothing under BW_FAKE_QUIET. */
const sayer = (env) => (isQuiet(env) ? () => {} : (s) => console.log(s));

/** The done handoff's Handoff paragraph: BW_FAKE_HANDOFF when the harness supplies one (as BW_FAKE_COMMIT_MESSAGE does the commit message), else the scripted default. */
const handoffText = (env) => env.BW_FAKE_HANDOFF || 'Scripted session: no real work; the dispatcher verifies the handoff, reruns the configured tests and waits for a human merge.';

const SHARED_FILE = 'shared_feature.py';

/**
 * Which file a session's scripted commit writes, and its content. Normally each bead writes its own
 * `scripted/<id>.md`, so independent beads never conflict. `BW_FAKE_SHARED_EDIT` (a comma list of ids,
 * bw-vzhd.13 promo shot 5) names ids that instead all write the SAME file with id-specific content, so
 * two independently-branched beads conflict when one is rebased onto main after the other has merged.
 */
function sessionOutput(id, bead, env) {
  // BW_FAKE_OUTPUT (JSON, { "<id>": { file, content } }; the Dale cut's section 3, bw-dbjw.6): the bead commits exactly this file.
  const given = env.BW_FAKE_OUTPUT ? JSON.parse(env.BW_FAKE_OUTPUT)[id] : undefined;
  if (given) {
    // `also`: more files the same commit carries ({ file, content }; the explainer's hello app, bw-harn)
    return { rel: given.file, content: given.content, also: given.also ?? [] };
  }
  const shared = (env.BW_FAKE_SHARED_EDIT || '').split(',').map((s) => s.trim()).filter(Boolean).includes(id);
  if (shared) {
    return { rel: SHARED_FILE, content: `# ${SHARED_FILE}\n# claimed by ${id}\ndef feature():\n    return "${id}"\n` };
  }
  return {
    rel: path.join('scripted', `${id}.md`),
    content:
      `# ${id}\n\nWritten by scripts/demo/fake-session.js, the scripted stand-in for a Claude session in the Lite v0 demo.\n` +
      `No real implementation of "${bead.title}" was attempted.\n` +
      // a resumed session (scripts/demo/fake-claude.js, Send back...) changes the file, so there is something to commit
      (env.BW_FAKE_REVISION ? `\nRevised after the reviewer's note:\n${env.BW_FAKE_REVISION}\n` : ''),
  };
}

/**
 * BW_FAKE_EVIDENCE (JSON, { "<id>": { files: [{ rel, from }], criteria: { "<n>": { evidence, media } } } }; the
 * explainer film's Steering, George 2026-11-20): the evidence a bead is given -- per criterion its text, media (paths
 * the decision screen shows inline, bw-msxj.14) and `review` note, and the files to commit at those paths.
 */
const givenEvidence = (id, env) => (env.BW_FAKE_EVIDENCE ? JSON.parse(env.BW_FAKE_EVIDENCE)[id] : undefined) ?? {};
const evidenceFiles = (id, env) => givenEvidence(id, env).files ?? [];

/** A done handoff's ac_evidence for `bead`: one met entry per criterion, `rel` the file it committed. */
function doneEvidence(id, bead, rel, env) {
  const given = givenEvidence(id, env).criteria ?? {};
  return criteriaOf(bead.acceptance_criteria).map((criterion, i) => {
    const entry = { criterion: i + 1, met: true, evidence: given[i + 1]?.evidence ?? 'scripted demo session (no real evidence)' };
    // A criterion naming a backticked command must carry check {command, exit} (handoff contract 4, bw-phxb.9); this one is scripted, not run.
    const named = /`([^`]+)`/.exec(criterion);
    if (named) {
      entry.check = { command: named[1], exit: 0 };
    }
    if (given[i + 1]?.media) {
      entry.media = given[i + 1].media;
    }
    // an [after-merge] criterion is a human step once merged: the entry names the step and what to see (contract 7, bw-jjmt)
    if (afterMergeCriteriaOf(bead.acceptance_criteria).includes(i + 1)) {
      return { ...entry, after_merge: `Open ${rel.replace(/\\/g, '/')} on main and check it is there` };
    }
    // a [review] criterion is judged by a human at Merge: point at the committed file to judge (bw-puwb.4)
    return reviewCriteriaOf(bead.acceptance_criteria).includes(i + 1) ? { ...entry, review: given[i + 1]?.review ?? `${rel.replace(/\\/g, '/')}: read it and judge whether it satisfies the criterion` } : entry;
  });
}

function main(argv) {
  const id = argv[0];
  if (!id) throw new Error('usage: fake-session.js <bead-id> [--ask <id>[,<id>...]]');
  const at = argv.indexOf('--ask');
  const ask = at >= 0 && argv[at + 1] ? argv[at + 1].split(',') : [];

  const say = sayer(process.env);
  say(`[scripted session] ${id}: standing in for claude "/bw-dispatch ${id}"`);
  say(sessionFacts(argv, process.pid));
  const root = repoRoot(process.cwd());
  process.chdir(root);
  const bead = show(id);
  const { wt } = ensureWorktree(root, id);
  const answered = /answer/i.test(bead.notes || '');
  const linger = lingerSeconds(argv);
  const spendAt = argv.indexOf('--spend');
  const spend = spendAt >= 0 ? Number(argv[spendAt + 1]) : 0;
  if (linger > 0 && spend > 0) {
    const sessionAt = argv.indexOf('--session-id');
    const file = spendTranscriptPath(process.env, wt, sessionAt >= 0 ? argv[sessionAt + 1] : undefined);
    say(`[scripted session] ${id}: working for ${linger}s, spending $${spend} every 2s into ${file}`);
    lingerSpending(file, linger, spend);
  } else if (linger > 0) {
    say(`[scripted session] ${id}: working for ${linger}s`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, linger * 1000);
  }

  if (argv.includes('--no-handoff')) {
    // A session that dies or gives up: the worktree exists, nothing was committed, no handoff was written (reliability demo).
    say(`[scripted session] ${id}: ended without writing a handoff`);
    return;
  }

  if (ask.includes(id) && !answered) {
    writeHandoff(id, askHandoff(id, bead, argv.includes('--decision-only')), wt);
    say(`[scripted session] ${id}: asked a question (needs-input)`);
    return;
  }

  const { rel, content, also = [] } = sessionOutput(id, bead, process.env);
  for (const f of [{ file: rel, content }, ...also]) {
    fs.mkdirSync(path.dirname(path.join(wt, f.file)), { recursive: true });
    fs.writeFileSync(path.join(wt, f.file), f.content);
    git(wt, 'add', f.file);
  }
  // Nothing staged: the file already says this (a resume that only finished a paused rebase, keeping this bead's own
  // side, bw-eptd.8). The branch already carries the work, so there is nothing to commit, only the handoff to write.
  if (spawnSync('git', ['diff', '--cached', '--quiet'], { cwd: wt }).status !== 0) {
    git(wt, '-c', 'user.name=Scripted session', '-c', 'user.email=scripted@example.invalid', 'commit', '-q', '-m', process.env.BW_FAKE_COMMIT_MESSAGE || `Scripted session output for ${id}`);
  }
  // Evidence files the bead is given (BW_FAKE_EVIDENCE: the explainer film's screenshots), committed with its output.
  for (const f of evidenceFiles(id, process.env)) {
    fs.mkdirSync(path.dirname(path.join(wt, f.rel)), { recursive: true });
    fs.copyFileSync(f.from, path.join(wt, f.rel));
    git(wt, 'add', f.rel);
  }
  if (evidenceFiles(id, process.env).length && spawnSync('git', ['diff', '--cached', '--quiet'], { cwd: wt }).status !== 0) {
    git(wt, '-c', 'user.name=Scripted session', '-c', 'user.email=scripted@example.invalid', 'commit', '-q', '-m', `Evidence for ${id}`);
  }
  writeHandoff(id, {
    outcome: 'done',
    // BW_FAKE_SUMMARY (the explainer film's harness, bw-kjyw): the decision screen's Summary in the session's own words.
    summary: process.env.BW_FAKE_SUMMARY || `Scripted session committed ${rel.replace(/\\/g, '/')}${answered ? ' after the answer in the notes' : ''}.`,
    handoff: handoffText(process.env),
    tests_touched: [],
    ac_evidence: doneEvidence(id, bead, rel, process.env),
  }, wt); // handoff.js inspects the branch of its cwd: the bead's worktree, not the main checkout
  say(`[scripted session] ${id}: done`);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`[scripted session] ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = { isQuiet, sayer, handoffText, lingerSeconds, sessionFacts, sessionOutput, spendTranscriptPath, costStateRow, askHandoff, doneEvidence, evidenceFiles, main, repoRoot, show, ensureWorktree, writeHandoff };
