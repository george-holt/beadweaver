import * as assert from 'assert';
import * as path from 'path';
import { CommandFs, findCommandProblems } from '../../../dispatch/commandShadow';

const HOME = path.join('/home', 'u');
const WS = path.join('/work', 'repo');
const where = { home: HOME, workspace: WS };
const own = (name: string) => path.join(WS, '.claude', 'commands', `${name}.md`);

function fsOf(files: Record<string, string>): CommandFs {
  return {
    exists: (p) => p in files,
    readText: (p) => files[p],
  };
}

suite('commandShadow (docs/design/command-names.md)', () => {
  test('our project command alone: no problems', () => {
    assert.deepStrictEqual(findCommandProblems('bw-dispatch', where, fsOf({ [own('bw-dispatch')]: '' })), []);
  });

  test('our project command missing is reported', () => {
    const p = findCommandProblems('bw-dispatch', where, fsOf({}));
    assert.strictEqual(p.length, 1);
    assert.match(p[0], /missing/);
  });

  test('a user-level command of the same name is reported (it beats the project command)', () => {
    const user = path.join(HOME, '.claude', 'commands', 'bw-dispatch.md');
    const p = findCommandProblems('bw-dispatch', where, fsOf({ [own('bw-dispatch')]: '', [user]: '' }));
    assert.strictEqual(p.length, 1);
    assert.ok(p[0].includes(user), p[0]);
  });

  test('a user-level or project-level skill of the same name is reported (a skill beats a command)', () => {
    const userSkill = path.join(HOME, '.claude', 'skills', 'bw-dispatch', 'SKILL.md');
    const projSkill = path.join(WS, '.claude', 'skills', 'bw-dispatch', 'SKILL.md');
    const p = findCommandProblems('bw-dispatch', where, fsOf({ [own('bw-dispatch')]: '', [userSkill]: '', [projSkill]: '' }));
    assert.strictEqual(p.length, 2);
  });

  test('an installed plugin defining the name as command or skill is reported', () => {
    const plug = path.join(HOME, 'plug');
    const reg = path.join(HOME, '.claude', 'plugins', 'installed_plugins.json');
    const files = {
      [own('bw-dispatch')]: '',
      [reg]: JSON.stringify({ version: 2, plugins: { 'x@m': [{ scope: 'user', installPath: plug }] } }),
      [path.join(plug, 'commands', 'bw-dispatch.md')]: '',
      [path.join(plug, 'skills', 'bw-dispatch', 'SKILL.md')]: '',
    };
    assert.strictEqual(findCommandProblems('bw-dispatch', where, fsOf(files)).length, 2);
  });

  test('an unreadable plugin registry is itself reported, not ignored', () => {
    const reg = path.join(HOME, '.claude', 'plugins', 'installed_plugins.json');
    const p = findCommandProblems('bw-dispatch', where, fsOf({ [own('bw-dispatch')]: '', [reg]: '{not json' }));
    assert.strictEqual(p.length, 1);
    assert.match(p[0], /installed_plugins\.json/);
  });

  test('other names do not collide', () => {
    const user = path.join(HOME, '.claude', 'commands', 'dispatch.md');
    assert.deepStrictEqual(findCommandProblems('bw-dispatch', where, fsOf({ [own('bw-dispatch')]: '', [user]: '' })), []);
  });
});
