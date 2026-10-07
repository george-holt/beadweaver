'use strict';
// Open an Extension Development Host from a bead worktree (.beads/worktrees/<id>) on bw-demo,
// without opening the worktree as a folder (bw-tfft). Run from the main repo window via the
// "Run Extension from a bead worktree" launch config, or: node scripts/dev-host.js [bead-id]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline/promises');
const { spawnSync, execFileSync } = require('node:child_process');

const DEMO = path.join(os.homedir(), 'source', 'bw-demo');

function listWorktrees(root) {
  const dir = path.join(root, '.beads', 'worktrees');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

const needsInstall = (dir) => !fs.existsSync(path.join(dir, 'node_modules'));

// VS Code-hosted terminals set ELECTRON_RUN_AS_NODE, which makes `code` reject its own flags.
function hostEnv(env) {
  const { ELECTRON_RUN_AS_NODE, ...rest } = env;
  return rest;
}

const hostArgs = (worktree, demo) => [`--extensionDevelopmentPath=${worktree}`, demo];

function resolvePick(answer, names) {
  const a = String(answer).trim();
  if (names.includes(a)) return a;
  const n = Number(a);
  return Number.isInteger(n) && n >= 1 && n <= names.length ? names[n - 1] : undefined;
}

function run(cmd, args, cwd, env) {
  console.log(`> ${cmd} ${args.join(' ')}   (${cwd})`);
  const r = spawnSync(cmd, args, { cwd, env, stdio: 'inherit', shell: true });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (exit ${r.status})`);
}

async function main() {
  // The main checkout, even when this script runs from inside a worktree.
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: __dirname,
    encoding: 'utf8',
  }).trim();
  const root = path.dirname(common);
  const names = listWorktrees(root);
  if (names.length === 0) throw new Error(`no worktrees under ${path.join(root, '.beads', 'worktrees')}`);
  let pick = process.argv[2] && resolvePick(process.argv[2], names);
  if (!pick) {
    names.forEach((n, i) => console.log(`  ${i + 1}) ${n}`));
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    pick = resolvePick(await rl.question('Worktree (number or id): '), names);
    rl.close();
  }
  if (!pick) throw new Error('not a listed worktree');
  const wt = path.join(root, '.beads', 'worktrees', pick);
  const env = hostEnv(process.env);
  if (needsInstall(wt)) run('npm', ['ci'], wt, env);
  run('npm', ['run', 'compile'], wt, env);
  run('code', hostArgs(wt, DEMO), wt, env);
}

module.exports = { listWorktrees, needsInstall, hostEnv, hostArgs, resolvePick };

if (require.main === module) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
