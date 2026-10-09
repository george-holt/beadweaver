#!/usr/bin/env node
'use strict';

/*
 * A scripted stand-in for the `claude` executable, for the [review] demo (scripts/demo/run-review-demo.js), which
 * puts a claude.cmd running this first on PATH. Unlike beadweaver.lite.sessionCommand, a stand-in `claude` leaves the
 * extension on its real launch and resume paths (a custom sessionCommand cannot be resumed, so Send back... would be
 * refused). Two shapes of command line reach it:
 *
 *   claude -p <flags> --session-id <uuid> "/bw-dispatch <id> [handoff path]"   a launch: do what fake-session.js does
 *   claude -p <flags> --resume <uuid> "<prompt>"                               Send back...: revise and hand off again
 *
 * It writes nothing real: the file it commits says it came from the scripted session.
 */

const path = require('node:path');
const { main } = require('./fake-session');

const args = process.argv.slice(2);
const prompt = args[args.length - 1] ?? '';
try {
  if (args.includes('--resume')) {
    // run in the bead's worktree (.beads/worktrees/<id>), so its name is the bead id
    process.env.BW_FAKE_REVISION = prompt;
    main([path.basename(process.cwd())]);
  } else {
    const m = /^\/bw-dispatch\s+(\S+)/.exec(prompt);
    if (!m) throw new Error(`fake claude: cannot tell which bead from: ${prompt}`);
    main([m[1]]);
  }
} catch (err) {
  console.error(`[fake claude] ${err.message}`);
  process.exitCode = 1;
}
