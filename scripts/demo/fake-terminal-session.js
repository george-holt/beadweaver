#!/usr/bin/env node
'use strict';

/*
 * A scripted stand-in for the interactive `claude` process of a dispatched session running in a
 * visible terminal (bw-zfkb.6, the terminal-sessions demo). Set as `beadweaver.lite.sessionCommand`:
 *
 *   node <beadweaver>/scripts/demo/fake-terminal-session.js {id} {permissions} [--log <file>]
 *
 * `{permissions}` is the real flag string the launcher builds for terminal mode (bw-zfkb.2):
 * `--permission-mode auto` (bw-tcpd, the human overriding bw-zfkb.1's original choice of `manual`),
 * the static `--allowedTools`/`--disallowedTools` lists and isolation flags, and no
 * `--mcp-config`/`--permission-prompt-tool` -- an interactive session gets no ask config either
 * way. This script reads those real lists to decide, for two commands, exactly what a real
 * interactive claude would do with them: one covered by `--allowedTools` runs with no prompt at
 * all (true of both modes); one covered by `--disallowedTools` (`git push`, forbidden in
 * human-merge mode -- a dispatched session never pushes, see CLAUDE.md) is refused outright, also
 * with no prompt -- the deny list was refused in every run of the bw-zfkb.1 spike, auto and manual
 * alike (docs/decisions/process.md 'interactive auto', and its bw-tcpd reversal). It does not call
 * any permission-prompt tool: there is none to call. It then does the
 * bead's work (scripted, as scripts/demo/fake-session.js does), writes a `done` handoff, and --
 * because an interactive claude stays at its prompt after /bw-dispatch finishes (bw-zfkb.3) --
 * waits on stdin for the literal `/exit` the extension sends to end the session, instead of
 * exiting on its own.
 */

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { criteriaOf } = require('../dispatch/handoff');
const { repoRoot, show, ensureWorktree, writeHandoff } = require('./fake-session');

function git(cwd, ...args) {
  const { spawnSync } = require('node:child_process');
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${(r.stderr || '').trim()}`);
  return r.stdout.trim();
}

/** One `--allowedTools`/`--disallowedTools` list: the quoted rule tokens up to the next `--` flag (permissions.ts's `quote()`). */
function toolList(flags, flagName) {
  const at = flags.indexOf(flagName);
  if (at < 0) return [];
  const out = [];
  for (let i = at + 1; i < flags.length && !flags[i].startsWith('--'); i++) out.push(flags[i]);
  return out;
}

/** Does `rule` (`Bash(git status:*)`, `Bash(npm *)`, `Bash(npm)`, as permissions.ts's ALLOWED/DENIED/DEFAULT_COMMANDS shape them) cover `command`? */
function ruleCovers(rule, command) {
  const m = /^(?:Bash|PowerShell)\((.+)\)$/.exec(rule);
  if (!m) return false;
  const body = m[1];
  const prefix = body.endsWith(':*') || body.endsWith(' *') ? body.slice(0, -2) : body;
  return command === prefix || command.startsWith(`${prefix} `) || command.startsWith(`${prefix}:`);
}

/**
 * `--forbidden <command>` (bw-vzhd.22, promo shot 8): the session tries a command the workspace's policy forbids. A
 * stand-in has no hook machinery, so it does what Claude Code does before any Bash call -- runs the project's own
 * configured PreToolUse hooks with the call on stdin (scripts/demo/promo/run-hooks.js) -- and prints the call and
 * the guard's denial the way Claude Code shows them. The command itself is never run. Throws when no hook denies:
 * the shot would otherwise film a refusal that did not happen.
 */
function attemptForbidden(projectDir, command, print, sessionId) {
  const { runPreToolUseHooks } = require('./promo/run-hooks');
  print(`● Bash(${command})`);
  const r = runPreToolUseHooks({ projectDir, command, ...(sessionId ? { sessionId } : {}) });
  if (!r.denied) {
    throw new Error(`no PreToolUse hook denied ${command} in ${projectDir}; the workspace's policy changed -- this demo is now lying`);
  }
  print(`  ⎿  PreToolUse:Bash hook denied this tool: ${r.reason}`);
  return r;
}

function main(argv) {
  const fi = argv.indexOf('--forbidden');
  const forbidden = fi >= 0 ? argv.splice(fi, 2)[1] : undefined;
  const li = argv.indexOf('--log');
  const logFile = li >= 0 ? argv.splice(li, 2)[1] : undefined;
  // --stay <seconds> (bw-eptd.2): how long to wait at the prompt after the handoff. The extension no longer sends
  // /exit at the handoff (the session stays alive until the bead lands), so the show-session demo keeps it up longer.
  const si = argv.indexOf('--stay');
  const staySeconds = si >= 0 ? Number(argv.splice(si, 2)[1]) : 60;
  const say = (s) => {
    console.log(`[scripted session] ${s}`);
    if (logFile) fs.appendFileSync(logFile, `[scripted session] ${s}\n`);
  };

  // A pause between phases: this script runs each phase in well under a second, too fast for a screenshot
  // (or a human watching the recording) to tell one from the next. Blocking, like fake-session.js's --linger.
  const pause = (seconds) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);

  const id = argv[0];
  if (!id) throw new Error('usage: fake-terminal-session.js <bead-id> <permission flags> [--log <file>]');
  const flags = argv.slice(1);
  const allowed = toolList(flags, '--allowedTools');
  const disallowed = toolList(flags, '--disallowedTools');

  say(`${id}: standing in for an interactive claude in its terminal (bw-zfkb.6 demo)`);
  const root = repoRoot(process.cwd());
  process.chdir(root);
  const bead = show(id);
  const { wt } = ensureWorktree(root, id);
  pause(3);

  const routine = 'git status';
  say(`$ ${routine}`);
  if (!allowed.some((r) => ruleCovers(r, routine))) {
    throw new Error(`${routine} is not covered by --allowedTools; the launcher's rules changed -- this demo is now lying`);
  }
  say(`${routine}: covered by the launch rules, not asked`);
  pause(3);

  const risky = `git push origin bead/${id}`;
  say(`$ ${risky}`);
  if (!disallowed.some((r) => ruleCovers(r, risky))) {
    throw new Error(`${risky} is not covered by --disallowedTools; the launcher's rules changed -- this demo is now lying`);
  }
  say(`${risky}: refused -- disallowed in human-merge mode (a dispatched session never pushes; bw-zfkb.1, bw-pcvv)`);
  pause(3);

  if (forbidden) {
    // The hooks see the session id a real dispatched session has: the bead's dispatch_session (the claim guard
    // checks it against the worktree's owner).
    const session = (show(id).metadata || {}).dispatch_session;
    attemptForbidden(
      wt,
      forbidden,
      (s) => {
        console.log(s);
        if (logFile) fs.appendFileSync(logFile, `${s}\n`);
      },
      typeof session === 'string' ? session : undefined,
    );
    pause(3);
  }

  const rel = path.join('scripted', `${id}.md`);
  fs.mkdirSync(path.join(wt, 'scripted'), { recursive: true });
  fs.writeFileSync(
    path.join(wt, rel),
    `# ${id}\n\nWritten by scripts/demo/fake-terminal-session.js, the scripted stand-in for an interactive claude in the terminal-sessions demo.\n` +
      `No real implementation of "${bead.title}" was attempted.\n`,
  );
  git(wt, 'add', rel);
  git(wt, '-c', 'user.name=Scripted session', '-c', 'user.email=scripted@example.invalid', 'commit', '-q', '-m', `Scripted session output for ${id}`);
  writeHandoff(
    id,
    {
      outcome: 'done',
      summary: `Scripted session committed ${rel.replace(/\\/g, '/')}; ran a routine command with no ask and had a risky one (${risky}) refused.`,
      handoff: 'Scripted session: no real work; the dispatcher verifies the handoff, reruns the configured tests and waits for a human merge.',
      tests_touched: [],
      // Handoff contract 4 (bw-phxb.9): a met entry for a criterion naming a command in backticks must carry check {command, exit}.
      ac_evidence: criteriaOf(bead.acceptance_criteria).map((criterion, i) => {
        const entry = { criterion: i + 1, met: true, evidence: 'scripted demo session (no real evidence)' };
        const named = /`([^`]+)`/.exec(criterion);
        return named ? { ...entry, check: { command: named[1], exit: 0 } } : entry;
      }),
    },
    wt,
  );
  say(`${id}: done; waiting at the prompt, as an interactive claude does after its handoff`);

  readline.createInterface({ input: process.stdin }).on('line', (line) => {
    if (line.trim() === '/exit') {
      say(`${id}: received /exit, ending`);
      process.exit(0);
    }
  });
  // Since bw-eptd.2 the session is kept alive after its handoff and closed when the bead lands; this is only a
  // safety net so a broken harness run does not leave the script running forever.
  setTimeout(() => {
    say(`${id}: still at the prompt after ${staySeconds}s, ending`);
    process.exit(0);
  }, staySeconds * 1000);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`[scripted session] ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = { toolList, ruleCovers, attemptForbidden };
