#!/usr/bin/env node
'use strict';

/*
 * A scripted stand-in for a dispatched Claude Code session, for the rev-4 conformance demo
 * (scripts/demo/run-rev4-conformance-demo.js, bw-ypkh.6). Set as `beadweaver.lite.sessionCommand`:
 *
 *   node <beadweaver>/scripts/demo/fake-rev4-ask-session.js {id} {permissions}
 *
 * It does one thing: raises one AskUserQuestion (two questions, with option descriptions and a preview) through the
 * real permission-prompt MCP server named in `{permissions}`'s --mcp-config, the way fake-ask-session.js does, so the
 * Ask form opens on a real pending ask. It exits on whatever answer comes back (the demo denies it once it has its
 * screenshots), or after ten minutes if none ever does.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const readline = require('node:readline');

/** The tool_use_id the demo answers and denies the ask by (`beadweaver.answerAsk <bead> <id>`). */
const TOOL_USE_ID = 'toolu_rev4_1';

const QUESTIONS = [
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
];

function mcpConfigOf(argv) {
  const at = argv.indexOf('--mcp-config');
  if (at < 0 || !argv[at + 1]) throw new Error('no --mcp-config in the permission flags: not a background dispatched session');
  return JSON.parse(fs.readFileSync(argv[at + 1], 'utf8')).mcpServers.bw;
}

async function main(argv) {
  setTimeout(() => process.exit(0), 10 * 60_000).unref();
  const cfg = mcpConfigOf(argv);
  const child = spawn(cfg.command, cfg.args, { env: { ...process.env, ...cfg.env }, stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = new Map();
  let next = 1;
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const m = JSON.parse(line);
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  });
  const call = (method, params) =>
    new Promise((resolve) => {
      const id = next++;
      waiting.set(id, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'scripted-session', version: '1' } });
  const r = await call('tools/call', { name: 'approve', arguments: { tool_name: 'AskUserQuestion', input: { questions: QUESTIONS }, tool_use_id: TOOL_USE_ID } });
  console.log(`[scripted session] answered: ${r.result?.content?.[0]?.text ?? JSON.stringify(r)}`);
  child.kill();
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`[scripted session] ${err.message}`);
    process.exitCode = 1;
  });
}

module.exports = { TOOL_USE_ID };
