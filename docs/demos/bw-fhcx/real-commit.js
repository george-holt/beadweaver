'use strict';
// bw-fhcx: runs the real merge queue over real git, once with Stealth off and once with Stealth on, for the invented `wx`
// bead in sample.js, and saves `git log -1 --format=%B` of the commit git recorded to commit-real-stealth-{off,on}.txt.
// Everything happens in throwaway repositories under the OS temp folder. Run after `npm run compile:tests`:
//   node docs/demos/bw-fhcx/real-commit.js
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { gitQueueGit } = require('../../../out/dispatch/mergeGit');
const { MergeQueue } = require('../../../out/dispatch/mergeQueue');
const { gitVerifyWorkspace } = require('../../../out/dispatch/verifyWorkspace');
const { memoryBackend, queuedBead } = require('../../../out/test/fakes/memoryBackend');
const { ID, TITLE, criteria, evidence, summary } = require('./sample');

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' } }).trim();
const noHost = {
  preflight: async () => { throw new Error('a local land must not preflight gh'); },
  find: async () => { throw new Error('a local land must not look for a pull request'); },
  create: async () => { throw new Error('a local land must not open a pull request'); },
  state: async () => { throw new Error('a local land must not read a pull request'); },
};

async function land(stealth) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-fhcx-real-'));
  try {
    const origin = path.join(root, 'origin.git');
    const repo = path.join(root, 'wx');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'Demo');
    git(repo, 'config', 'user.email', 'demo@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', origin);
    fs.writeFileSync(path.join(repo, 'README.md'), '# wx\n');
    git(repo, 'add', 'README.md');
    git(repo, 'commit', '-q', '-m', 'Initial commit');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n');
    const wt = path.join(repo, '.beads', 'worktrees', ID);
    git(repo, 'worktree', 'add', '-q', '-b', `bead/${ID}`, wt, 'main');
    fs.mkdirSync(path.join(wt, 'wx'));
    fs.writeFileSync(path.join(wt, 'wx', 'format.py'), 'def convert(value, units):\n    return value\n');
    git(wt, 'add', '.');
    git(wt, 'commit', '-q', '-m', 'Add --units');
    git(wt, 'push', '-q', '-u', 'origin', `bead/${ID}`);

    const bead = queuedBead(ID, wt, {
      title: TITLE,
      acceptanceCriteria: criteria,
      metadata: { ...queuedBead(ID, wt).metadata, summary, ac_evidence: JSON.stringify(evidence) },
    });
    const backend = memoryBackend([bead]);
    const queue = new MergeQueue({
      backend,
      git: stealth ? gitQueueGit(repo, undefined, undefined, undefined, undefined, () => true) : gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node -e "process.exit(0)"'],
      ...(stealth ? { pullRequests: { stealth: () => true, local: () => true, host: noHost, base: 'main' } } : {}),
    });
    const [outcome] = await queue.process([...backend.all.values()]);
    if (outcome.kind !== 'merged') {
      throw new Error(`the queue did not merge: ${JSON.stringify(outcome)}`);
    }
    // Shared lands on the integration ref (and pushes it to origin's main); Stealth's local land is on local main.
    const ref = stealth ? 'main' : 'refs/beadweaver/main';
    return execFileSync('git', ['log', '-1', '--format=%B', ref], { cwd: repo, encoding: 'utf8' });
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

(async () => {
  const off = await land(false);
  const on = await land(true);
  fs.writeFileSync(path.join(__dirname, 'commit-real-stealth-off.txt'), off);
  fs.writeFileSync(path.join(__dirname, 'commit-real-stealth-on.txt'), on);
  process.stdout.write(`wrote commit-real-stealth-off.txt (${off.length} chars) and commit-real-stealth-on.txt (${on.length} chars)\n`);
})().catch((e) => {
  process.stderr.write(`${e && e.stack ? e.stack : e}\n`);
  process.exit(1);
});
