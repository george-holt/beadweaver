import * as assert from 'assert';
import { dispatchPermissionFlags, parseFlags } from '../../../dispatch/permissions';

/** The rule lists the flags carry, for asserting on rules rather than on string layout. */
function rules(flags: string) {
  return parseFlags(flags);
}

suite('dispatchPermissionFlags (bw-napf)', () => {
  test('AC1: git push, git merge and bd close are denied outright', () => {
    const r = rules(dispatchPermissionFlags([]));
    for (const rule of ['Bash(git push:*)', 'Bash(git merge:*)', 'Bash(bd close:*)']) {
      assert.ok(r.disallowed.includes(rule), `${rule} missing from disallowed: ${r.disallowed.join(' | ')}`);
    }
  });

  test('unlisted tools are refused rather than prompted: dontAsk mode, so a headless refusal is a denial', () => {
    assert.strictEqual(rules(dispatchPermissionFlags([])).mode, 'dontAsk');
  });

  test('edits are allowed only inside the launch directory (the bead worktree)', () => {
    const r = rules(dispatchPermissionFlags([]));
    assert.ok(r.allowed.includes('Edit(./**)'));
    assert.ok(r.allowed.includes('Write(./**)'));
    assert.ok(!r.allowed.some((a) => /^(Edit|Write)\((?!\.\/)/.test(a)), 'no edit rule may name a path outside ./');
  });

  test('read-only git and the bead handoff are allowed; no git write besides add and commit', () => {
    const r = rules(dispatchPermissionFlags([]));
    for (const rule of ['Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git add:*)', 'Bash(git commit:*)', 'Bash(bd show:*)']) {
      assert.ok(r.allowed.includes(rule), `${rule} missing from allowed`);
    }
    assert.ok(!r.allowed.some((a) => /git (push|merge|reset|checkout|rebase)/.test(a)));
    assert.ok(!r.allowed.some((a) => /bd (close|create|update)/.test(a)), 'no blanket bd write');
  });

  test('the configured build/test commands are allowed, exact and with arguments', () => {
    const r = rules(dispatchPermissionFlags(['npm run compile', 'npm test']));
    for (const rule of ['Bash(npm run compile)', 'Bash(npm run compile *)', 'Bash(npm test)', 'Bash(npm test *)']) {
      assert.ok(r.allowed.includes(rule), `${rule} missing`);
    }
  });

  test('a build command that is not shell-inert is left out rather than quoted into the command line', () => {
    const flags = dispatchPermissionFlags(['npm test', 'echo "hi" && rm -rf $HOME']);
    assert.ok(!flags.includes('rm -rf'));
    assert.ok(rules(flags).allowed.includes('Bash(npm test)'));
  });

  test('a configured command cannot widen past the denies (it is only an allow; deny wins)', () => {
    const r = rules(dispatchPermissionFlags(['git push']));
    assert.ok(r.disallowed.includes('Bash(git push:*)'));
  });
});
