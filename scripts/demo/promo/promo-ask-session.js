#!/usr/bin/env node
'use strict';

/*
 * A scripted stand-in for a dispatched, background Claude Code session, for promo shot 4 (bw-vzhd.22): "No windows
 * to watch. It comes forward when it needs you." Set as `beadweaver.lite.sessionCommand` (harness.js
 * askSessionSettings):
 *
 *   node <beadweaver>/scripts/demo/promo/promo-ask-session.js {id} {permissions} [--log <file>]
 *
 * `{permissions}` carries the real `--mcp-config <file>` the launcher builds, so this does what
 * `claude -p --permission-prompt-tool mcp__bw__approve` does for one AskUserQuestion: starts the real
 * scripts/dispatch/permission-server.js and calls `approve` over MCP (same mechanism as fake-rev4-ask-session.js and
 * fake-decision-session.js). The ask then stands under Needs you until the human answers it in the Ask form. Once
 * answered, it does what fake-session.js's done branch does: commits a placeholder file and hands off `done`.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const readline = require('node:readline');

/** The tool_use_id the scenario answers the ask by (`beadweaver.answerAsk <bead> <id>`, the Needs you row's verb). */
const TOOL_USE_ID = 'toolu_promo_shot4';

function askInput(id) {
  return {
    questions: [
      {
        question: `${id}: should the new greeting be chosen with a command-line flag or an environment variable?`,
        header: 'Option style',
        multiSelect: false,
        options: [
          { label: 'A flag', description: 'Explicit on every run: python greet.py --lang fr.' },
          { label: 'An environment variable', description: 'Set once per shell: GREET_LANG=fr.' },
        ],
      },
    ],
  };
}

function answeredLine(reply) {
  return `the human answered: ${reply?.result?.content?.[0]?.text ?? JSON.stringify(reply)}`;
}

function mcpConfigOf(argv) {
  const at = argv.indexOf('--mcp-config');
  if (at < 0 || !argv[at + 1]) throw new Error('no --mcp-config in the permission flags: not a background dispatched session');
  return JSON.parse(fs.readFileSync(argv[at + 1], 'utf8')).mcpServers.bw;
}

/** Prints `[scripted session] <s>` and, given `logFile`, appends it there too: a background session has no terminal. */
function sayer(logFile) {
  return (s) => {
    console.log(`[scripted session] ${s}`);
    if (logFile) fs.appendFileSync(logFile, `[scripted session ${new Date().toISOString()}] ${s}\n`);
  };
}

/**
 * Raises one AskUserQuestion `input` through the real ask MCP server named by `argv`'s `--mcp-config`, as
 * `claude -p --permission-prompt-tool mcp__bw__approve` would, and resolves once the human has answered it (logging
 * `answeredLine`). Shared with fake-claude.js's BW_FAKE_LIVE_ASK (the Dale cut's section 3, bw-dbjw.6).
 */
async function askOverMcp({ id, argv, input, toolUseId, say }) {
  const cfg = mcpConfigOf(argv);
  const child = spawn(cfg.command, cfg.args, { env: { ...process.env, ...cfg.env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  // The server's own complaints and its exit go to the same log: a background session has no terminal to show them.
  child.stderr.on('data', (d) => say(`ask server: ${String(d).trim()}`));
  child.on('error', (err) => say(`ask server failed to start: ${err.message}`));
  child.on('exit', (code) => say(`ask server exited (${code})`));
  const waiting = new Map();
  let next = 1;
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const m = JSON.parse(line);
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  });
  const call = (method, params) =>
    new Promise((resolve) => {
      const n = next++;
      waiting.set(n, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
    });
  say(`${id}: standing in for claude "/bw-dispatch ${id}"; asking before building`);
  await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'scripted-session', version: '1' } });
  say(`ask server ready (${cfg.command} ${cfg.args.join(' ')}, pipe ${(cfg.env || {}).BW_ASK_PIPE}); raising the question`);
  const reply = await call('tools/call', { name: 'approve', arguments: { tool_name: 'AskUserQuestion', input, tool_use_id: toolUseId } });
  say(answeredLine(reply));
  child.kill();
  return reply;
}

async function main(argv) {
  const li = argv.indexOf('--log');
  const say = sayer(li >= 0 ? argv.splice(li, 2)[1] : undefined);
  const id = argv[0];
  if (!id) throw new Error('usage: promo-ask-session.js <bead-id> <permission flags> [--log <file>]');
  await askOverMcp({ id, argv, input: askInput(id), toolUseId: TOOL_USE_ID, say });
  require('../fake-session').main([id]);
}

if (require.main === module) {
  setTimeout(() => process.exit(1), 15 * 60_000).unref();
  main(process.argv.slice(2)).catch((err) => {
    console.error(`[scripted session] ${err.message}`);
    process.exitCode = 1;
  });
}

module.exports = { TOOL_USE_ID, askInput, answeredLine, askOverMcp, sayer };
