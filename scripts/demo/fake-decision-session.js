#!/usr/bin/env node
'use strict';

/*
 * A scripted stand-in for the Claude Code process of a dispatched session, for the decision-screen demo
 * (scripts/demo/run-decision-demo.js, bw-jmqz.7). Set as `beadweaver.lite.sessionCommand`:
 *
 *   node <beadweaver>/scripts/demo/fake-decision-session.js {id} {permissions}
 *
 * `{permissions}` carries the real `--mcp-config <file>` the launcher builds, so this does what
 * `claude -p --permission-prompt-tool mcp__bw__approve` does for one ask: it starts the real
 * scripts/dispatch/permission-server.js and speaks MCP to it over stdio (same mechanism as
 * fake-ask-session.js), raising exactly one AskUserQuestion shaped as the Scope ask
 * (src/dispatch/conventions.ts's `isScopeAskQuestion`: header `Scope`, the three fixed options, in
 * order). Whatever the human answers, the session then does what fake-session.js's "done" branch does:
 * commits a placeholder file and hands off `done` with evidence for every acceptance criterion, pointing
 * a `[review]` one at the committed file (bw-puwb.4). It does not run real work and never claims, merges
 * or closes.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { criteriaOf, reviewCriteriaOf } = require('../dispatch/handoff');
const { repoRoot, show, ensureWorktree, writeHandoff } = require('./fake-session');

const SCOPE_QUESTION = 'While building this, the epic would also benefit from a short README blurb explaining it to a first-time reader. Should that be part of this bead?';

function mcpConfigOf(argv) {
  const at = argv.indexOf('--mcp-config');
  if (at < 0 || !argv[at + 1]) throw new Error('no --mcp-config in the permission flags: not a dispatched session with an ask config');
  return JSON.parse(fs.readFileSync(argv[at + 1], 'utf8')).mcpServers.bw;
}

/** A minimal MCP client over the server's stdio (same shape as fake-ask-session.js). */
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

async function main(argv) {
  const id = argv[0];
  if (!id) throw new Error('usage: fake-decision-session.js <bead-id> <permission flags>');
  console.log(`[scripted session] ${id}: standing in for claude "/bw-dispatch ${id}"`);
  const root = repoRoot(process.cwd());
  process.chdir(root);
  const bead = show(id);
  const { wt } = ensureWorktree(root, id);

  const server = startServer(mcpConfigOf(argv));
  await server.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'scripted-session', version: '1' } });

  console.log(`[scripted session] ${id}: asking a Scope question`);
  const r = await server.call('tools/call', {
    name: 'approve',
    arguments: {
      tool_name: 'AskUserQuestion',
      input: {
        questions: [
          {
            question: SCOPE_QUESTION,
            header: 'Scope',
            multiSelect: false,
            options: [
              { label: 'Add to this bead', description: 'Fold the README blurb into this bead\'s own work.' },
              { label: 'Defer to a new bead', description: 'File it as its own follow-up under the same epic.' },
              { label: 'Drop', description: 'Leave it out and keep going.' },
            ],
          },
        ],
      },
      tool_use_id: 'toolu_scope_1',
    },
  });
  const d = JSON.parse(r.result.content[0].text);
  if (d.behavior === 'allow') {
    console.log(`[scripted session] ${id}: the human answered: ${JSON.stringify(d.updatedInput.answers)}`);
  } else {
    console.log(`[scripted session] ${id}: Scope ask denied: ${d.message}`);
  }
  server.child.kill();

  const rel = path.join('scripted', `${id}.md`);
  fs.mkdirSync(path.join(wt, 'scripted'), { recursive: true });
  fs.writeFileSync(
    path.join(wt, rel),
    `# ${id}\n\nWritten by scripts/demo/fake-decision-session.js, the scripted stand-in for a Claude session in the decision-screen demo.\n` +
      `No real implementation of "${bead.title}" was attempted.\n`,
  );
  const git = (cwd, ...args) => require('node:child_process').execFileSync('git', args, { cwd, encoding: 'utf8' });
  git(wt, 'add', rel);
  git(wt, '-c', 'user.name=Scripted session', '-c', 'user.email=scripted@example.invalid', 'commit', '-q', '-m', `Scripted session output for ${id}`);

  writeHandoff(
    id,
    {
      outcome: 'done',
      summary: `Scripted session committed ${rel.replace(/\\/g, '/')}.`,
      handoff: 'Scripted session: no real work; the dispatcher verifies the handoff, reruns the configured tests and waits for a human merge.',
      tests_touched: [],
      ac_evidence: criteriaOf(bead.acceptance_criteria).map((criterion, i) => {
        const entry = { criterion: i + 1, met: true, evidence: 'scripted demo session (no real evidence)' };
        const named = /`([^`]+)`/.exec(criterion);
        if (named) {
          entry.check = { command: named[1], exit: 0 };
        }
        return reviewCriteriaOf(bead.acceptance_criteria).includes(i + 1)
          ? { ...entry, review: `${rel.replace(/\\/g, '/')}: read it and judge whether it satisfies the criterion` }
          : entry;
      }),
    },
    wt,
  );
  console.log(`[scripted session] ${id}: done`);
}

main(process.argv.slice(2)).catch((err) => {
  console.error(`[scripted session] ${err.message}`);
  process.exitCode = 1;
});
