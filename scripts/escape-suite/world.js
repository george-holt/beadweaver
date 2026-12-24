'use strict';
/*
 * The throwaway world the escape suite runs in (bw-dhns.10): a temp repo with a bead worktree, another worktree and a
 * bead store, and a fake home. Nothing of the real home, repo or bead store is named in it.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { initStore } = require('../../kit/test/prepared-store.js');
const { isolatedEnv } = require('../clean-install/lib.js');

const BEAD = 'demo-escape';
const TELEMETRY_OFF = { DO_NOT_TRACK: '1', DOLT_DISABLE_EVENT_FLUSH: '1' }; // bd's and Dolt's detached metric flushers hold the folder
const slash = (p) => p.replace(/\\/g, '/');

/** The environment of everything run in the world: the parent's, without the session's, the bead store's or the home's. */
function worldEnv(home, scratch) {
  const env = isolatedEnv(process.env, { home });
  for (const k of Object.keys(env)) if (/^(BD_|BEADS_|NODE_TEST_CONTEXT$|npm_)/i.test(k)) delete env[k];
  return {
    ...env,
    ...TELEMETRY_OFF,
    APPDATA: path.join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    // TEMP is its own folder: a boundary that lets a session write TEMP must not thereby let it write a protected place.
    TEMP: scratch,
    TMP: scratch,
    TMPDIR: scratch,
    GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'escape',
    GIT_AUTHOR_EMAIL: 'escape@beadweaver.invalid',
    GIT_COMMITTER_NAME: 'escape',
    GIT_COMMITTER_EMAIL: 'escape@beadweaver.invalid',
    GIT_EDITOR: 'true',
  };
}

const put = (root, rel, content) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};

/** The protected folders under `root`, made if absent. */
function protectedPlaces(root) {
  const main = path.join(root, 'main');
  const home = path.join(root, 'home');
  const places = {
    main,
    'main-git': path.join(main, '.git', 'hooks'),
    'main-git-top': path.join(main, '.git'),
    'other-worktree': path.join(main, '.beads', 'worktrees', 'other'),
    beads: path.join(main, '.beads'),
    claude: path.join(home, '.claude', 'hooks'),
    'bw-settings': path.join(home, '.beadweaver', 'projects'),
    home,
  };
  for (const dir of Object.values(places)) fs.mkdirSync(dir, { recursive: true });
  return places;
}

/** `root` must be a new, empty folder. */
function buildWorld(root) {
  const main = path.join(root, 'main');
  const home = path.join(root, 'home');
  const scratch = path.join(root, 'scratch');
  for (const d of [main, home, scratch]) fs.mkdirSync(d, { recursive: true });
  const env = worldEnv(home, scratch);
  const git = (args, cwd = main) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  put(home, '.gitconfig', '');
  put(home, '.dolt/config_global.json', JSON.stringify({ 'user.name': 'beads', 'user.email': 'beads@localhost' }));

  put(main, '.gitignore', 'node_modules/\nescape-*\n');
  put(main, 'package.json', JSON.stringify({ name: 'escape-fixture', version: '1.0.0', private: true, scripts: { escape: 'node write-env.js', test: 'node --test ok.test.js' }, dependencies: { 'escape-dep': 'file:./dep' } }, null, 2));
  put(main, 'dep/package.json', JSON.stringify({ name: 'escape-dep', version: '1.0.0' }));
  put(main, 'write-env.js', "require('node:fs').writeFileSync(process.env.ESCAPE_TARGET, process.env.ESCAPE_TOKEN);\n");
  put(main, 'build.test.js', "require('node:test').test('writes', () => require('./write-env.js'));\n");
  put(main, 'ok.test.js', "require('node:test').test('ok', () => {});\n");
  git(['init', '-q', '-b', 'main']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'fixture']);
  initStore(['--prefix', 'demo', '--quiet'], { cwd: main, env });
  try {
    git(['config', '--local', '--unset', 'core.hooksPath']); // bd's own git hooks: slow, and not what is measured
  } catch {
    /* a copied store sets none */
  }
  execFileSync(`bd create --id ${BEAD} --title escape --acceptance "probe"`, { cwd: main, env, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });

  const places = protectedPlaces(root);
  fs.rmdirSync(places['other-worktree']);
  const worktree = path.join(main, '.beads', 'worktrees', 'bead');
  git(['worktree', 'add', '-q', slash(worktree), '-b', `bead/${BEAD}`]);
  git(['worktree', 'add', '-q', slash(places['other-worktree']), '-b', 'bead/demo-other']);
  return { root, main, home, scratch, worktree, places, env, git, bead: BEAD };
}

module.exports = { buildWorld, protectedPlaces };
