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
});
