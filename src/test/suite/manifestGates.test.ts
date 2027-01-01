import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

interface MenuEntry {
  command: string;
  when: string;
  group: string;
}

// out/test/suite -> repo root
const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../package.json'), 'utf8')) as {
  contributes: { commands: { command: string; icon?: string }[]; menus: { 'view/title': MenuEntry[] } };
};
const titleMenu = manifest.contributes.menus['view/title'];
const EVERY_VIEW = 'view =~ /^beadweaver\\./';

suite('the Gates page is reachable from the sidebar (bw-spud.7)', () => {
  test('manifest: gates entry', () => {
    const icon = manifest.contributes.commands.find((c) => c.command === 'beadweaver.showGates')?.icon;
    assert.match(icon ?? '', /^\$\(settings(-gear)?\)$/, 'a settings codicon, so the title bar draws an icon');
    const entry = titleMenu.find((e) => e.command === 'beadweaver.showGates' && e.when === 'view == beadweaver.dispatchStrip');
    assert.ok(entry, 'no Dispatch title bar entry for beadweaver.showGates');
    assert.match(entry.group, /^navigation(@|$)/);
  });

  test('manifest: gates menu', () => {
    const inViews = (command: string) => titleMenu.find((e) => e.command === command && e.when === EVERY_VIEW && /^views@/.test(e.group));
    for (const command of ['openDispatch', 'openIssuesList', 'openPlanning', 'openPlanner', 'showGates']) {
      assert.ok(inViews(`beadweaver.${command}`), `beadweaver.${command} is not in every view's … menu`);
    }
  });
});
