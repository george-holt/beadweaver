'use strict';

// The explainer film's cold-open take (bw-zdzd.7): eight real Claude Code sessions on Haiku in a clone of bw-demo,
// seven accepting edits and one left at a question, none loading the person's plugins or hooks; the clone is bw-demo
// without its bead store and kit. Pure checks plus a clone of a throwaway repo: no VS Code, no claude.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const t = require('./terminals');
const run = require('./run');

test('eight sessions in the first eight cells of the 3x3 grid, the asking one in the top-left four', () => {
  assert.deepStrictEqual(t.PANES.map((p) => p.cell), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.strictEqual(new Set(t.PANES.map((p) => p.prompt)).size, 8, 'each with its own prompt');
  const askers = t.PANES.filter((p) => p.asks);
  assert.deepStrictEqual(askers.map((p) => p.cell), [2], 'one asks, in cells 1, 2, 4 or 5 so the zoom shows it at "Four"');
  assert.match(askers[0].prompt, /ask me/i);
});

test('every session is Haiku on the clone\'s settings only; seven accept edits and may run python, the asking one keeps the default prompts', () => {
  for (const p of t.PANES) {
    const args = t.sessionArgs(p);
    assert.deepStrictEqual(args.slice(0, 3), ['--setting-sources', 'project', '--strict-mcp-config'], 'none of the person\'s plugins, hooks or MCP servers');
    assert.ok(!args.includes('--safe-mode'), 'no safe-mode banner in the terminals');
    assert.deepStrictEqual(args.slice(-3), ['--model', 'haiku', p.prompt], 'the prompt is last, right after an option that takes one value');
    assert.ok(!args.includes('--dangerously-skip-permissions') && !args.includes('bypassPermissions'));
    if (p.asks) assert.ok(!args.includes('--permission-mode'), 'left to ask');
    else {
      assert.deepStrictEqual(args.slice(3, 5), ['--permission-mode', 'acceptEdits']);
      const tools = args[args.indexOf('--allowedTools') + 1];
      assert.ok(tools.split(',').includes('Bash(python *)'), 'one comma-separated value, so it cannot swallow the prompt');
      assert.strictEqual(args[args.indexOf('--allowedTools') + 2], '--model');
    }
  }
});

test('the clone is bw-demo without its bead store and kit, committed clean, and the source is left as it was', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-terminals-test-'));
  try {
    const source = path.join(root, 'bw-demo');
    for (const d of ['.beads', '.claude', '.agents', '.codex']) fs.mkdirSync(path.join(source, d), { recursive: true });
    fs.writeFileSync(path.join(source, '.agents', 'skill.md'), '# beads\n');
    fs.writeFileSync(path.join(source, '.codex', 'config.toml'), '\n');
    fs.writeFileSync(path.join(source, 'greet.py'), 'print("hello")\n');
    fs.writeFileSync(path.join(source, '.beads', 'issues.jsonl'), '{}\n');
    fs.writeFileSync(path.join(source, '.claude', 'settings.json'), '{}\n');
    fs.writeFileSync(path.join(source, 'CLAUDE.md'), '# kit\n');
    fs.writeFileSync(path.join(source, 'AGENTS.md'), '# kit\n');
    const g = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
    g(source, 'init', '-q', '-b', 'main');
    g(source, 'add', '-A');
    g(source, 'commit', '-q', '-m', 'init');
    const clone = t.stageClone(path.join(root, t.CLONE_NAME), source);
    assert.ok(fs.existsSync(path.join(clone, 'greet.py')));
    for (const f of t.DROP) assert.ok(!fs.existsSync(path.join(clone, f)), `${f} dropped`);
    assert.strictEqual(g(clone, 'status', '--porcelain').trim(), '', 'committed clean');
    for (const f of t.DROP) assert.ok(fs.existsSync(path.join(source, f)), `${f} still in the source`);
    // Staged again over its own clone: replaced. Over a folder it did not make: refused, and left alone.
    assert.strictEqual(t.stageClone(clone, source), clone);
    const foreign = path.join(root, 'someone-elses');
    fs.mkdirSync(foreign);
    fs.writeFileSync(path.join(foreign, 'keep.txt'), 'mine\n');
    assert.throws(() => t.stageClone(foreign, source), /not a greet-studio take's clone/);
    t.removeClone(foreign);
    assert.ok(fs.existsSync(path.join(foreign, 'keep.txt')), 'removeClone leaves a folder without the marker');
    t.removeClone(clone);
    assert.ok(!fs.existsSync(clone));
    assert.ok(!t.CLONE_HOME.includes(os.userInfo().username), `${t.CLONE_HOME} shows no user name`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('--section 0 is the terminals take; it always records', () => {
  assert.deepStrictEqual(run.parseSections(['--section', '0', '--out', 'x']), { sections: ['0'], rest: ['--out', 'x'] });
  assert.deepStrictEqual(t.parseArgs(['--record', '--out', 'x', '--keep']), { out: path.resolve('x'), keep: true });
});
