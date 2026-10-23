#!/usr/bin/env node
'use strict';

/*
 * A scripted stand-in for the `claude` executable, for the [review] demo (scripts/demo/run-review-demo.js) and the
 * dispatcher-reliability demo (run-reliability-demo.js), which put a claude.cmd running this first on PATH. Unlike
 * beadweaver.lite.sessionCommand, a stand-in `claude` leaves the extension on its real launch and resume paths (a custom
 * sessionCommand cannot be resumed, so Send back... and the failed-verify retry would be refused). Three shapes of command
 * line reach it:
 *
 *   claude -p <flags> --session-id <uuid> "/bw-dispatch <id> [handoff path]"   a launch: do what fake-session.js does
 *   claude -p <flags> --resume <uuid> "<prompt>"                               Send back... / retry: revise and hand off again
 *   claude -p <flags> "A rebase of <id>'s branch onto main is paused..."       a merge-queue conflict-resolution session
 *                                                                              (bw-hvjk AC3; see fake-conflict-session.js)
 *
 * It writes nothing real: the file it commits says it came from the scripted session.
 */

const { main } = require('./fake-session');
const { resolveConflictSession } = require('./fake-conflict-session');

/** Matches `conflictResolutionPrompt`'s own first line (src/dispatch/conflictResolution.ts): the one shape besides a
 * launch or a resume that reaches this stand-in. The real command line has gone through `inert()` (retry.ts) first,
 * which strips the apostrophe in "<id>'s branch" down to a bare space (not "'s") -- `.{0,3}` bridges that gap
 * instead of assuming the literal "'s", so this still matches the actual, escaped prompt text. */
const CONFLICT_PROMPT = /^A rebase of \S+.{0,3}branch onto main is paused/;

/** Whether a command line's final argument (its prompt) is a conflict-resolution session, not a launch or a resume. */
function isConflictPrompt(args) {
  return !args.includes('--resume') && CONFLICT_PROMPT.test(args[args.length - 1] ?? '');
}

const list = (v) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);

/**
 * What a command line asks the scripted session to do, from the arguments, the environment and the working directory:
 * { argv for fake-session's main, revision for a resume }. Per-bead knobs in the environment (reliability demo, bw-qygp.2):
 *   BW_FAKE_LINGERS=id:seconds,...      how long a launch stays alive before it hands off
 *   BW_FAKE_RESUME_LINGER=seconds       how long a resume stays alive before it hands off
 *   BW_FAKE_NOHANDOFF_LAUNCH=id,...     the launch ends without a handoff (a resume hands off)
 *   BW_FAKE_NOHANDOFF_ALWAYS=id,...     the launch and every resume end without a handoff
 *   BW_FAKE_ASK=id,...                 every run (launch or resume) carries fake-session's own
 *                                        --ask <id>, which asks a question unless the bead's
 *                                        notes already carry the human's answer (bw-auda.3)
 *   BW_FAKE_LIVE_ASK=id,...            the launch first raises BW_FAKE_LIVE_ASK_INPUT (an AskUserQuestion input, JSON)
 *                                        as tool_use_id BW_FAKE_LIVE_ASK_ID through the real ask MCP server its
 *                                        --mcp-config names, and waits live for the answer (bw-dbjw.6)
 *   BW_FAKE_OUTPUT={"id":{file,content}} what the session commits (fake-session.js sessionOutput)
 */
function plan(args, env, cwd) {
  const prompt = args[args.length - 1] ?? '';
  const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const resume = args.includes('--resume');
  let id;
  if (resume) {
    id = cwd.split(/[\\/]/).filter(Boolean).pop(); // run in the bead's worktree (.beads/worktrees/<id>), so its name is the bead id
  } else {
    id = /^\/bw-dispatch\s+(\S+)/.exec(prompt)?.[1];
    if (!id) throw new Error(`fake claude: cannot tell which bead from: ${prompt}`);
  }
  const session = flag('--session-id') ?? flag('--resume');
  const argv = [id, ...(session ? ['--session-id', session] : [])];
  const linger = Number(Object.fromEntries(list(env.BW_FAKE_LINGERS).map((p) => p.split(':')))[id]);
  const stay = resume ? Number(env.BW_FAKE_RESUME_LINGER) : linger;
  if (stay > 0) argv.push('--linger', String(stay));
  if (list(env.BW_FAKE_NOHANDOFF_ALWAYS).includes(id) || (!resume && list(env.BW_FAKE_NOHANDOFF_LAUNCH).includes(id))) argv.push('--no-handoff');
  if (list(env.BW_FAKE_ASK).includes(id)) argv.push('--ask', id);
  let liveAsk;
  if (!resume && list(env.BW_FAKE_LIVE_ASK).includes(id)) {
    if (!env.BW_FAKE_LIVE_ASK_INPUT) throw new Error(`fake claude: BW_FAKE_LIVE_ASK names ${id} but BW_FAKE_LIVE_ASK_INPUT is not set`);
    liveAsk = { input: JSON.parse(env.BW_FAKE_LIVE_ASK_INPUT), toolUseId: env.BW_FAKE_LIVE_ASK_ID || `toolu_fake_${id}` };
  }
  return { argv, ...(resume ? { revision: prompt } : {}), ...(liveAsk ? { liveAsk } : {}) };
}

/** Raises `p.liveAsk` over the launch's own ask server first, when there is one, then runs the session. */
async function run(args, p) {
  if (p.liveAsk) {
    const { askOverMcp, sayer } = require('./promo/promo-ask-session');
    const logFile = process.env.BW_SESSION_LOG;
    await askOverMcp({ id: p.argv[0], argv: args, ...p.liveAsk, say: sayer(logFile) });
    // A background session has no terminal: what the rest of it prints also goes to the same log, so a demo can see why
    // it stopped. Appended directly: sayer prints through console.log, which this replaces.
    if (logFile) {
      const fs = require('node:fs');
      for (const name of ['log', 'error']) {
        const original = console[name].bind(console);
        console[name] = (...a) => {
          original(...a);
          fs.appendFileSync(logFile, `[scripted session ${new Date().toISOString()}] ${name === 'error' ? 'error: ' : ''}${a.join(' ')}\n`);
        };
      }
    }
  }
  main(p.argv);
}

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    if (isConflictPrompt(args)) {
      resolveConflictSession(process.cwd());
    } else {
      const p = plan(args, process.env, process.cwd());
      if (p.revision !== undefined) process.env.BW_FAKE_REVISION = p.revision;
      run(args, p).catch((err) => {
        console.error(`[fake claude] ${err.message}`);
        process.exitCode = 1;
      });
    }
  } catch (err) {
    console.error(`[fake claude] ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = { plan, isConflictPrompt };
