import * as assert from 'assert';
import { dispatchPermissionFlags } from '../../../dispatch/permissions';
import { isolationFlags, isolationSettingsJson } from '../../../dispatch/isolation';

// bw-ymry: a dispatched session loads project and local settings only, and not the user's CLAUDE.md
// (docs/design/clean-install.md section 4 V2, V5).

suite('dispatch isolation (bw-ymry)', () => {
  test('settings exclude the absolute forward-slash user CLAUDE.md, the only form that worked (V5)', () => {
    const json = JSON.parse(isolationSettingsJson('~'));
    assert.deepStrictEqual(json, { claudeMdExcludes: ['~/.claude/CLAUDE.md'] });
    assert.deepStrictEqual(JSON.parse(isolationSettingsJson('/home/g')).claudeMdExcludes, ['/home/g/.claude/CLAUDE.md']);
  });

  // bw-rxvd: the user's renderer choice is display-only, so it is carried into the session; nothing else is.
  test("the user's tui setting is carried over, and no other user setting is", () => {
    const user = JSON.stringify({ tui: 'fullscreen', hooks: { PreToolUse: [] }, permissions: { allow: ['Bash(*)'] }, model: 'opus' });
    assert.deepStrictEqual(JSON.parse(isolationSettingsJson('/home/g', user)), { claudeMdExcludes: ['/home/g/.claude/CLAUDE.md'], tui: 'fullscreen' });
  });

  test('no tui setting, an unreadable file or a non-string tui leaves the file as before', () => {
    const before = { claudeMdExcludes: ['/home/g/.claude/CLAUDE.md'] };
    for (const user of [undefined, '', '{not json', '[]', 'null', JSON.stringify({ model: 'opus' }), JSON.stringify({ tui: true }), JSON.stringify({ tui: 'full screen; rm' })]) {
      assert.deepStrictEqual(JSON.parse(isolationSettingsJson('/home/g', user)), before, String(user));
    }
  });

  test('flags name project,local sources and the generated settings file', () => {
    assert.strictEqual(isolationFlags('C:/s/iso.json'), '--setting-sources "project,local" --settings "C:/s/iso.json"');
  });

  test('a path that cannot sit on a command line is refused', () => {
    assert.throws(() => isolationFlags('C:/a"b.json'));
  });

  test('permission flags launch with Claude in Chrome off, with or without isolation (bw-zmxc)', () => {
    assert.match(dispatchPermissionFlags([]), /--permission-mode manual --no-chrome --allowedTools /);
    assert.match(dispatchPermissionFlags([], undefined, [], 'C:/s/iso.json', 'auto'), /--permission-mode auto --no-chrome /);
  });

  test('permission flags carry isolation after --disallowedTools, and a flag follows it before the prompt', () => {
    const flags = dispatchPermissionFlags([], undefined, [], 'C:/s/iso.json');
    assert.ok(flags.includes('--setting-sources "project,local" --settings "C:/s/iso.json"'), flags);
    // Both flags present, in that order (an indexOf comparison passed with --disallowedTools missing: -1 < n).
    assert.match(flags, /--disallowedTools [\s\S]* --setting-sources /);
    assert.ok(flags.trimEnd().endsWith('"C:/s/iso.json"'), 'isolation is the non-variadic tail');
    assert.ok(!dispatchPermissionFlags([]).includes('--setting-sources'));
  });
});
