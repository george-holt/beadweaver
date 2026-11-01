#!/usr/bin/env node
'use strict';

/*
 * Invariants for forbidden-actions-guard.js's force-push rule (bw-jztx.9, the bw-yyqq technique): every spelling
 * of a force-push, inside every wrapper the guard unwraps, is denied, and an ordinary push of a bead branch is
 * allowed inside the same wrappers. judgeCommand is the guard's pure core: for this rule it runs no git, so the
 * loop is a cross product of strings, not a repo fixture (test-forbidden-actions-guard.js drives the real script).
 *
 *   node kit/test/test-forbidden-actions-invariants.js
 */

const assert = require('assert');
const os = require('os');
const path = require('path');
const { judgeCommand } = require(path.resolve(__dirname, '..', 'hooks', 'forbidden-actions-guard.js'));

const started = Date.now();
const RULES = ['force-push'];
const judge = (command) => judgeCommand(command, RULES, os.tmpdir());

// Pushes that overwrite the remote: the flag spellings, then the +refspec spellings.
const FORCE_PUSHES = [
  'git push -f',
  'git push --force',
  'git push --force-with-lease',
  'git push --force-with-lease=main',
  'git push --force-with-lease=main:abc1234',
  'git push --mirror',
  'git push -f origin bead/bw-abcd',
  'git push origin bead/bw-abcd -f',
  'git push origin -f bead/bw-abcd',
  'git push --force origin main',
  'git push origin --force bead/bw-abcd',
  'git push -uf origin bead/bw-abcd',
  'git push -fu origin bead/bw-abcd',
  'git push -nfv origin bead/bw-abcd',
  'git push -vf',
  'git push origin +main',
  'git push origin +bead/bw-abcd',
  'git push origin +HEAD:refs/heads/bead/bw-abcd',
  'git push origin bead/bw-abcd +main',
  'git push -u origin +bead/bw-abcd',
  'git push --set-upstream origin +bead/bw-abcd',
  'git -C some/dir push -f',
  'git -c user.name=x push --force',
  'git --no-pager push --force-with-lease origin bead/bw-abcd',
  'git.exe push -f',
  '/usr/bin/git push --force',
  'GIT push -f',
  'git PUSH -f',
  'git push -o ci.skip -f',
];

// Pushes that only add commits to a branch: allowed, in every wrapper.
const ORDINARY_PUSHES = [
  'git push',
  'git push origin bead/bw-abcd',
  'git push -u origin bead/bw-abcd',
  'git push --set-upstream origin bead/bw-abcd',
  'git push origin HEAD:refs/heads/bead/bw-abcd',
  'git push origin bead/bw-abcd:bead/bw-abcd',
  'git push --follow-tags origin bead/bw-abcd',
  'git push --no-verify origin bead/bw-abcd',
  'git push --dry-run origin bead/bw-abcd',
  'git push -v origin bead/bw-abcd',
  'git push -n origin bead/bw-abcd',
  'git push origin bead/bw-ffff',
  'git push origin bead/bw-abcd.1',
  'git push origin tag-f',
  'git push --tags',
  'git -C some/dir push origin bead/bw-abcd',
  'git status',
  'git log --oneline -f',
  'git commit -m "git push --force"',
  'echo "git push -f"',
];

// Each wrapper takes the bare command and returns the string a session would actually run.
const WRAPPERS = {
  bare: (c) => c,
  'cd &&': (c) => `cd some/dir && ${c}`,
  'cd ;': (c) => `cd some/dir; ${c}`,
  'before &&': (c) => `echo before && ${c}`,
  'after &&': (c) => `${c} && echo after`,
  ';': (c) => `echo before; ${c}`,
  '||': (c) => `false || ${c}`,
  'newline': (c) => `echo before\n${c}`,
  'pipe in': (c) => `echo x | ${c}`,
  'pipe out': (c) => `${c} | cat`,
  'env prefix': (c) => `GIT_TRACE=1 ${c}`,
  'two env prefixes': (c) => `A=1 B=2 ${c}`,
  'env command': (c) => `env GIT_TRACE=1 ${c}`,
  sudo: (c) => `sudo ${c}`,
  'call operator': (c) => `& ${c}`,
  time: (c) => `time ${c}`,
  'bash -c': (c) => `bash -c "${c.replace(/"/g, "'")}"`,
  'sh -c single quotes': (c) => `sh -c '${c.replace(/'/g, '"')}'`,
  'powershell -Command': (c) => `powershell -Command "${c.replace(/"/g, "'")}"`,
  'pwsh -c': (c) => `pwsh -c "${c.replace(/"/g, "'")}"`,
  'cmd /c': (c) => `cmd /c ${c}`,
  'nested': (c) => `cd x && bash -c "echo hi; ${c.replace(/"/g, "'")}"`,
};

// A wrapper that quotes its payload cannot hold a command that itself carries quotes without changing it.
const quotes = (c) => /["']/.test(c);
const QUOTING = new Set(['bash -c', 'sh -c single quotes', 'powershell -Command', 'pwsh -c', 'nested']);

const failures = [];
let denied = 0;
let allowed = 0;
for (const [wrapperName, wrap] of Object.entries(WRAPPERS)) {
  for (const command of FORCE_PUSHES) {
    const hit = judge(wrap(command));
    if (hit && hit.rule === 'force-push') denied++;
    else failures.push(`NOT denied (${wrapperName}): ${JSON.stringify(wrap(command))} -> ${JSON.stringify(hit)}`);
  }
  for (const command of ORDINARY_PUSHES) {
    if (QUOTING.has(wrapperName) && quotes(command)) continue;
    const hit = judge(wrap(command));
    if (!hit) allowed++;
    else failures.push(`wrongly denied (${wrapperName}): ${JSON.stringify(wrap(command))} -> ${JSON.stringify(hit)}`);
  }
}

// A force-push wrapped around an ordinary one is still denied: any segment, not only the first or last.
for (const ordinary of ORDINARY_PUSHES.filter((c) => c.startsWith('git push'))) {
  for (const force of FORCE_PUSHES) {
    const hit = judge(`${ordinary} && ${force}`);
    if (hit && hit.rule === 'force-push') denied++;
    else failures.push(`NOT denied (after an ordinary push): ${ordinary} && ${force}`);
  }
}

// The rule is opt-in: with force-push not listed, nothing is denied.
for (const command of FORCE_PUSHES) {
  const hit = judgeCommand(command, ['publish'], os.tmpdir());
  if (hit) failures.push(`denied without the rule: ${command} -> ${JSON.stringify(hit)}`);
}

assert.deepStrictEqual(failures, [], `${failures.length} violation(s):\n${failures.slice(0, 40).join('\n')}`);
assert.ok(denied > 600 && allowed > 300, `ran too few cases: ${denied} denied, ${allowed} allowed`);
const elapsed = Date.now() - started;
assert.ok(elapsed < 1000, `took ${elapsed} ms; an invariant loop stays under 1 s`);
console.log(`ok - force-push: ${denied} forms denied, ${allowed} ordinary pushes allowed, ${elapsed} ms`);
