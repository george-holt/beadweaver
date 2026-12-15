'use strict';

/*
 * The scripted session of the validation-loop demo (bw-tfwx.17): what a dispatched agent does with `bw validate`, minus the
 * thinking. fake-claude.js hands a bead named in BW_FAKE_VALIDATION_LOOP to `run` here instead of to fake-session.js's `main`.
 *
 * For its bead (validation-loop-scenario.js) it commits its first try, then, when the bead `asks`, runs the real
 * `node dist/bw.js validate <bead> windows-ci --reason ...` in the bead's worktree and reads the exit code the way an agent does:
 *   0  passed          -> hand off `done`
 *   1  failed          -> commit the next attempt (a fix) and ask again, saying what the cause was (--cause, --category)
 *   2  refused/stopped -> the loop has stopped and Beadweaver has marked the bead as waiting on the user: it stops and waits
 * A bead that does not ask commits and hands off at once; Beadweaver's verify runs the GitHub validation the gate requires.
 * It writes nothing real: the files it commits say they come from this script. It never pushes (Beadweaver's `bw validate` does).
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { repoRoot, show, ensureWorktree, writeHandoff, doneEvidence } = require('./fake-session');
const { BEADS, VALIDATION } = require('./validation-loop-scenario');

const BW = process.env.BW_CLI || path.join(__dirname, '..', '..', 'dist', 'bw.js');

function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=Scripted session', '-c', 'user.email=scripted@example.invalid', ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${(r.stderr || '').trim()}`);
  return r.stdout.trim();
}

const say = (s) => console.log(`[scripted session] ${s}`);

/** The `bw validate` command line for attempt `i` of `bead`: the first needs no cause, a later one says what broke last time. */
function validateArgs(bead, i) {
  const a = bead.attempts[i];
  return [
    BW,
    'validate',
    bead.id,
    VALIDATION.name,
    '--reason',
    i === 0 ? 'the change touches how paths are read; the Windows job is the one that can break' : 'fixed what the last run showed; asking again on the new commit',
    ...(i > 0 && a.cause ? ['--cause', a.cause.text, '--category', a.cause.category] : []),
  ];
}

/** Commits `attempt`'s file in `wt`; returns the new HEAD. */
function commitAttempt(wt, bead, i) {
  const a = bead.attempts[i];
  fs.mkdirSync(path.dirname(path.join(wt, a.file)), { recursive: true });
  fs.writeFileSync(path.join(wt, a.file), a.content);
  git(wt, 'add', a.file);
  git(wt, 'commit', '-q', '-m', i === 0 ? `Scripted session: ${bead.title}` : `Scripted session: fix ${bead.title} (attempt ${i + 1})`);
  return git(wt, 'rev-parse', 'HEAD');
}

/** Idles at the prompt, as an agent that has stopped to ask the user does: Beadweaver closes the terminal when the bead is dealt with. */
function waitForUser() {
  setInterval(() => {}, 60_000);
}

function run(argv, env = process.env) {
  const id = argv[0];
  const bead = BEADS.find((b) => b.id === id);
  if (!bead) throw new Error(`validation-loop-session: no scripted bead ${id}`);
  const root = repoRoot(process.cwd());
  process.chdir(root);
  const issue = show(id);
  const { wt } = ensureWorktree(root, id);
  // not the quoted line fake-session.js prints: the driver counts that one to see a session was resumed (a launch here prints this)
  say(`${id}: launched by the validation-loop script`);

  let last = 0;
  for (let i = 0; i < bead.attempts.length; i++) {
    last = i;
    const head = commitAttempt(wt, bead, i);
    say(`${id}: committed attempt ${i + 1} (${head.slice(0, 7)})`);
    if (!bead.asks) break;
    say(`${id}: $ bw validate ${id} ${VALIDATION.name}`);
    const r = spawnSync(process.execPath, validateArgs(bead, i), { cwd: wt, encoding: 'utf8', env });
    process.stdout.write(r.stdout || '');
    process.stderr.write(r.stderr || '');
    if (r.status === 0) break;
    if (r.status === 1 && i + 1 < bead.attempts.length) continue;
    say(`${id}: the validation loop stopped (exit ${r.status}); stopping to ask the user what to do`);
    waitForUser();
    return;
  }

  writeHandoff(
    id,
    {
      outcome: 'done',
      summary: `Scripted session committed ${bead.attempts[last].file}${bead.asks ? ` after ${last + 1} ${last === 0 ? 'try' : 'tries'} on ${VALIDATION.name}` : ''}.`,
      handoff: bead.asks
        ? `Scripted session: asked Beadweaver for ${VALIDATION.name}${last > 0 ? `, fixed what it showed and asked again (${last + 1} runs)` : ''}; the last run passed.`
        : `Scripted session: committed the change and handed off; ${VALIDATION.name} is required by the gate, so Beadweaver runs it at handoff.`,
      tests_touched: [],
      ac_evidence: doneEvidence(id, issue, bead.attempts[last].file, env),
    },
    wt,
  );
  say(`${id}: done`);
}

module.exports = { run, validateArgs };
