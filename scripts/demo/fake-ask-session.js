#!/usr/bin/env node
'use strict';

/*
 * A scripted stand-in for the Claude Code process of a dispatched session, for the ask-live demo
 * (scripts/demo/run-ask-demo.js). Set as `beadweaver.lite.sessionCommand`:
 *
 *   node <beadweaver>/scripts/demo/fake-ask-session.js {id} {permissions}; exit
 *
 * `{permissions}` is the real flag string the launcher builds, so it carries `--mcp-config <file>`. This script
 * does what `claude -p --permission-prompt-tool mcp__bw__approve` does for an action it must ask about: it starts
 * the MCP server named in that file (the real scripts/dispatch/permission-server.js, with its real pipe), speaks
 * MCP to it over stdio and calls `approve` with {tool_name, input, tool_use_id}. The answer is whatever the human
 * chose in VS Code. Only Claude Code is replaced: it does not run the commands (it prints what it would run), and
 * it honours an `addRules` session rule itself, as Claude Code does (spike bw-pcvv E8), so an identical later
 * command is not asked about.
 *
 * The scenario: (1) a command, allowed once; (2) a command, allowed for the session, then the same command again,
 * which is not asked; (3) an AskUserQuestion; (4) a command the human denies, after which the session hands off
 * needs-input naming it.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const readline = require('node:readline');
const { criteriaOf } = require('../dispatch/handoff');
const { repoRoot, show, ensureWorktree, writeHandoff } = require('./fake-session');

// Where the transcript goes: --log <file> (a per-run path, passed as an argument so it works in any shell), else the shared default.
let logFile = require('node:path').join(require('node:os').tmpdir(), 'bw-ask-live-session.log');

const say = (s) => {
  console.log(`[scripted session] ${s}`);
  fs.appendFileSync(logFile, `[scripted session] ${s}
`);
};

function mcpConfigOf(argv) {
  const at = argv.indexOf('--mcp-config');
  if (at < 0 || !argv[at + 1]) throw new Error('no --mcp-config in the permission flags: not a dispatched session with an ask config');
  return JSON.parse(fs.readFileSync(argv[at + 1], 'utf8')).mcpServers.bw;
}

/** A minimal MCP client over the server's stdio. */
function startServer(cfg) {
  const child = spawn(cfg.command, cfg.args, { env: { ...process.env, ...cfg.env }, stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = new Map();
  let next = 1;
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const m = JSON.parse(line);
    if (waiting.has(m.id)) {
      waiting.get(m.id)(m);
      waiting.delete(m.id);
    }
  });
  const call = (method, params) =>
    new Promise((resolve) => {
      const id = next++;
      waiting.set(id, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  return { child, call };
}

/** A session `addRules` rule is `<prefix>:*`; a command it covers is not asked about. */
const covered = (rules, toolName, command) => rules.some((r) => r.toolName === toolName && command.startsWith(r.ruleContent.replace(/:\*$/, '')));

async function main(argv) {
  const li = argv.indexOf('--log');
  if (li >= 0) logFile = argv.splice(li, 2)[1];
  const id = argv[0];
  if (!id) throw new Error('usage: fake-ask-session.js <bead-id> <permission flags>');
  const root = repoRoot(process.cwd());
  process.chdir(root);
  const bead = show(id);
  const { wt } = ensureWorktree(root, id);
  const server = startServer(mcpConfigOf(argv));
  await server.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'scripted-session', version: '1' } });
  const rules = [];
  let n = 0;

  /** What Claude Code does for a tool call outside the allowlist: ask through the prompt tool, then act on the decision. */
  async function attempt(tool_name, input) {
    const command = typeof input.command === 'string' ? input.command : undefined;
    if (command !== undefined && covered(rules, tool_name, command)) {
      say(`${tool_name}: ${command}  -> allowed by the session rule, not asked`);
      return { behavior: 'allow' };
    }
    say(`${tool_name}: ${command ?? JSON.stringify(input)}  -> asking`);
    const r = await server.call('tools/call', { name: 'approve', arguments: { tool_name, input, tool_use_id: `toolu_ask_${++n}` } });
    const d = JSON.parse(r.result.content[0].text);
    if (d.behavior === 'allow') {
      for (const p of d.updatedPermissions ?? []) if (p.type === 'addRules') rules.push(...p.rules);
      say(`allowed${d.updatedPermissions ? ` (session rule: ${d.updatedPermissions[0].rules.map((x) => x.ruleContent).join(', ')})` : ''}; would run it now`);
    } else {
      say(`denied: ${d.message}`);
    }
    return d;
  }

  await attempt('Bash', { command: 'python greet.py World' });
  await attempt('Bash', { command: 'python -m pip list' });
  await attempt('Bash', { command: 'python -m pip list' });
  const q = await attempt('AskUserQuestion', {
    questions: [
      {
        question: 'How should --shout write the greeting?',
        header: 'Shout style',
        multiSelect: false,
        options: [
          { label: 'Uppercase only', description: 'Keeps the punctuation the caller gave.', preview: '$ python greet.py --shout World\nHELLO, WORLD' },
          { label: 'Uppercase with an exclamation mark', description: 'Adds one "!" at the end.', preview: '$ python greet.py --shout World\nHELLO, WORLD!' },
        ],
      },
      {
        question: 'Which tests should cover --shout?',
        header: 'Tests',
        multiSelect: true,
        options: [
          { label: 'Unit test of greet()', description: 'test_greet.py, no subprocess.' },
          { label: 'CLI test', description: 'Runs greet.py as a subprocess.' },
        ],
      },
    ],
  });
  if (q.behavior === 'allow') say(`the human answered: ${JSON.stringify(q.updatedInput.answers)}`);
  const refused = 'pip install left-pad';
  const d = await attempt('Bash', { command: refused });
  server.child.kill();

  if (d.behavior === 'deny') {
    writeHandoff(id, {
      outcome: 'needs-input',
      summary: `Stopped before building: the user denied Bash: ${refused}.`,
      handoff: `Scripted session: hands off needs-input as the denial told it to, naming the refused command (${refused}) instead of retrying it.`,
      question: `May the session run \`${refused}\`? It was denied in VS Code and the work cannot continue without it.`,
      tests_touched: [],
      ac_evidence: criteriaOf(bead.acceptance_criteria).map((_, i) => ({ criterion: i + 1, met: false, evidence: `not started: Bash ${refused} was denied`, attempt: { command: refused, exit: 1, output_tail: 'denied by the permission layer' } })),
    });
    say(`${id}: handed off needs-input (worktree ${wt})`);
  } else {
    say('the last command was allowed; nothing left to do');
  }
}

main(process.argv.slice(2)).catch((err) => {
  console.error(`[scripted session] ${err.message}`);
  process.exitCode = 1;
});
