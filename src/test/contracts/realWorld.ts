import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitLocalMainGit } from '../../dispatch/localMainBehind';
import { gitBatchGit, gitMergeGit, gitQueueGit, gitRevertGit, runGit } from '../../dispatch/mergeGit';
import { LocalMainContractWorld } from './world';

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

/** git writes object files read-only; on Windows rmSync (even with force) fails EPERM on them in the extension host. */
function removeTree(dir: string): void {
  const clear = (d: string): void => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        clear(full);
      } else {
        fs.chmodSync(full, 0o666);
      }
    }
  };
  clear(dir);
  fs.rmSync(dir, { recursive: true, force: true });
}

function commitIn(cwd: string, file: string, content: string): string {
  fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  fs.writeFileSync(path.join(cwd, file), content);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '-m', `add ${file}`);
  return git(cwd, 'rev-parse', 'HEAD');
}

/** This repo's own kit installer (bw-jbnb.4), copied into the scratch repo so the contract runs the real script. */
const INSTALL_SCRIPT = path.resolve(__dirname, '../../../scripts/kit/install.js');

/** `node <args>` in `cwd`, as the queue's own land runs it (the host's own binary in node mode). */
function node(cwd: string, ...args: string[]): { ok: boolean; output: string } {
  try {
    const output = execFileSync(process.execPath, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    return { ok: true, output };
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; message: string };
    return { ok: false, output: `${err.stdout ?? ''}${err.stderr ?? ''}` || err.message };
  }
}

/** The scratch repo: `main` with a local bare `origin`; bead worktrees live in .beads/worktrees like the launcher's. */
export function realWorld(): LocalMainContractWorld {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-contract-'));
  const origin = path.join(root, 'origin.git');
  const repo = path.join(root, 'repo');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'init', '-q', '-b', 'main', repo);
  git(repo, 'config', 'user.name', 'T');
  git(repo, 'config', 'user.email', 't@example.com');
  git(repo, 'config', 'commit.gpgsign', 'false');
  git(repo, 'remote', 'add', 'origin', origin);
  commitIn(repo, 'root', 'root');
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  git(repo, 'update-ref', 'refs/beadweaver/main', git(repo, 'rev-parse', 'HEAD')); // the integration ref, as an activated clone has it (bw-mjzh.1)
  // the launcher's worktrees are untracked files of the main checkout
  fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n', { flag: 'a' });

  /**
   * Stands in for the catch-up that moves the integration ref to origin's main (bw-mjzh.3, not built yet; main-authority.md 4.4).
   * Every world helper that moves main or origin's main calls it, so the contract's scenarios keep meaning "main moved and
   * the queue knows". A read never fetches (bw-mjzh.1): without this the ref would stay where bootstrap left it.
   */
  const catchUp = (): void => {
    git(repo, 'fetch', '-q', origin, 'main'); // the fixture's own fetch: the commit must exist in this clone before a ref can name it
    git(repo, 'update-ref', 'refs/beadweaver/main', git(repo, 'rev-parse', 'FETCH_HEAD'));
  };
  const show = (file: string): string | undefined => {
    try {
      return execFileSync('git', ['show', `refs/beadweaver/main:${file}`], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return undefined;
    }
  };
  /** The main checkout's own `main` no longer follows a land (bw-mjzh.2): bring it to the ref before a fixture commits on it. */
  const syncMain = (): void => {
    try {
      git(repo, 'merge', '-q', '--ff-only', 'refs/beadweaver/main');
    } catch {
      // already level, or the main checkout is dirty: the fixture commits where it is
    }
  };
  const read = (file: string): string | undefined => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined);
  // Forward slashes, single quotes inside the `-e` script: survives the outer double-quoted shell argument on Windows.
  const slashed = (p: string): string => p.replace(/\\/g, '/');
  let probes = 0;

  return {
    git: gitQueueGit(repo),
    batchGit: gitBatchGit(repo),
    mainGit: gitLocalMainGit(runGit, repo, 'main'),
    mergeGit: gitMergeGit(repo),
    revertGit: gitRevertGit(repo),
    newWorktreeDir: (id) => path.join(repo, '.beads', 'worktrees', id),
    mergeNoFf(branch) {
      syncMain();
      git(repo, 'merge', '--no-ff', '-q', '-m', `Merge ${branch}`, branch);
      git(repo, 'push', '-q', 'origin', 'main');
      catchUp();
      return git(repo, 'rev-parse', 'HEAD');
    },
    localMainSha: () => git(repo, 'rev-parse', 'refs/heads/main'),
    commitLocalMainOnly: (file) => commitIn(repo, file, file),
    failsIfPresent: (file) => `node -e "process.exit(require('fs').existsSync('${file}')?1:0)"`,
    envProbe(name) {
      const out = path.join(root, `probe-${++probes}.txt`);
      return { command: `node -e "require('fs').writeFileSync('${slashed(out)}', process.env.${name} || '')"`, seen: () => read(out) };
    },
    dirtyMainCheckout: (file, content) => fs.writeFileSync(path.join(repo, file), content),
    makeBead(id, file, content = file) {
      const dir = path.join(repo, '.beads', 'worktrees', id);
      git(repo, 'worktree', 'add', '-q', '-b', `bead/${id}`, dir, 'refs/beadweaver/main');
      commitIn(dir, file, content);
      git(dir, 'push', '-q', '-u', 'origin', `bead/${id}`);
      return { branch: `bead/${id}`, dir };
    },
    makeUnpushedBead(id) {
      const dir = path.join(repo, '.beads', 'worktrees', id);
      git(repo, 'worktree', 'add', '-q', '-b', `bead/${id}`, dir, 'refs/beadweaver/main');
      return { branch: `bead/${id}`, dir };
    },
    pushBranch: (branch) => void git(path.join(repo, '.beads', 'worktrees', branch.replace(/^bead\//, '')), 'push', '-q', '-u', 'origin', branch),
    removeUntracked: (dir, file) => fs.rmSync(path.join(dir, file), { force: true }),
    commitBranch: (branch, file, content = file) => commitIn(path.join(repo, '.beads', 'worktrees', branch.replace(/^bead\//, '')), file, content),
    rewriteBranch(branch, file) {
      const dir = path.join(repo, '.beads', 'worktrees', branch.replace(/^bead\//, ''));
      git(dir, 'reset', '-q', '--hard', 'HEAD~1');
      return commitIn(dir, file, file);
    },
    pushToOriginBranch(branch, file) {
      const side = fs.mkdtempSync(path.join(root, 'side-'));
      git(root, 'clone', '-q', '-b', branch, origin, side);
      git(side, 'config', 'user.name', 'T');
      git(side, 'config', 'user.email', 't@example.com');
      git(side, 'config', 'commit.gpgsign', 'false');
      const sha = commitIn(side, file, file);
      git(side, 'push', '-q', 'origin', branch);
      return sha;
    },
    originBranchTip(branch) {
      try {
        return execFileSync('git', ['rev-parse', '--verify', '-q', `refs/heads/${branch}`], { cwd: origin, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      } catch {
        return '';
      }
    },
    commitMain(file, content = file) {
      syncMain();
      const sha = commitIn(repo, file, content);
      git(repo, 'push', '-q', 'origin', 'main');
      catchUp();
      return sha;
    },
    advanceOrigin(file, content = file) {
      const side = fs.mkdtempSync(path.join(root, 'side-'));
      git(root, 'clone', '-q', origin, side);
      git(side, 'config', 'user.name', 'T');
      git(side, 'config', 'user.email', 't@example.com');
      git(side, 'config', 'commit.gpgsign', 'false');
      const sha = commitIn(side, file, content);
      git(side, 'push', '-q', 'origin', 'main');
      catchUp();
      return sha;
    },
    fastForwardMain(branch) {
      // Origin's main (and so the ref) move to the branch tip; the main checkout's own `main` is nobody's business here.
      git(repo, 'push', '-q', 'origin', `${branch}:main`);
      catchUp();
      syncMain(); // the world's contract: local main follows too (the fake does), which the MergeGit contract reads
    },
    fastForwardOrigin(branch) {
      git(repo, 'push', '-q', 'origin', `${branch}:main`);
      catchUp();
    },
    breakOrigin() {
      git(repo, 'remote', 'set-url', 'origin', path.join(root, 'no-such-origin.git'));
    },
    mainSha: () => git(repo, 'rev-parse', 'refs/beadweaver/main'),
    originMainSha: () => git(origin, 'rev-parse', 'main'),
    mainCommitCount: () => Number(git(repo, 'rev-list', '--count', 'refs/beadweaver/main')),
    parentCount: (commit) => git(repo, 'rev-list', '--parents', '-n1', commit).split(' ').length - 1,
    parentOf: (commit) => git(repo, 'rev-parse', `${commit}^`),
    commitMessage: (commit) => git(repo, 'log', '-1', '--format=%B', commit),
    branchTip: (branch) => git(repo, 'rev-parse', branch),
    mainFile: show,
    checkoutFile: (file) => read(path.join(repo, file)),
    localBranchExists: (branch) => git(repo, 'branch', '--list', branch) !== '',
    remoteBranchExists: (branch) => git(origin, 'branch', '--list', branch) !== '',
    folderExists: (dir) => fs.existsSync(dir),
    makeUntracked: (dir, file) => fs.writeFileSync(path.join(dir, file), 'x'),
    makeAllowedDirty(dir, file) {
      // A plain `git status` modification (` M`) requires the path to already be tracked in this
      // worktree's branch, unlike makeUntracked's brand-new file -- commit a baseline first, the
      // one time it's missing, then overwrite it uncommitted.
      const full = path.join(dir, file);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      if (!fs.existsSync(full)) {
        commitIn(dir, file, 'committed');
      }
      fs.writeFileSync(full, 'locally modified');
    },
    dropWorktree: (dir) => void git(repo, 'worktree', 'remove', '--force', dir),
    orphan(dir) {
      fs.rmSync(path.join(dir, '.git'));
      git(repo, 'worktree', 'prune');
    },
    checkOutInMain: (branch) => void git(repo, 'checkout', '-q', branch),
    checkOutMainBranch: () => void git(repo, 'checkout', '-q', 'main'),
    makeStray: (file, content = 'untracked in the main checkout') => fs.writeFileSync(path.join(repo, file), content),
    strayExists: (file) => fs.existsSync(path.join(repo, file)),
    rejectPushesToMain() {
      const hook = path.join(origin, 'hooks', 'pre-receive');
      fs.writeFileSync(hook, '#!/bin/sh\nwhile read old new ref; do [ "$ref" = refs/heads/main ] && exit 1; done\nexit 0\n', { mode: 0o755 });
    },
    installKitTooling() {
      syncMain();
      fs.mkdirSync(path.join(repo, 'scripts', 'kit'), { recursive: true });
      fs.copyFileSync(INSTALL_SCRIPT, path.join(repo, 'scripts', 'kit', 'install.js'));
      commitIn(repo, 'kit/README.md', 'kit v1');
      const installed = node(repo, 'scripts/kit/install.js', '.');
      if (!installed.ok) {
        throw new Error(`installing the kit into the scratch repo failed: ${installed.output}`);
      }
      git(repo, 'add', '-A');
      git(repo, 'commit', '-q', '-m', 'install the kit');
      git(repo, 'push', '-q', 'origin', 'main');
      catchUp();
    },
    kitCheck() {
      const at = fs.mkdtempSync(path.join(root, 'kit-check-'));
      git(repo, 'worktree', 'add', '-q', '--detach', at, git(origin, 'rev-parse', 'main'));
      try {
        return node(at, 'scripts/kit/install.js', '.', '--check');
      } finally {
        git(repo, 'worktree', 'remove', '--force', at);
      }
    },
    breakKitInstall(error) {
      syncMain();
      commitIn(repo, 'scripts/kit/install.js', `console.error(${JSON.stringify(error)});\nprocess.exit(1);\n`);
      git(repo, 'push', '-q', 'origin', 'main');
      catchUp();
    },
    dispose: () => removeTree(root),
  };
}
