import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { VIEWS_VIEW_ID, VIEW_ENTRIES, ViewsTreeProvider } from '../../../views/viewsTree';

interface Manifest {
  contributes: {
    commands: { command: string }[];
    views: Record<string, { id: string }[]>;
    menus: { 'view/title': { command: string; when: string; group: string }[] };
  };
}

// out/test/suite/views -> repo root
const manifest: Manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../package.json'), 'utf8'));
const contributed = manifest.contributes.commands.map((c) => c.command);
/** Every panel command; `openBead` takes an id, so it has no entry point of its own. */
const openCommands = contributed.filter((c) => c.startsWith('beadweaver.open') && c !== 'beadweaver.openBead');

suite('Views tree entry points', () => {
  test('there is at least one open command to check', () => {
    assert.ok(openCommands.length >= 5, openCommands.join(', '));
  });

  test('every contributed open command has a Views tree item', () => {
    const inTree = VIEW_ENTRIES.map((e) => e.command);
    const missing = openCommands.filter((c) => !inTree.includes(c));
    assert.deepStrictEqual(missing, [], `missing from the Views tree: ${missing.join(', ')}`);
  });

  test('every Views tree item opens a contributed command', () => {
    const stale = VIEW_ENTRIES.map((e) => e.command).filter((c) => !openCommands.includes(c));
    assert.deepStrictEqual(stale, [], `Views tree items with no contributed command: ${stale.join(', ')}`);
  });

  test('the Views tree is the first view of the Beadweaver container', () => {
    assert.strictEqual(manifest.contributes.views.beadweaver[0].id, VIEWS_VIEW_ID);
  });

  test('every Beadweaver view lists every open command in its overflow menu', () => {
    const viewIds = manifest.contributes.views.beadweaver.map((v) => v.id);
    const menu = manifest.contributes.menus['view/title'];
    const problems: string[] = [];
    assert.ok(viewIds.length >= 5);
    // One entry with a regex `when` covers all views, today and for views added later.
    const wildcard = (command: string) =>
      menu.some((m) => m.command === command && /^view =~ \/\^beadweaver\\.\/$/.test(m.when) && !m.group.startsWith('navigation'));
    for (const c of openCommands) {
      if (!wildcard(c)) {
        problems.push(`${c}: no overflow entry with when "view =~ /^beadweaver\./"`);
      }
    }
    assert.deepStrictEqual(problems, []);
  });

  test('items carry a codicon and run their command', async () => {
    const provider = new ViewsTreeProvider();
    const items = await Promise.resolve(provider.getChildren());
    assert.strictEqual(items?.length, VIEW_ENTRIES.length);
    for (const e of VIEW_ENTRIES) {
      const item = provider.getTreeItem(e);
      assert.strictEqual(item.command?.command, e.command);
      assert.ok(item.iconPath, e.command);
      assert.strictEqual(item.label, e.label);
    }
  });
});
