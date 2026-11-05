'use strict';

/*
 * bw-mjzh.11: the scenes of the "working on main in your own clone" demo (docs/demos/bw-mjzh/README.md).
 *
 * Nothing here is staged. Every scene runs the product's own code over real git: the merge queue (src/dispatch/mergeQueue.ts,
 * mergeGit.ts, verifyWorkspace.ts) landing real bead branches into a real clone with a real bare origin, and the settings
 * reader (src/settings/settingsLayers.ts) choosing the land strategy. The code is the compiled output of `npm run compile:tests`
 * (out/), so this file needs that build and nothing from VS Code; capture-main-authority.ts drives the same scenes inside a
 * VS Code window and screenshots them, run-main-authority-scenes.js drives them alone.
 *
 * A scene is `{ id, title, problem, run(world) -> transcript }`; the transcript is the commands run and what git answered, which
 * is what the screenshot of the scene shows.
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { tempWorkspace } = require('../temp-workspace.js');

const OUT = path.resolve(__dirname, '..', '..', 'out');
const load = (rel) => require(path.join(OUT, rel));

const SETTINGS = '.beadweaver/settings.json';

/** `git <args>` in `cwd`, trimmed; throws on a failure. */
function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_EDITOR: 'true' }, windowsHide: true }).replace(/\s+$/, ''); // trailing only: `status --short` starts with a space that means something
}

/** The transcript writer: `$ git ...` then git's answer, exactly as a person at a terminal would read it. */
function recorder() {
  const lines = [];
  return {
    say: (text) => lines.push(text),
    blank: () => lines.push(''),
    /** Runs git in `cwd` (labelled `label`, a display path) and records the command and its output. */
    run(cwd, label, ...args) {
      const out = git(cwd, ...args);
      lines.push(`$ ${label ? `(${label}) ` : ''}git ${args.join(' ')}`);
      if (out) lines.push(...out.split('\n'));
      return out;
    },
    text: () => `${lines.join('\n')}\n`,
  };
}

/**
 * A world: the clone the user works in (`repo`, on main), its bare origin, a second clone standing for a teammate pushing
 * straight to main, and a scratch directory for bead worktrees and the settings home. `repo` may be an existing git
 * repository on main (the demo workspace), or absent: a fresh one is made.
 */
function createWorld({ root = tempWorkspace('bw-mainauth-'), repo } = {}) {
  const origin = path.join(root, 'origin.git');
  const teammate = path.join(root, 'teammate');
  const home = path.join(root, 'home');
  const worktrees = path.join(root, 'worktrees');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(worktrees, { recursive: true });
  if (!repo) {
    repo = path.join(root, 'repo');
    git(root, 'init', '-q', '-b', 'main', repo);
  }
  git(repo, 'config', 'user.name', 'Demo');
  git(repo, 'config', 'user.email', 'demo@example.com');
  git(repo, 'config', 'commit.gpgsign', 'false');
  git(repo, 'config', 'core.autocrlf', 'false'); // the transcripts compare file contents byte for byte
  fs.writeFileSync(path.join(repo, 'shared.txt'), 'base\n');
  fs.writeFileSync(path.join(repo, 'conflict.txt'), 'greeting: hello\n');
  git(repo, 'add', 'shared.txt', 'conflict.txt');
  git(repo, 'commit', '-q', '-m', 'seed the files the scenes touch');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  // The extension in a driven window bootstraps the landed ref at activation, before the seed commit above; set-up moves it
  // level with main (and origin) so the scenes start from one history. Absent, the first land bootstraps it as usual.
  try {
    git(repo, 'rev-parse', '--verify', '-q', 'refs/beadweaver/main');
    git(repo, 'update-ref', 'refs/beadweaver/main', git(repo, 'rev-parse', 'main'));
  } catch {
    /* no ref yet */
  }
  git(root, 'clone', '-q', origin, teammate);
  for (const [k, v] of [['user.name', 'Teammate'], ['user.email', 'teammate@example.com'], ['commit.gpgsign', 'false']]) git(teammate, 'config', k, v);

  const { gitQueueGit } = load('dispatch/mergeGit.js');
  const { MergeQueue } = load('dispatch/mergeQueue.js');
  const { gitVerifyWorkspace } = load('dispatch/verifyWorkspace.js');
  const { memoryBackend, queuedBead } = load('test/fakes/memoryBackend.js');
  const { readSettings } = load('settings/settingsLayers.js');
  const { projectSettingsPath } = load('settings/projectSettings.js');

  const name = 'demo';
  const settings = () => readSettings({ home, name, repoRoot: repo });
  const backend = memoryBackend([]);
  const gitQueue = gitQueueGit(repo, 'main', undefined, undefined, () => settings().settings.landStrategy);
  const world = {
    root, repo, origin, teammate, home, worktrees, backend, settings, git, gitQueue,
    localSettingsFile: projectSettingsPath(home, name),
    /** A bead: a branch cut from what has landed (the ref, once it exists), in its own worktree, with one commit. */
    bead(id, files) {
      const wt = path.join(worktrees, id);
      let base = 'main';
      try {
        base = git(repo, 'rev-parse', '--verify', '-q', 'refs/beadweaver/main^{commit}');
      } catch {
        /* nothing has landed yet: the ref does not exist, and a first bead starts from main */
      }
      git(repo, 'worktree', 'add', '-q', '-b', `bead/${id}`, wt, base);
      for (const [file, content] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(wt, file)), { recursive: true });
        fs.writeFileSync(path.join(wt, file), content);
        git(wt, 'add', file);
      }
      git(wt, '-c', 'user.name=Agent', '-c', 'user.email=agent@example.com', 'commit', '-q', '-m', `work on ${Object.keys(files).join(', ')}`);
      git(wt, 'push', '-q', '-u', 'origin', `bead/${id}`);
      backend.seed(queuedBead(id, wt));
      return wt;
    },
    queue(over = {}) {
      return new MergeQueue({
        backend,
        git: gitQueue,
        workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
        commands: ['node -e "process.exit(0)"'],
        ...over,
      });
    },
    /** Lands one bead through the queue; returns the outcome and throws unless `expect` (default `merged`). */
    async land(id, over = {}, expect = 'merged') {
      const [outcome] = await world.queue(over).process([backend.all.get(id)]);
      if (outcome.kind !== expect) throw new Error(`${id}: expected ${expect}, got ${JSON.stringify(outcome)}`);
      return outcome;
    },
    landedRef: () => git(repo, 'rev-parse', 'refs/beadweaver/main'),
    cleanup: () => {
      try {
        git(repo, 'worktree', 'prune');
      } catch {
        /* the repo may already be gone */
      }
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
  return world;
}

const short = (sha) => sha.slice(0, 7);

const SCENES = [
  {
    id: '01-dirty-main',
    title: 'Your main is dirty and a bead lands anyway',
    problem: 'A dirty main checkout can fail or stall a land',
    async run(w) {
      const r = recorder();
      fs.writeFileSync(path.join(w.repo, 'shared.txt'), 'base\nmy own uncommitted edit\n');
      w.bead('bw-demo1', { 'shared.txt': 'base\nfrom the bead\n' });
      r.say('You are working on main in your own clone, with an edit you have not committed:');
      r.run(w.repo, 'your clone', 'status', '--short');
      r.blank();
      r.say('The bead below changes the same file. The merge queue lands it:');
      const outcome = await w.land('bw-demo1');
      r.say(`queue: ${outcome.kind} ${short(outcome.commit)}${outcome.warning ? ` (${outcome.warning})` : ' (no warning)'}`);
      r.blank();
      r.say('What landed lives in a ref nothing checks out; your checkout did not move and your edit is intact:');
      r.run(w.repo, 'your clone', 'log', '--oneline', '-3', 'refs/beadweaver/main');
      r.run(w.repo, 'your clone', 'status', '--short');
      r.say('$ cat shared.txt   (your working tree)');
      r.say(fs.readFileSync(path.join(w.repo, 'shared.txt'), 'utf8').trimEnd());
      r.blank();
      r.say('Origin carries the land too, so a teammate who pulls has it:');
      r.run(w.origin, 'origin', 'log', '--oneline', '-3', 'main');
      return r.text();
    },
  },
  {
    id: '02-direct-push',
    title: 'A direct push to origin main, absorbed by the next land',
    problem: 'A small repo that pushes straight to main cannot use the tool',
    async run(w) {
      const r = recorder();
      fs.writeFileSync(path.join(w.teammate, 'direct.txt'), 'pushed by hand\n');
      git(w.teammate, 'add', 'direct.txt');
      git(w.teammate, 'commit', '-q', '-m', 'hotfix pushed straight to main');
      git(w.teammate, 'pull', '-q', '--rebase', 'origin', 'main');
      git(w.teammate, 'push', '-q', 'origin', 'main');
      r.say('A teammate pushes to origin main by hand, with no bead and no queue:');
      r.run(w.origin, 'origin', 'log', '--oneline', '-4', 'main');
      r.blank();
      w.bead('bw-demo2', { 'second.txt': 'the next bead\n' });
      r.say('The queue reads origin on its slow clock (or when you press Sync with origin), absorbs the hotfix, and the next bead is verified on top of it:');
      const caught = await w.gitQueue.catchUp(); // what activation, the slow timer and Sync with origin run; the next bead is then verified on the new base
      r.say(`Catch-up (Sync with origin): ${caught.kind}. What landed now includes the hotfix.`);
      const outcome = await w.land('bw-demo2');
      r.say(`queue: ${outcome.kind} ${short(outcome.commit)}`);
      r.blank();
      r.run(w.origin, 'origin', 'log', '--oneline', '-5', 'main');
      r.blank();
      const tip = git(w.origin, 'rev-parse', 'main');
      r.say(`origin main == what landed: ${tip === w.landedRef() ? 'yes' : 'NO'}`);
      r.say(`the hotfix is in it: ${git(w.origin, 'show', `${tip}:direct.txt`) === 'pushed by hand' ? 'yes' : 'NO'}; so is the bead: ${git(w.origin, 'show', `${tip}:second.txt`) === 'the next bead' ? 'yes' : 'NO'}`);
      return r.text();
    },
  },
  {
    id: '03-conflict-resolved-once',
    title: 'A conflict, resolved once by merging the ref in',
    problem: 'A bead branch must be rebased to catch up, so a resolved conflict can reopen',
    async run(w) {
      const r = recorder();
      const wtC = w.bead('bw-demo3', { 'conflict.txt': 'greeting: hello, from bead 3\n' });
      w.bead('bw-demo4', { 'conflict.txt': 'greeting: hello, from bead 4\n' });
      await w.land('bw-demo4');
      r.say('Two beads changed the same line. Bead 4 landed first; bead 3 now conflicts with main:');
      r.run(w.repo, 'your clone', 'log', '--oneline', '-3', 'refs/beadweaver/main');
      r.blank();
      const before = git(wtC, 'rev-parse', 'HEAD');
      let told;
      const fixInSession = async (_issue, failure) => {
        told = failure;
        // What the bead's own session does when the queue sends it the conflict: the merge is already paused in its worktree.
        fs.writeFileSync(path.join(wtC, 'conflict.txt'), 'greeting: hello, from bead 3 and bead 4\n');
        git(wtC, 'add', 'conflict.txt');
        git(wtC, '-c', 'core.editor=true', 'merge', '--continue');
        return { sent: true, attempt: 1, via: 'message' };
      };
      const sent = await w.land('bw-demo3', { fixInSession }, 'sent-back');
      r.say(`queue: ${sent.kind} -- ${sent.reason}`);
      r.say(`the session is told to merge the ref into its branch, resolve once and continue (${told.files.join(', ')}):`);
      r.run(wtC, 'bead 3 worktree', 'log', '--oneline', '--graph', '-4');
      r.blank();
      // the session's next handoff verifies and the bead is Ready to merge again
      await w.backend.removeLabel('bw-demo3', 'dispatch-running');
      await w.backend.addLabel('bw-demo3', 'dispatch-merging');
      // read the branch's history now: landing it deletes the branch
      const stillThere = isAncestor(w.repo, before, 'bead/bw-demo3');
      const reflog = git(w.repo, 'reflog', 'show', 'bead/bw-demo3').split('\n');
      const merged = await w.land('bw-demo3');
      r.say(`The bead goes back to Ready to merge and the queue lands it: ${merged.kind} ${short(merged.commit)}`);
      r.blank();
      r.say('Nothing rewrote the branch: its first commit is still the one it started with, and the reflog has no rebase.');
      r.say(`$ git merge-base --is-ancestor ${short(before)} bead/bw-demo3   -> ${stillThere ? 'yes, still there' : 'NO'}`);
      r.say(`$ git reflog bead/bw-demo3   -> ${reflog.length} entries, any rebase: ${reflog.some((l) => /rebase/i.test(l)) ? 'YES' : 'none'}`);
      r.say(`landed conflict.txt: ${git(w.repo, 'show', 'refs/beadweaver/main:conflict.txt')}`);
      return r.text();
    },
  },
  {
    id: '04-squash-and-merge',
    title: 'One bead lands as a squash, the next as a merge commit',
    problem: 'A project cannot choose merge commits over squashes',
    async run(w) {
      const r = recorder();
      fs.mkdirSync(path.dirname(w.localSettingsFile), { recursive: true });
      const set = (strategy) => fs.writeFileSync(w.localSettingsFile, JSON.stringify({ landStrategy: strategy }));
      w.bead('bw-demo5', { 'five.txt': '5\n' });
      w.bead('bw-demo6', { 'six.txt': '6\n' });
      const tip5 = git(w.repo, 'rev-parse', 'bead/bw-demo5'); // landing deletes the branches; keep their tips to ask about them after
      const tip6 = git(w.repo, 'rev-parse', 'bead/bw-demo6');
      set('squash');
      r.say(`landStrategy = ${w.settings().settings.landStrategy} (from ${w.settings().sources.landStrategy}). Bead 5 lands:`);
      const a = await w.land('bw-demo5');
      set('merge');
      r.say(`landStrategy = ${w.settings().settings.landStrategy} (from ${w.settings().sources.landStrategy}). Bead 6 lands:`);
      const b = await w.land('bw-demo6');
      fs.rmSync(w.localSettingsFile, { force: true });
      r.blank();
      r.run(w.repo, 'your clone', 'log', '--oneline', '--graph', '-6', 'refs/beadweaver/main');
      r.blank();
      r.say(`bead 5 (squash): ${parentCount(w.repo, a.commit)} parent -- one commit; its branch tip is on main: ${isAncestor(w.repo, tip5, a.commit) ? 'yes' : 'no'}`);
      r.say(`bead 6 (merge):  ${parentCount(w.repo, b.commit)} parents -- a merge commit; its branch tip is on main: ${isAncestor(w.repo, tip6, b.commit) ? 'yes' : 'no'}`);
      r.say('The setting flipped between two lands; no migration, and both are on the same ref.');
      return r.text();
    },
  },
  {
    id: '05-repo-setting',
    title: 'A repo setting takes effect only after it lands',
    problem: 'A project cannot share its settings through the repo',
    async run(w) {
      const r = recorder();
      // the project is on the default, squash, and one bead moves it to merge by editing .beadweaver/settings.json
      fs.rmSync(w.localSettingsFile, { force: true });
      w.bead('bw-demo7', { [SETTINGS]: `${JSON.stringify({ landStrategy: 'merge' }, null, 2)}\n` });
      w.bead('bw-demo8', { 'eight.txt': '8\n' });
      const show = (when) => {
        const s = w.settings();
        r.say(`${when}: landStrategy = ${s.settings.landStrategy} (from ${s.sources.landStrategy})`);
      };
      r.say('Bead 7 edits .beadweaver/settings.json to say landStrategy: merge. Bead 8 is waiting behind it.');
      show('before bead 7 lands');
      const seven = await w.land('bw-demo7');
      r.say(`bead 7 landed ${short(seven.commit)} as ${parentCount(w.repo, seven.commit) === 1 ? 'a squash (the settings of its base applied)' : 'a MERGE'}`);
      show('after bead 7 lands');
      r.blank();
      const eight = await w.land('bw-demo8');
      r.say(`bead 8 landed ${short(eight.commit)} as ${parentCount(w.repo, eight.commit) === 2 ? 'a merge commit (the repo setting now applies)' : 'a SQUASH'}`);
      r.blank();
      r.run(w.repo, 'your clone', 'log', '--oneline', '--graph', '-5', 'refs/beadweaver/main');
      r.say('Your checkout never held the file: the setting is read from what landed, not from any working tree.');
      return r.text();
    },
  },
];

function parentCount(repo, sha) {
  return git(repo, 'rev-list', '--parents', '-n', '1', sha).split(' ').length - 1;
}

function isAncestor(repo, a, b) {
  try {
    git(repo, 'merge-base', '--is-ancestor', a, b);
    return true;
  } catch {
    return false;
  }
}

module.exports = { SCENES, createWorld, git, parentCount, isAncestor };
