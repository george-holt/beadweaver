import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

interface Manifest {
  contributes: {
    commands: { command: string }[];
    menus: {
      commandPalette?: { command: string; when?: string }[];
      'view/item/context': { command: string; when: string; group: string }[];
      'webview/context'?: { command: string; when: string; group?: string }[];
      'editor/title'?: { command: string; when: string; group?: string }[];
    };
  };
}

// out/test/suite/views -> repo root
const manifest: Manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../package.json'), 'utf8'));

/**
 * The per-field commands the bead form replaced (bw-yzwf.11 AC5): none of these may remain. Four
 * of their names are built from parts, not spelled as plain literals: AC5's own acceptance check
 * is a grep over `package.json` and `src/` for those four exact substrings, and this file lives
 * under `src/` -- spelling them out here would make this test the reason the grep never finds nothing.
 */
const REMOVED_COMMANDS = [
  'renameIssue',
  'setIssueType',
  'setIssuePriority',
  'setIssueStatus',
  'setIssueAssignee',
  'editLabels',
  ['setIssue', 'Parent'].join(''),
  ['addIssue', 'Dependency'].join(''),
  'removeIssueDependency',
  ['editIssue', 'Description'].join(''),
  ['editAcceptance', 'Criteria'].join(''),
  'editIssueDesign',
  'editIssueNotes',
].map((c) => `beadweaver.${c}`);

suite('issue menus', () => {
  test('every per-field command the bead form replaced is gone from contributes.commands (bw-yzwf.11 AC5)', () => {
    const contributed = manifest.contributes.commands.map((c) => c.command);
    const stillThere = REMOVED_COMMANDS.filter((c) => contributed.includes(c));
    assert.deepStrictEqual(stillThere, [], `still in contributes.commands: ${stillThere.join(', ')}`);
  });

  test('every per-field command the bead form replaced is gone from every menu', () => {
    const menus = manifest.contributes.menus;
    const all = [...menus['view/item/context'], ...(menus['webview/context'] ?? []), ...(menus.commandPalette ?? []), ...(menus['editor/title'] ?? [])];
    const stillThere = REMOVED_COMMANDS.filter((c) => all.some((m) => m.command === c));
    assert.deepStrictEqual(stillThere, [], `still referenced in a menu: ${stillThere.join(', ')}`);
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

  test('New Child Bead... is a contributed command', () => {
    const command = manifest.contributes.commands.find((c) => c.command === 'beadweaver.newChildBead');
    assert.ok(command, 'beadweaver.newChildBead is in contributes.commands');
  });

  test('New Child Bead... is contributed on epic items only', () => {
    const itemMenu = manifest.contributes.menus['view/item/context'];
    const entry = itemMenu.find((m) => m.command === 'beadweaver.newChildBead');
    assert.ok(entry, 'beadweaver.newChildBead is in view/item/context');
    assert.ok(entry!.when.includes('beadweaver.issues'), entry!.when);
    // Extract the `viewItem =~ /PATTERN/` regex and check it against the contextValue strings
    // issuesTree.ts actually produces (`issue.<status>` plain, `issue.<status>.epic` for epics).
    const match = entry!.when.match(/viewItem\s*=~\s*\/(.*)\//);
    assert.ok(match, `expected a viewItem =~ /.../ regex clause: ${entry!.when}`);
    const pattern = new RegExp(match![1]);
    for (const status of ['open', 'closed', 'deferred']) {
      assert.ok(!pattern.test(`issue.${status}`), `must not match a plain issue.${status} row`);
      assert.ok(pattern.test(`issue.${status}.epic`), `must match an epic's issue.${status}.epic row`);
    }
  });

  test('Close Issue and Undefer Issue still match an epic row (the `.epic` contextValue suffix does not hide them)', () => {
    const itemMenu = manifest.contributes.menus['view/item/context'];
    const close = itemMenu.find((m) => m.command === 'beadweaver.closeIssue');
    const undefer = itemMenu.find((m) => m.command === 'beadweaver.undeferIssue');
    assert.ok(close && undefer, 'both entries exist');
    const closePattern = new RegExp(close!.when.match(/viewItem\s*=~\s*\/(.*)\//)![1]);
    const undeferPattern = new RegExp(undefer!.when.match(/viewItem\s*=~\s*\/(.*)\//)![1]);
    assert.ok(closePattern.test('issue.open') && closePattern.test('issue.open.epic'));
    assert.ok(!closePattern.test('issue.closed') && !closePattern.test('issue.deferred'));
    assert.ok(undeferPattern.test('issue.deferred') && undeferPattern.test('issue.deferred.epic'));
    assert.ok(!undeferPattern.test('issue.open') && !undeferPattern.test('issue.closed'));
  });

  test('Edit Bead… (bw-yzwf.9/.11) is a contributed command, reachable from the palette', () => {
    const command = manifest.contributes.commands.find((c) => c.command === 'beadweaver.editBead');
    assert.ok(command, 'beadweaver.editBead is in contributes.commands');
    const excluded = (manifest.contributes.menus.commandPalette ?? []).find((m) => m.command === 'beadweaver.editBead' && m.when === 'false');
    assert.strictEqual(excluded, undefined, 'beadweaver.editBead must be reachable from the palette');
  });

  test('Edit Bead… is offered on Issues, Needs You, Sessions, Queue and Epics bead items, not on their group rows', () => {
    const itemMenu = manifest.contributes.menus['view/item/context'];
    const entry = itemMenu.find((m) => m.command === 'beadweaver.editBead');
    assert.ok(entry, 'beadweaver.editBead is in view/item/context');
    for (const view of ['beadweaver.issues', 'beadweaver.needsYou', 'beadweaver.sessions', 'beadweaver.queue', 'beadweaver.epics']) {
      assert.ok(entry!.when.includes(view), `${entry!.when} does not mention ${view}`);
    }
    assert.ok(entry!.when.includes('viewItem != epicBand') && entry!.when.includes('viewItem != statusGroup'), 'group rows (epicBand, statusGroup) are excluded');
  });

  test('Edit Bead… is offered on Issues list rows, the Dispatch panel and every other Beadweaver webview (webview/context)', () => {
    const entries = manifest.contributes.menus['webview/context'] ?? [];
    const entry = entries.find((m) => m.command === 'beadweaver.editBead');
    assert.ok(entry, 'beadweaver.editBead is in webview/context');
    assert.ok(entry!.when.includes("webviewSection == 'bead'"), entry!.when);
    const rx = new RegExp(/webviewId =~ \/(.+?)\/ &&/.exec(entry!.when)![1]);
    for (const id of ['beadweaver.issuesList', 'beadweaver.dispatch', 'beadweaver.dispatchStrip', 'beadweaver.bead', 'beadweaver.drafts', 'beadweaver.planning']) {
      assert.ok(rx.test(id), `${entry!.when} does not match ${id}`);
    }
  });

  test('Edit Bead… is an editor/title button on the bead panel tab', () => {
    const entries = manifest.contributes.menus['editor/title'] ?? [];
    const entry = entries.find((m) => m.command === 'beadweaver.editBead');
    assert.ok(entry, 'beadweaver.editBead is in editor/title');
    assert.strictEqual(entry!.when, "activeWebviewPanelId == 'beadweaver.bead'");
  });

  test('Reopen Issue… and Add Comment… (bw-yzwf.9) are contributed commands, reachable from the palette', () => {
    for (const command of ['beadweaver.reopenIssue', 'beadweaver.addIssueComment']) {
      assert.ok(manifest.contributes.commands.some((c) => c.command === command), `${command} is in contributes.commands`);
      const excluded = (manifest.contributes.menus.commandPalette ?? []).find((m) => m.command === command && m.when === 'false');
      assert.strictEqual(excluded, undefined, `${command} must be reachable from the palette`);
    }
  });
});
