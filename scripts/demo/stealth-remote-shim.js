#!/usr/bin/env node
'use strict';
/*
 * The two stand-ins that let the Stealth demo (run-stealth-demo.js) have a GitHub-looking origin without GitHub:
 *
 *   node stealth-remote-shim.js ssh <host> "git-upload-pack '/acme/team-app.git'"
 *       GIT_SSH_COMMAND for the run. origin is git@github.com:acme/team-app.git (so the extension's GitHub-origin check
 *       passes and `git remote get-url origin` says so); git's ssh transport lands here and the command runs against the
 *       local bare repository named by BW_STEALTH_ORIGIN instead.
 *   node stealth-remote-shim.js gh <args...>
 *       `gh` on PATH: --version, auth status, pr list/create/view, kept in BW_STEALTH_PRS (a JSON file). The demo, playing
 *       the teammate who merges the PR, flips a PR to MERGED in that file after landing its branch on the bare origin.
 */

const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

const PRS = process.env.BW_STEALTH_PRS;
const REPO_URL = 'https://github.com/acme/team-app';

const readPrs = () => (fs.existsSync(PRS) ? JSON.parse(fs.readFileSync(PRS, 'utf8')) : []);
const flag = (args, name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

function ssh(args) {
  const command = args[args.length - 1];
  const m = /^git[- ](upload-pack|receive-pack|upload-archive)\s+'?([^']*)'?$/.exec(command);
  if (!m) {
    console.error(`stealth-remote-shim: not a git command: ${command}`);
    return 1;
  }
  const r = spawnSync('git', [m[1], process.env.BW_STEALTH_ORIGIN], { stdio: 'inherit' });
  return r.status ?? 1;
}

function gh(args) {
  const [a, b] = args;
  if (a === '--version') {
    console.log('gh version 2.0.0 (stealth demo shim)');
    return 0;
  }
  if (a === 'auth' && b === 'status') {
    console.log('Logged in to github.com (stealth demo shim)');
    return 0;
  }
  if (a === 'pr' && b === 'list') {
    const head = flag(args, '--head');
    console.log(JSON.stringify(readPrs().filter((p) => p.head === head).slice(0, 1).map((p) => ({ url: p.url }))));
    return 0;
  }
  if (a === 'pr' && b === 'create') {
    const prs = readPrs();
    const number = prs.length + 1;
    const pr = { number, url: `${REPO_URL}/pull/${number}`, head: flag(args, '--head'), base: flag(args, '--base'), title: flag(args, '--title'), body: flag(args, '--body'), state: 'OPEN', mergeCommit: null };
    fs.writeFileSync(PRS, JSON.stringify([...prs, pr], null, 2));
    console.log(pr.url);
    return 0;
  }
  if (a === 'pr' && b === 'view') {
    const pr = readPrs().find((p) => p.url === args[2]);
    if (!pr) {
      console.error(`no pull request found for ${args[2]}`);
      return 1;
    }
    console.log(JSON.stringify({ state: pr.state, mergeCommit: pr.mergeCommit ? { oid: pr.mergeCommit } : null }));
    return 0;
  }
  console.error(`stealth-remote-shim: gh ${args.join(' ')} is not supported by the demo shim`);
  return 1;
}

if (require.main === module) {
  const [which, ...rest] = process.argv.slice(2);
  process.exitCode = which === 'ssh' ? ssh(rest) : which === 'gh' ? gh(rest) : 2;
}

module.exports = { readPrsFile: (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []) };
