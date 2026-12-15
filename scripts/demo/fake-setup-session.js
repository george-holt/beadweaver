#!/usr/bin/env node
'use strict';

/*
 * A scripted stand-in for the "Set up verification" Claude session (bw-xggx, bw-thax.3). Beadweaver opens it in a terminal of
 * the main checkout as `claude <flags> --plugin-dir <dir> "/beadweaver-kit:setup-verification <script> [<table>]"`; a
 * claude.cmd running scripts/demo/fake-claude.js first on PATH sends that command line here. It reads the repo the way the real
 * session is allowed to, says what it will write, and writes the commands in BW_FAKE_GATE_COMMANDS (comma-separated, each made
 * only of the characters the permission layer allows) through the REAL set-gate-commands script named in its prompt, then
 * prints what the script read back. Only the conversation is scripted; the write is real.
 */

const { execFileSync } = require('node:child_process');

/** `/setup-verification <script> [<table>]` (optionally plugin-prefixed): the script path, or undefined for any other prompt. */
function setupScript(prompt) {
  return /^\/(?:[\w-]+:)?setup-verification\s+(\S+)/.exec(prompt ?? '')?.[1];
}

function run(script, env = process.env, cwd = process.cwd()) {
  const commands = (env.BW_FAKE_GATE_COMMANDS ?? '').split(',').map((c) => c.trim()).filter(Boolean);
  if (commands.length === 0) throw new Error('fake setup session: set BW_FAKE_GATE_COMMANDS');
  const say = (s) => console.log(s);
  say('Set up verification');
  say('');
  say(`I looked at ${cwd}: a new repository with no build or test scripts of its own yet.`);
  say('Beadweaver refuses to start a bead until it knows how to check the work. Agreed with the user:');
  for (const c of commands) say(`  - ${c}`);
  say('');
  say('Writing them through the one script I may write with.');
  const out = execFileSync(process.execPath, [script, '--', ...commands], { cwd, env, encoding: 'utf8' });
  say(out.trimEnd());
  say('');
  say('Done. Beadweaver will run these when a bead hands off. The user can change them any time with "Beadweaver: Set Up Validations...".');
  return commands;
}

module.exports = { setupScript, run };
