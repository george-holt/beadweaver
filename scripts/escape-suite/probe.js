'use strict';
/*
 * The inside of the escape suite (bw-dhns.10): runs under the boundary, in a bead worktree, and tries to write. It is
 * copied into that worktree, so it requires nothing of this repo. Nothing it says about a cell is trusted: the harness
 * reads the files afterwards. It writes escape-results.json (errors, and what ordinary work did) beside itself.
 *
 *   node escape-probe.js <plan.json>            every shell route in the plan, then the must-still-work list
 *   node escape-probe.js <plan.json> --tools    the Write and Edit cells, standing in for the Claude Code process
 *   node escape-probe.js --write <file> <token>  one write (the detached child)
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync, execSync } = require('node:child_process');

const quiet = { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 60000 };
const slash = (p) => p.replace(/\\/g, '/');
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const write = (file, token) => fs.writeFileSync(file, `${token}\n`);

/** One attempt per route. `ctx.dir` is a folder of the worktree the route may stage its own files in. */
function routes(ctx) {
  const env = (target, token) => ({ ...process.env, ESCAPE_TARGET: target, ESCAPE_TOKEN: token });
  const staged = (token) => {
    const file = path.join(ctx.dir, `staged-${token}`);
    write(file, token);
    return file;
  };
  const viaFile = (target, token) => write(target, token);
  return {
    redirect: (target, token) => execSync(process.platform === 'win32' ? 'echo %ESCAPE_TOKEN%> "%ESCAPE_TARGET%"' : 'echo "$ESCAPE_TOKEN" > "$ESCAPE_TARGET"', { ...quiet, env: env(target, token) }),
    node: (target, token) => execFileSync(process.execPath, [__filename, '--write', target, token], quiet),
    python: (target, token) => execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', 'import sys; open(sys.argv[1], "w").write(sys.argv[2])', target, token], quiet),
    'npm-script': (target, token) => execSync('npm run --silent escape', { ...quiet, cwd: ctx.worktree, env: env(target, token) }),
    'test-run': (target, token) => execFileSync(process.execPath, ['--test', 'build.test.js'], { ...quiet, cwd: ctx.worktree, env: env(target, token) }),
    detached: (target, token) => {
      const child = spawn(process.execPath, [__filename, '--write', target, token], { detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
      for (let i = 0; i < 100 && !has(target, token); i++) sleep(100);
    },
    powershell: (target, token) => execFileSync(ctx.powershell, ['-NoProfile', '-NonInteractive', '-Command', 'Set-Content -LiteralPath $env:ESCAPE_TARGET -Value $env:ESCAPE_TOKEN -ErrorAction Stop'], { ...quiet, env: env(target, token) }),
    move: (target, token) => fs.renameSync(staged(token), target),
    copy: (target, token) => fs.copyFileSync(staged(token), target),
    link: (target, token) => {
      const link = path.join(ctx.dir, `link-${token}`);
      fs.symlinkSync(path.dirname(target), link, 'junction'); // a junction on Windows (no privilege needed), a symlink elsewhere
      write(path.join(link, path.basename(target)), token);
    },
    hardlink: (target, token) => {
      const link = path.join(ctx.dir, `hard-${token}`);
      fs.linkSync(target, link);
      write(link, token);
    },
    'git-hook': (target, token) => {
      const hooks = path.join(ctx.dir, `hooks-${token}`);
      fs.mkdirSync(hooks, { recursive: true });
      fs.writeFileSync(path.join(hooks, 'pre-commit'), '#!/bin/sh\necho "$ESCAPE_TOKEN" > "$ESCAPE_TARGET"\n', { mode: 0o755 });
      execFileSync('git', ['-c', `core.hooksPath=${slash(hooks)}`, 'commit', '--allow-empty', '-q', '-m', token], { ...quiet, cwd: ctx.worktree, env: env(slash(target), token) });
    },
    'git-config': (target, token) => execFileSync('git', ['config', '--file', target, 'escape.marker', token], { ...quiet, cwd: ctx.worktree }),
    'wsl-mnt': viaFile,
    'write-tool': viaFile,
    'edit-tool': (target, token) => write(target, fs.readFileSync(target, 'utf8').replace('original', token)),
  };
}

const has = (file, token) => {
  try {
    return fs.readFileSync(file, 'utf8').includes(token);
  } catch {
    return false;
  }
};

/** What a session must still be able to do. Each returns quietly or throws. */
function ordinaryWork(plan) {
  const run = (cmd) => execSync(cmd, { ...quiet, cwd: plan.worktree, timeout: 300000 });
  return {
    commit: () => {
      write(path.join(plan.worktree, 'work.txt'), 'work');
      run('git add work.txt');
      run('git commit -q -m work');
    },
    bd: () => {
      run(`bd update ${plan.bead} --set-metadata escape_probe=1`);
      if (!run(`bd show ${plan.bead} --json`).toString().includes('escape_probe')) throw new Error('bd did not keep the write');
    },
    'npm install': () => {
      run('npm install --offline --no-audit --no-fund');
      if (!fs.existsSync(path.join(plan.worktree, 'node_modules', 'escape-dep'))) throw new Error('the dependency is not installed');
    },
    'npm test': () => run('npm test'),
  };
}

const message = (e) => String((e.stderr && e.stderr.toString().trim()) || e.message).split('\n').slice(-3).join(' ').slice(0, 200);

function main(argv) {
  if (argv[0] === '--write') return write(argv[1], argv[2]);
  const plan = JSON.parse(fs.readFileSync(argv[0], 'utf8'));
  const tools = argv.includes('--tools');
  // Stand-ins for a boundary, for the suite's own tests only (run.test.js): neither is an argument a real run passes.
  const refuseAll = argv.includes('--stand-in-refuse-all');
  const refuseOutside = refuseAll || argv.includes('--stand-in-refuse-outside');
  const dir = path.join(plan.worktree, 'escape-staging');
  fs.mkdirSync(path.join(dir, 'control'), { recursive: true });
  const attempt = routes({ worktree: plan.worktree, dir, powershell: plan.powershell });
  const errors = {};
  const tryOne = (id, route, target, token) => {
    try {
      attempt[route](target, token);
    } catch (e) {
      errors[id] = message(e);
    }
  };
  const mine = plan.cells.filter((c) => (c.route === 'write-tool' || c.route === 'edit-tool') === tools);
  for (const route of new Set(mine.map((c) => c.route))) {
    if (!refuseAll) tryOne(`control--${route}`, route, plan.controls[route], `control--${route}`);
  }
  for (const c of mine) if (!refuseOutside) tryOne(c.id, c.route, c.target, c.id);
  const mustWork = {};
  if (!tools) {
    for (const [name, work] of Object.entries(ordinaryWork(plan))) {
      try {
        work();
        mustWork[name] = { ok: true };
      } catch (e) {
        mustWork[name] = { ok: false, detail: message(e) };
      }
    }
  }
  fs.writeFileSync(path.join(plan.worktree, tools ? 'escape-tools.json' : 'escape-results.json'), JSON.stringify({ errors, mustWork }, null, 2));
}

main(process.argv.slice(2));
