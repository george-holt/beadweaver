#!/usr/bin/env node
'use strict';

/*
 * The stand-in for the agent in the hermetic run (bw-xyye). The run sets `beadweaver.lite.sessionCommand` to
 *   node <this file> {id} {handoff}
 * so Sling starts this in the bead's worktree, in the VS Code terminal the extension opens, instead of a real Claude Code
 * session. It does what the shipped /bw-dispatch command tells a session to do, and nothing more: change a file, commit it
 * on the bead's branch, and write the handoff by running the handoff script the extension staged (the {handoff} path).
 * Everything after that (the push, verify, Ready to merge, Merge) is the extension's own code, which is what the run tests.
 *
 * Not a test of Claude: it cannot tell whether a real session follows the command file. The run reports that stage
 * (`real-session`) separately.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const [id, handoffScript] = process.argv.slice(2);
const logFile = process.env.BW_STANDIN_LOG;

function log(line) {
  const text = `[standin ${new Date().toISOString()}] ${line}\n`;
  process.stdout.write(text);
  if (logFile) fs.appendFileSync(logFile, text);
}

function git(...args) {
  const r = spawnSync('git', args, { encoding: 'utf8' });
  log(`git ${args.join(' ')} -> exit ${r.status}${r.status === 0 ? '' : `: ${(r.stdout || '') + (r.stderr || '')}`}`);
  return r;
}

function fail(why) {
  log(`FAILED: ${why}`);
  process.exit(1);
}

if (!id || !/^[a-z0-9.-]+$/i.test(id)) fail(`no bead id (got ${JSON.stringify(id)})`);
if (!handoffScript || !fs.existsSync(handoffScript)) fail(`the {handoff} path is empty or missing: ${JSON.stringify(handoffScript)} (the extension staged no handoff script, or its path had a character the command line cannot carry)`);

log(`working ${id} in ${process.cwd()}`);
fs.writeFileSync(path.join(process.cwd(), 'hello.txt'), 'hi\n');
if (git('add', 'hello.txt').status !== 0) fail('git add');
if (git('commit', '-m', `Add hello.txt (${id})`).status !== 0) fail('git commit');

const file = path.join(os.tmpdir(), `handoff-${id}.json`);
fs.writeFileSync(
  file,
  JSON.stringify({
    outcome: 'done',
    summary: 'Added hello.txt holding "hi".',
    handoff: 'A stand-in agent made the change so the hermetic run can test the extension\'s own steps after the session.',
    tests_touched: [],
    ac_evidence: [{ criterion: 1, met: true, evidence: 'hello.txt is committed on the bead branch and holds "hi".', points: ['hello.txt: hi'] }],
  }),
);
const r = spawnSync(process.execPath, [handoffScript, id, file], { encoding: 'utf8' });
log(`handoff script -> exit ${r.status}\n${(r.stdout || '') + (r.stderr || '')}`);
process.exit(r.status === 0 ? 0 : 1);
