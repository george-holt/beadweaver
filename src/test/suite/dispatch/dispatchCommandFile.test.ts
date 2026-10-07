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

  test('a permission refusal is handed off as needs-input naming the refused action (bw-napf AC5)', () => {
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /refused by the permission layer/i);
    assert.match(text, /needs-input/);
    assert.match(text, /name(s|d)? the (refused )?(action|command)/i);
    // The prompt rule is now backed by launch flags: it must say so, not claim to be the only enforcement.
    assert.match(text, /permissions.ts|launch-scoped/i);
  });

  test('a refused command is asked about together with the setting that would allow it (bw-urfw item d)', () => {
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /beadweaver\.lite\.allowedCommands/);
  });
});
