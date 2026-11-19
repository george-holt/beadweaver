'use strict';

// A scripted session's question asked in its own terminal (bw-zdzd.5): the session file the cockpit reads says waiting
// while it waits and busy once answered, and the typed number picks the option.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const t = require('./terminal-ask');

const INPUT = {
  questions: [
    { question: 'q?', header: 'H', multiSelect: false, options: [{ label: 'Just goodbye', description: 'always' }, { label: 'Good evening', description: 'after 6pm' }] },
  ],
};

test('the typed number or label picks the option; anything else picks nothing', () => {
  assert.strictEqual(t.pickAnswer(INPUT, '1'), 'Just goodbye');
  assert.strictEqual(t.pickAnswer(INPUT, ' 2 '), 'Good evening');
  assert.strictEqual(t.pickAnswer(INPUT, 'just goodbye'), 'Just goodbye');
  assert.strictEqual(t.pickAnswer(INPUT, '3'), undefined);
  assert.strictEqual(t.pickAnswer(INPUT, ''), undefined);
});

test('the question shows its header, each option numbered with its description, and the prompt', () => {
  const lines = t.renderQuestion(INPUT);
  assert.ok(lines.includes('● H') && lines.includes('  q?'));
  assert.ok(lines.includes('  1. Just goodbye') && lines.includes('     always') && lines.includes('  2. Good evening'));
  assert.match(lines[lines.length - 1], /Type a number \(1-2\)/);
});

test('the session file says waiting while the question is up and busy once it is answered', async () => {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-terminal-ask-'));
  try {
    const file = path.join(configDir, 'sessions', '4242.json');
    const said = [];
    const seen = [];
    const lines = ['9', '1'];
    const answer = await t.terminalAsk({
      input: INPUT,
      configDir,
      pid: 4242,
      sessionId: 'sess-1',
      cwd: 'C:/w/demo-a',
      say: (s) => said.push(s),
      ask: async () => {
        seen.push(JSON.parse(fs.readFileSync(file, 'utf8')).status);
        return lines.shift();
      },
    });
    assert.strictEqual(answer, 'Just goodbye');
    assert.deepStrictEqual(seen, ['waiting', 'waiting'], 'a wrong number asks again, still waiting');
    // The fields src/dispatch/claudeSessions.ts parseSessionFile reads.
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')),{ pid: 4242, sessionId: 'sess-1', cwd: 'C:/w/demo-a', status: 'busy' });
    assert.ok(said.some((s) => s === 'the human answered in the terminal: Just goodbye'));
  } finally {
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test('the session has a transcript ending on its question, so a waiting session reads as asked, not as a dead turn (bw-tagp, bw-yhez)', async () => {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-terminal-ask-'));
  try {
    const cwd = 'C:/w/demo-a';
    let during;
    await t.terminalAsk({
      input: INPUT, configDir, pid: 1, sessionId: 'sess-2', cwd, say: () => {},
      ask: async () => {
        during = fs.readFileSync(path.join(configDir, 'projects', 'C--w-demo-a', 'sess-2.jsonl'), 'utf8');
        return '1';
      },
    });
    const rows = during.trim().split('\n').map((l) => JSON.parse(l));
    assert.strictEqual(rows.at(-1).type, 'assistant', 'the last row is the assistant\'s');
    assert.strictEqual(rows.at(-1).message.content[0].name, 'AskUserQuestion');
    assert.deepStrictEqual(rows.at(-1).message.content[0].input, INPUT);
  } finally {
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});
