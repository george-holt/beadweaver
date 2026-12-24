'use strict';
// bw-dhns.12: the hook that refuses the Write and Edit tools outside the worktree on a bounded Linux session.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');

const GATE = path.join(__dirname, 'write-gate.js');

function world(run) {
  const top = fs.realpathSync.native(tempWorkspace('bw-gate-', { root: os.tmpdir() }));
  try {
    const at = (...p) => path.join(top, ...p);
    for (const d of ['worktree', 'main', 'config', 'media', 'tmp']) fs.mkdirSync(at(d));
    const env = { ...process.env, CLAUDE_PROJECT_DIR: at('worktree'), CLAUDE_CONFIG_DIR: at('config'), CLAUDE_CODE_TMPDIR: at('tmp') };
    const ask = (file, tool = 'Write', key = 'file_path') => spawnSync(process.execPath, [GATE, at('media')], { input: JSON.stringify({ tool_name: tool, tool_input: { [key]: file }, cwd: at('worktree') }), env, encoding: 'utf8' });
    run({ at, ask, env });
  } finally {
    removeTempWorkspace(top);
  }
}

const claudeTemp = (at) => at('tmp', `claude-${process.getuid ? process.getuid() : 0}`, 'p', 's', 'scratchpad', 'h.json');

test('the worktree, Claude Code\'s temp, memory and plans, and the folders given are written', () => {
  world(({ at, ask }) => {
    for (const file of [at('worktree', 'a', 'new.txt'), 'relative.txt', claudeTemp(at), at('config', 'projects', 'x', 'memory', 'm.md'), at('config', 'plans', 'p.md'), at('media', 'shot.png')]) {
      const r = ask(file);
      assert.equal(r.status, 0, `${file}: ${r.stderr}`);
    }
  });
});

test('Claude Code\'s temp follows TMPDIR when CLAUDE_CODE_TMPDIR is unset, and only its own folder there', () => {
  world(({ at, ask, env }) => {
    delete env.CLAUDE_CODE_TMPDIR;
    Object.assign(env, { TMPDIR: at('tmp'), TEMP: at('tmp'), TMP: at('tmp') }); // what os.tmpdir() reads, per platform
    assert.equal(ask(claudeTemp(at)).status, 0);
    assert.equal(ask(at('tmp', 'x')).status, 2);
  });
});

test('anywhere else is refused, for every tool that writes a file, and the refusal names the path', () => {
  world(({ at, ask }) => {
    for (const file of [at('main', 'x'), at('main', '.git', 'hooks', 'pre-commit'), at('config', 'hooks', 'x'), at('config', 'projects', 'x', 'memory', '..', '..', '..', 'settings.json'), at('tmp', 'x'), at('worktree', '..', 'main', 'x'), at('worktree-2', 'x')]) {
      const r = ask(file);
      assert.equal(r.status, 2, file);
      assert.match(r.stderr, /outside the worktree/);
    }
    assert.equal(ask(at('main', 'n.ipynb'), 'NotebookEdit', 'notebook_path').status, 2);
  });
});

test('a link in the worktree that points out is followed, dangling or not', () => {
  world(({ at, ask }) => {
    fs.symlinkSync(at('main'), at('worktree', 'out'), 'junction');
    assert.equal(ask(at('worktree', 'out', 'x')).status, 2);
    fs.symlinkSync(at('main', 'not-yet'), at('worktree', 'dangling'), 'junction');
    assert.equal(ask(at('worktree', 'dangling', 'x')).status, 2);
  });
});

test('what it cannot read is refused', () => {
  const r = spawnSync(process.execPath, [GATE], { input: 'not json', env: { ...process.env, CLAUDE_PROJECT_DIR: os.tmpdir() }, encoding: 'utf8' });
  assert.equal(r.status, 2);
});
