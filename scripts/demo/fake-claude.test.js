'use strict';
// Run: node --test scripts/demo/fake-claude.test.js
const test = require('node:test');
const assert = require('node:assert');
const { plan } = require('./fake-claude');

const UUID = '11111111-2222-3333-4444-555555555555';

test('a launch: the bead id from the prompt, the session id it was given, and its linger from BW_FAKE_LINGERS', () => {
  const p = plan(['-p', '--session-id', UUID, '/bw-dispatch demo-a'], { BW_FAKE_LINGERS: 'demo-b:5,demo-a:40' }, '/x');
  assert.deepStrictEqual(p.argv, ['demo-a', '--session-id', UUID, '--linger', '40']);
});

test('a Stealth launch runs the plugin\'s own command: /beadweaver-kit:bw-dispatch-stealth <id> (bw-dfsv.8)', () => {
  assert.deepStrictEqual(plan(['-p', '--session-id', UUID, '/beadweaver-kit:bw-dispatch-stealth team-app-x7k'], {}, '/x').argv, ['team-app-x7k', '--session-id', UUID]);
  assert.strictEqual(plan(['-p', '/beadweaver-kit:bw-dispatch demo-a'], {}, '/x').argv[0], 'demo-a');
});

test('a launch of a bead named in BW_FAKE_NOHANDOFF_LAUNCH or _ALWAYS ends without a handoff', () => {
  assert.ok(plan(['-p', '/bw-dispatch demo-a'], { BW_FAKE_NOHANDOFF_LAUNCH: 'demo-a' }, '/x').argv.includes('--no-handoff'));
  assert.ok(plan(['-p', '/bw-dispatch demo-a'], { BW_FAKE_NOHANDOFF_ALWAYS: 'demo-z,demo-a' }, '/x').argv.includes('--no-handoff'));
  assert.ok(!plan(['-p', '/bw-dispatch demo-a'], { BW_FAKE_NOHANDOFF_LAUNCH: 'demo-b' }, '/x').argv.includes('--no-handoff'));
});

test('a resume: the bead id is the worktree name, no linger, and only _ALWAYS withholds the handoff', () => {
  const cwd = String.raw`C:\w\.beads\worktrees\demo-a`;
  const resumed = plan(['-p', '--resume', UUID, 'fix it'], { BW_FAKE_LINGERS: 'demo-a:40', BW_FAKE_NOHANDOFF_LAUNCH: 'demo-a' }, cwd);
  assert.deepStrictEqual(resumed.argv, ['demo-a', '--session-id', UUID]);
  assert.strictEqual(resumed.revision, 'fix it');
  assert.ok(plan(['-p', '--resume', UUID, 'x'], { BW_FAKE_NOHANDOFF_ALWAYS: 'demo-a' }, cwd).argv.includes('--no-handoff'));
});

test('a resume stays alive for BW_FAKE_RESUME_LINGER seconds, so a retrying bead is visible in flight', () => {
  const cwd = String.raw`C:\w\.beads\worktrees\demo-a`;
  assert.deepStrictEqual(plan(['-p', '--resume', UUID, 'x'], { BW_FAKE_RESUME_LINGER: '8' }, cwd).argv, ['demo-a', '--session-id', UUID, '--linger', '8']);
});

test('BW_FAKE_ASK passes --ask through on both a launch and a resume', () => {
  assert.deepStrictEqual(plan(['-p', '/bw-dispatch demo-a'], { BW_FAKE_ASK: 'demo-z,demo-a' }, '/x').argv, ['demo-a', '--ask', 'demo-a']);
  const cwd = String.raw`C:\w\.beads\worktrees\demo-a`;
  assert.deepStrictEqual(plan(['-p', '--resume', UUID, 'x'], { BW_FAKE_ASK: 'demo-a' }, cwd).argv, ['demo-a', '--session-id', UUID, '--ask', 'demo-a']);
  assert.ok(!plan(['-p', '/bw-dispatch demo-a'], { BW_FAKE_ASK: 'demo-b' }, '/x').argv.includes('--ask'));
});

test('BW_FAKE_LIVE_ASK asks over the ask MCP server on a launch only, with the question and tool_use_id it is given (bw-dbjw.6)', () => {
  const question = { questions: [{ question: 'q?', header: 'h', multiSelect: false, options: [{ label: 'a', description: 'b' }, { label: 'c', description: 'd' }] }] };
  const env = { BW_FAKE_LIVE_ASK: 'demo-a', BW_FAKE_LIVE_ASK_INPUT: JSON.stringify(question), BW_FAKE_LIVE_ASK_ID: 'toolu_x' };
  assert.deepStrictEqual(plan(['-p', '/bw-dispatch demo-a'], env, '/x').liveAsk, { input: question, toolUseId: 'toolu_x' });
  assert.strictEqual(plan(['-p', '/bw-dispatch demo-b'], env, '/x').liveAsk, undefined);
  assert.strictEqual(plan(['-p', '--resume', UUID, 'x'], env, String.raw`C:\w\.beads\worktrees\demo-a`).liveAsk, undefined);
  assert.throws(() => plan(['-p', '/bw-dispatch demo-a'], { BW_FAKE_LIVE_ASK: 'demo-a' }, '/x'), /BW_FAKE_LIVE_ASK_INPUT/);
});

test('BW_FAKE_TERMINAL_ASK asks in the terminal on a launch only, after BW_FAKE_TERMINAL_ASK_AFTER seconds, as the session it was given (bw-zdzd.5)', () => {
  const question = { questions: [{ question: 'q?', header: 'h', multiSelect: false, options: [{ label: 'a', description: 'b' }, { label: 'c', description: 'd' }] }] };
  const env = { BW_FAKE_TERMINAL_ASK: 'demo-a', BW_FAKE_TERMINAL_ASK_INPUT: JSON.stringify(question), BW_FAKE_TERMINAL_ASK_AFTER: '20', CLAUDE_CONFIG_DIR: '/tmp/cfg' };
  assert.deepStrictEqual(plan(['-p', '--session-id', UUID, '/bw-dispatch demo-a'], env, '/x').terminalAsk, { input: question, afterSeconds: 20, configDir: '/tmp/cfg', sessionId: UUID });
  assert.strictEqual(plan(['-p', '/bw-dispatch demo-b'], env, '/x').terminalAsk, undefined);
  assert.strictEqual(plan(['-p', '--resume', UUID, 'x'], env, String.raw`C:\w\.beads\worktrees\demo-a`).terminalAsk, undefined);
  assert.throws(() => plan(['-p', '/bw-dispatch demo-a'], { ...env, CLAUDE_CONFIG_DIR: '' }, '/x'), /CLAUDE_CONFIG_DIR/);
});

test('BW_FAKE_STAYS keeps a launch alive after its handoff, as a real session idles at its prompt, so landing it closes its terminal (bw-zdzd.5)', () => {
  assert.strictEqual(plan(['-p', '/bw-dispatch demo-a'], { BW_FAKE_STAYS: 'demo-z,demo-a' }, '/x').stays, true);
  assert.strictEqual(plan(['-p', '/bw-dispatch demo-b'], { BW_FAKE_STAYS: 'demo-a' }, '/x').stays, undefined);
});

test('BW_FAKE_DECISION_ONLY passes --decision-only: the ask is a decision with no free-text question (bw-jbnb.12)', () => {
  assert.ok(plan(['-p', '/bw-dispatch demo-a'], { BW_FAKE_DECISION_ONLY: 'demo-z,demo-a' }, '/x').argv.includes('--decision-only'));
  assert.ok(!plan(['-p', '/bw-dispatch demo-a'], { BW_FAKE_DECISION_ONLY: 'demo-b' }, '/x').argv.includes('--decision-only'));
});

test('BW_FAKE_SPEND passes --spend <usd per step> on a launch only, so a runaway session climbs its transcript cost (bw-jbnb.12)', () => {
  assert.deepStrictEqual(plan(['-p', '--session-id', UUID, '/bw-dispatch demo-a'], { BW_FAKE_SPEND: 'demo-b:9,demo-a:1.5' }, '/x').argv, ['demo-a', '--session-id', UUID, '--spend', '1.5']);
  assert.ok(!plan(['-p', '/bw-dispatch demo-b'], { BW_FAKE_SPEND: 'demo-a:1.5' }, '/x').argv.includes('--spend'));
  assert.ok(!plan(['-p', '--resume', UUID, 'x'], { BW_FAKE_SPEND: 'demo-a:1.5' }, String.raw`C:\w\.beads\worktrees\demo-a`).argv.includes('--spend'));
});

test('a merge-queue conflict sent back to the session (bw-eptd.8) is an interactive resume like any other: revise and hand off', () => {
  const cwd = String.raw`C:\w\.beads\worktrees\demo-b`;
  const prompt = 'The merge queue could not land this bead: rebasing it onto main conflicts in: shared_feature.py. The rebase is paused in this worktree.';
  const p = plan(['--permission-mode', 'auto', '--resume', UUID, prompt], {}, cwd);
  assert.deepStrictEqual(p.argv, ['demo-b', '--session-id', UUID]);
  assert.strictEqual(p.revision, prompt);
});

test('an interactive launch (--allowedTools, no --output-format) never waits on stdin: only the AI review call pipes a prompt (bw-uvke.24)', async () => {
  const { spawn } = require('node:child_process');
  // stdin is a pipe left open and never written to, as a terminal's is: a read of it would block until the timeout.
  const child = spawn(process.execPath, [require.resolve('./fake-claude'), '--allowedTools', 'Read', '--session-id', UUID, '/bw-dispatch demo-no-such-bead'], { stdio: ['pipe', 'pipe', 'pipe'], cwd: require('node:os').tmpdir() });
  const exited = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill();
      resolve(false);
    }, 15_000);
    child.on('exit', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
  assert.ok(exited, 'the launch hung reading stdin');
});
