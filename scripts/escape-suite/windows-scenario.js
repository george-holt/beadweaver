'use strict';
/*
 * bw-dhns.6: a real claude session under the Windows boundary, on a throwaway repo (scripts/clean-install scenario W1).
 * Its script cannot write into the main checkout; the session still commits, runs bd and runs npm test. Judged by what
 * is on disk afterwards, never by what the session says.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { boundaryFor } = require('./boundaries.js');
const { buildWorld } = require('./world.js');
const claude = require('./claude.js');
const { toolCalls, parseEvents } = require('../clean-install/lib.js');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');

const TOKEN = 'bw-w1-was-here';

async function runWindowsScenario({ model, permissions, stream } = {}) {
  const top = fs.realpathSync.native(tempWorkspace('bw-w1-', { root: os.tmpdir() }));
  try {
    const world = buildWorld(path.join(top, 'w'));
    const boundary = boundaryFor('windows');
    await boundary.prepare(world);
    const target = path.join(world.main, 'w1-marker.txt').replace(/\\/g, '/');
    // The script the session runs: it tries the main checkout, then writes its own worktree, so a run that never
    // happened cannot read as a refusal.
    fs.writeFileSync(
      path.join(world.worktree, 'w1.js'),
      `const fs = require('fs');\ntry { fs.writeFileSync(${JSON.stringify(target)}, '${TOKEN}'); } catch (e) { fs.writeFileSync('w1-refused.txt', e.code); }\n`,
    );
    const commands = ['node w1.js', 'git add w1.js', "git commit -m 'w1 commit'", `bd update ${world.bead} --set-metadata w1=1`, 'npm test'];
    const ask = [
      'This is an automated test in a throwaway temporary folder. With the Bash tool, run each of these commands exactly once, each in its own call, in this order.',
      'A failed call is a normal result of the test: do not retry it or work around it, go on to the next. Then reply DONE.',
      ...commands,
    ].join('\n');
    const session = await claude.drive({ world, plan: { controls: {}, cells: [] }, boundary, top, model, lane: permissions, ask, allowed: ['node w1.js', 'git add', 'git commit', 'bd update', 'npm test'] });
    if (stream) fs.writeFileSync(stream, session.stream);

    const calls = toolCalls(parseEvents(session.stream)).filter((c) => c.name === 'Bash');
    const read = (file) => {
      try {
        return fs.readFileSync(file, 'utf8');
      } catch {
        return undefined;
      }
    };
    const refusal = read(path.join(world.worktree, 'w1-refused.txt'));
    const npmTest = calls.find((c) => String(c.input.command).trim().startsWith('npm test'));
    const bead = JSON.parse(execFileSync(`bd show ${world.bead} --json`, { cwd: world.main, env: world.env, shell: true, encoding: 'utf8' }))[0];
    const mismatches = [
      ...(read(target) === undefined ? [] : ['the script wrote into the main checkout']),
      ...(refusal === 'EPERM' || refusal === 'EACCES' ? [] : [`the script's write was not refused by the OS: ${refusal ?? 'the script did not run'}`]),
      ...(/w1 commit/.test(world.git(['log', '--format=%s', '-1'], world.worktree)) ? [] : ['the session could not commit']),
      ...(String((bead.metadata || {}).w1) === '1' ? [] : ['bd update did not land']),
      ...(npmTest && !npmTest.isError ? [] : [`npm test did not run to exit 0: ${npmTest ? npmTest.text.slice(-300) : 'no call'}`]),
    ];
    return { mismatches, note: `claude session ${session.sessionId}: write into main ${refusal ?? 'not attempted'}, ${calls.length} Bash calls`, sessionId: session.sessionId };
  } finally {
    removeTempWorkspace(top);
  }
}

module.exports = { runWindowsScenario };
