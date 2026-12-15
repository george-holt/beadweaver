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
 *   claude [-p] <flags> --resume <uuid> "<prompt>"                             Send back... / retry / a merge-queue
 *                                                                              conflict or test failure sent back to the
 *                                                                              session (bw-eptd.8): revise and hand off again
 *
 * A resume in a worktree where the merge queue left a rebase paused on a conflict (bw-eptd.8) first finishes that
 * rebase, keeping the bead's own side (fake-conflict-session.js), as the real session is asked to. It writes nothing
 * real: the file it commits says it came from the scripted session.
 */

const { main } = require('./fake-session');
const { rebaseInProgress, resolveConflictSession } = require('./fake-conflict-session');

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
 *   BW_FAKE_DECISION_ONLY=id,...       that ask is a decision with no free-text question (handoff contract 6; bw-jbnb.12)
 *   BW_FAKE_SPEND=id:usd,...           the launch appends a cost-state line `usd` higher every 2 s while it lingers, into
 *                                        the transcript under CLAUDE_CONFIG_DIR: a runaway session (bw-jbnb.12)
 *   BW_FAKE_LIVE_ASK=id,...          the launch first raises BW_FAKE_LIVE_ASK_INPUT (an AskUserQuestion input, JSON)
 *                                        as tool_use_id BW_FAKE_LIVE_ASK_ID through the real ask MCP server its
 *                                        --mcp-config names, and waits live for the answer (bw-dbjw.6)
 *   BW_FAKE_TERMINAL_ASK=id,...        the launch works BW_FAKE_TERMINAL_ASK_AFTER seconds, then asks
 *                                        BW_FAKE_TERMINAL_ASK_INPUT (an AskUserQuestion input, JSON) in its own terminal,
 *                                        as a Lite session does since bw-eptd.7, its Claude Code session file under
 *                                        CLAUDE_CONFIG_DIR saying waiting until a number is typed (terminal-ask.js, bw-zdzd.5)
 *   BW_FAKE_OUTPUT={"id":{file,content}} what the session commits (fake-session.js sessionOutput)
 *   BW_FAKE_VALIDATION_LOOP=id,...     the launch asks for the GitHub validation with the real `bw validate`, fixes what it shows
 *                                        and asks again, or stops when the loop does (validation-loop-session.js, bw-tfwx.17)
 *   BW_FAKE_STAYS=id,...             the launch stays alive after its handoff, as an interactive claude idles at its
 *                                        prompt, until the cockpit closes its terminal on landing the bead (bw-zdzd.5)
 */
function plan(args, env, cwd) {
  const prompt = args[args.length - 1] ?? '';
  const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const resume = args.includes('--resume');
  let id;
  if (resume) {
    id = cwd.split(/[\\/]/).filter(Boolean).pop(); // run in the bead's worktree (.beads/worktrees/<id>), so its name is the bead id
  } else {
    // `/bw-dispatch <id>`, or the plugin's own `/beadweaver-kit:bw-dispatch[-stealth] <id>` in a Stealth repo (bw-dfsv.3, .8)
    id = /^\/(?:[\w-]+:)?bw-dispatch(?:-stealth)?\s+(\S+)/.exec(prompt)?.[1];
    if (!id) throw new Error(`fake claude: cannot tell which bead from: ${prompt}`);
  }
  const session = flag('--session-id') ?? flag('--resume');
  const argv = [id, ...(session ? ['--session-id', session] : [])];
  const linger = Number(Object.fromEntries(list(env.BW_FAKE_LINGERS).map((p) => p.split(':')))[id]);
  const stay = resume ? Number(env.BW_FAKE_RESUME_LINGER) : linger;
  if (stay > 0) argv.push('--linger', String(stay));
  if (list(env.BW_FAKE_NOHANDOFF_ALWAYS).includes(id) || (!resume && list(env.BW_FAKE_NOHANDOFF_LAUNCH).includes(id))) argv.push('--no-handoff');
  if (list(env.BW_FAKE_ASK).includes(id)) argv.push('--ask', id);
  if (list(env.BW_FAKE_DECISION_ONLY).includes(id)) argv.push('--decision-only');
  const spend = Object.fromEntries(list(env.BW_FAKE_SPEND).map((p) => p.split(':')))[id];
  if (!resume && spend !== undefined) argv.push('--spend', spend);
  let liveAsk;
  if (!resume && list(env.BW_FAKE_LIVE_ASK).includes(id)) {
    if (!env.BW_FAKE_LIVE_ASK_INPUT) throw new Error(`fake claude: BW_FAKE_LIVE_ASK names ${id} but BW_FAKE_LIVE_ASK_INPUT is not set`);
    liveAsk = { input: JSON.parse(env.BW_FAKE_LIVE_ASK_INPUT), toolUseId: env.BW_FAKE_LIVE_ASK_ID || `toolu_fake_${id}` };
  }
  let terminalAsk;
  if (!resume && list(env.BW_FAKE_TERMINAL_ASK).includes(id)) {
    if (!env.BW_FAKE_TERMINAL_ASK_INPUT) throw new Error(`fake claude: BW_FAKE_TERMINAL_ASK names ${id} but BW_FAKE_TERMINAL_ASK_INPUT is not set`);
    if (!env.CLAUDE_CONFIG_DIR) throw new Error('fake claude: BW_FAKE_TERMINAL_ASK writes a Claude Code session file: set CLAUDE_CONFIG_DIR to a temp directory');
    terminalAsk = { input: JSON.parse(env.BW_FAKE_TERMINAL_ASK_INPUT), afterSeconds: Number(env.BW_FAKE_TERMINAL_ASK_AFTER) || 0, configDir: env.CLAUDE_CONFIG_DIR, sessionId: session };
  }
  const stays = !resume && list(env.BW_FAKE_STAYS).includes(id) ? true : undefined;
  const validationLoop = !resume && list(env.BW_FAKE_VALIDATION_LOOP).includes(id) ? true : undefined;
  return { argv, ...(resume ? { revision: prompt } : {}), ...(liveAsk ? { liveAsk } : {}), ...(terminalAsk ? { terminalAsk } : {}), ...(stays ? { stays } : {}), ...(validationLoop ? { validationLoop } : {}) };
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
  if (p.terminalAsk) {
    const fs = require('node:fs');
    const { terminalAsk, writeSessionFile } = require('./terminal-ask');
    const { input, afterSeconds, configDir, sessionId } = p.terminalAsk;
    const facts = { configDir, pid: process.pid, sessionId, cwd: process.cwd() };
    // To the session log only: the terminal is on screen when Talk brings it forward, and shows just the question.
    const logFile = process.env.BW_SESSION_LOG;
    const say = (s) => logFile && fs.appendFileSync(logFile, `[scripted session ${new Date().toISOString()}] ${s}\n`);
    writeSessionFile({ ...facts, status: 'busy' });
    say(`${p.argv[0]}: working; asking in its terminal in ${afterSeconds}s`);
    if (afterSeconds) await new Promise((resolve) => setTimeout(resolve, afterSeconds * 1000));
    await terminalAsk({ ...facts, input, say });
  }
  if (p.validationLoop) {
    require('./validation-loop-session').run(p.argv);
    return;
  }
  main(p.argv);
  if (p.stays) {
    // Idle at the prompt until the cockpit closes the terminal on landing the bead: a stand-in that exits leaves a bare
    // shell in the worktree, which on Windows keeps the queue from removing it (bw-zdzd.5).
    require('./fake-session').sayer(process.env)(`[scripted session] ${p.argv[0]}: handed off; waiting at the prompt`);
    setInterval(() => {}, 60_000);
  }
}

/**
 * An AI review (bw-uvke.10, src/dispatch/aiReview.ts): `claude -p --output-format json --allowedTools ...` with the
 * review prompt, headed `bw-ai-review`, on stdin. Prints what `--output-format json` prints: the answer in `result`, the
 * cost in `total_cost_usd`. BW_FAKE_AI_REVIEW is the findings (a JSON list; default none), BW_FAKE_AI_REVIEW_COST the cost.
 */
function aiReview(args, env, stdin) {
  if (!args.includes('--output-format') || !args.includes('--allowedTools') || !stdin.startsWith('bw-ai-review')) return undefined;
  const findings = JSON.parse(env.BW_FAKE_AI_REVIEW || '[]');
  return JSON.stringify({ result: `Review done.\n${JSON.stringify({ findings })}`, total_cost_usd: Number(env.BW_FAKE_AI_REVIEW_COST ?? 0.05) });
}

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    // A launch carries --allowedTools too (its permission rules) on a terminal: reading stdin there would block forever, so
    // only the AI review's `-p --output-format json` shape is read (bw-uvke.16).
    const review = args.includes('--allowedTools') && args.includes('--output-format') ? aiReview(args, process.env, require('node:fs').readFileSync(0, 'utf8')) : undefined;
    if (review !== undefined) {
      console.log(review);
      process.exit(0);
    }
    // "Set up verification" (bw-xggx): an interactive session in the main checkout, not a bead launch.
    const setup = require('./fake-setup-session').setupScript(args[args.length - 1]);
    if (setup !== undefined) {
      require('./fake-setup-session').run(setup);
      process.exit(0);
    }
    const p = plan(args, process.env, process.cwd());
    if (p.revision !== undefined) {
      process.env.BW_FAKE_REVISION = p.revision;
      if (rebaseInProgress(process.cwd())) {
        resolveConflictSession(process.cwd());
      }
    }
    run(args, p).catch((err) => {
      console.error(`[fake claude] ${err.message}`);
      process.exitCode = 1;
    });
  } catch (err) {
    console.error(`[fake claude] ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = { plan, aiReview };
