import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

interface Manifest {
  contributes: {
    commands: { command: string }[];
    menus: {
      commandPalette?: { command: string; when?: string }[];
      'view/item/context': { command: string; when: string; group: string }[];
    };
  };
}

// out/test/suite/views -> repo root
const manifest: Manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../package.json'), 'utf8'));

const COMMANDS = ['beadweaver.setIssueParent', 'beadweaver.addIssueDependency', 'beadweaver.removeIssueDependency'];

suite('issue menus', () => {
  test('Set Parent, Add Dependency and Remove Dependency are contributed commands', () => {
    const contributed = manifest.contributes.commands.map((c) => c.command);
    const missing = COMMANDS.filter((c) => !contributed.includes(c));
    assert.deepStrictEqual(missing, [], `missing from contributes.commands: ${missing.join(', ')}`);
  });

  test('each is offered on Issues tree items', () => {
    const itemMenu = manifest.contributes.menus['view/item/context'];
    const missing = COMMANDS.filter((c) => !itemMenu.some((m) => m.command === c && m.when.includes('beadweaver.issues') && m.when.includes('issue\\.')));
    assert.deepStrictEqual(missing, [], `missing a view/item/context entry for Issues tree items: ${missing.join(', ')}`);
  });

  test('each is available from the command palette (not excluded with a "false" when-clause)', () => {
    const excluded = (manifest.contributes.menus.commandPalette ?? []).filter((m) => m.when === 'false').map((m) => m.command);
    const stillExcluded = COMMANDS.filter((c) => excluded.includes(c));
    assert.deepStrictEqual(stillExcluded, [], `excluded from the command palette: ${stillExcluded.join(', ')}`);
  });

  test('Delete Bead... is a contributed command', () => {
    const command = manifest.contributes.commands.find((c) => c.command === 'beadweaver.deleteIssue');
    assert.ok(command, 'beadweaver.deleteIssue is in contributes.commands');
  });

  test('Delete Bead... is offered on Issues tree items', () => {
    const itemMenu = manifest.contributes.menus['view/item/context'];
    const entry = itemMenu.find((m) => m.command === 'beadweaver.deleteIssue');
    assert.ok(entry, 'beadweaver.deleteIssue is in view/item/context');
    assert.strictEqual(entry!.when, 'view == beadweaver.issues && viewItem =~ /^issue\\./');
  });

  test('Delete Bead... is not excluded from the command palette', () => {
    const paletteExclusions = manifest.contributes.menus.commandPalette ?? [];
    assert.ok(
      !paletteExclusions.some((m) => m.command === 'beadweaver.deleteIssue' && m.when === 'false'),
      'no commandPalette entry hides beadweaver.deleteIssue, so it stays visible there',
    );
  });
});
