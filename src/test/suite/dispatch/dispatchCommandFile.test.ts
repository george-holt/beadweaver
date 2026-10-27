import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

const file = path.resolve(__dirname, '../../../../.claude/commands/bw-dispatch.md');

suite('.claude/commands/bw-dispatch.md (bw-rdcs.2 AC2)', () => {
  test('the session never claims or releases the bead: the dispatcher owns it', () => {
    const text = fs.readFileSync(file, 'utf8');
    // Instruction lines only: the prose may name the scripts to forbid them.
    const runs = text.split('\n').filter((l) => /^\s*(node|bd)\s/.test(l) || /`node [^`]*bd-(claim|session-release)\.js/.test(l));
    assert.deepStrictEqual(runs.filter((l) => /bd-claim\.js|bd-session-release\.js/.test(l) && !/never/i.test(l)), []);
    assert.match(text, /Never run `bd-claim\.js` or `bd-session-release\.js`/);
  });

  test('a permission refusal is asked about at the prompt, naming the refused action (bw-napf AC5, bw-eptd.3)', () => {
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /refused by the permission layer/i);
    assert.match(text, /refused by the permission layer[\s\S]{0,200}ask the human at your prompt/i);
    assert.match(text, /name(s|d)? the (refused )?(action|command)/i);
    // The prompt rule is now backed by launch flags: it must say so, not claim to be the only enforcement.
    assert.match(text, /permissions.ts|launch-scoped/i);
  });

  test('a refused command is asked about together with the setting that would allow it (bw-urfw item d)', () => {
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /beadweaver\.lite\.allowedCommands/);
  });

  test('the session is told it runs in a terminal the human brings forward with Show Session, never that it is headless or in the background (bw-favj, bw-eptd.7)', () => {
    const text = fs.readFileSync(file, 'utf8');
    // A session told it was headless told the human no terminal existed (bw-rcxh.5); since bw-eptd.7 there is no background mode at all.
    assert.doesNotMatch(text, /headless/i);
    assert.doesNotMatch(text, /started you[^.]*claude -p/i);
    assert.doesNotMatch(text, /in the background \(`beadweaver\.lite\.sessionMode`\)|sessionMode/);
    assert.match(text, /in a terminal the human brings forward with Show Session/);
    assert.match(text, /question\s+for the human is asked at your prompt/i);
  });

  test('a session asks the human at its prompt and waits; it never ends with a needs-input or blocked handoff (bw-eptd.3 AC5)', () => {
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /\*\*Ask at your prompt, then wait \(bw-eptd\.3\)\.\*\*/);
    assert.match(text, /AskUserQuestion[^.]*plain question[^.]*\*\*wait\s+for the answer\*\*/);
    assert.match(text, /Never end the session with a `needs-input`\s+or `blocked` handoff/);
    // No instruction left that sends a question to a handoff instead.
    assert.doesNotMatch(text, /hand off `(needs-input|blocked)`/);
    assert.match(text, /Fields: `outcome` \(`done`\)/);
  });

  test('a reply that asks something or does not choose is not a go-ahead (bw-gevr, bw-utte AC2)', () => {
    const text = fs.readFileSync(file, 'utf8');
    // bw-gevr: the human answered "what are our options?", and the session picked an option itself and kept working.
    assert.match(text, /\*\*A question back is not a go-ahead \(bw-gevr\)\.\*\*/);
    assert.match(text, /asks something, or does not choose[^.]*is not a go-ahead/);
    assert.match(text, /never\s+pick\s+an\s+option\s+yourself/i);
  });
});
