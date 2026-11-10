import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { VIEWS_VIEW_ID, VIEW_ENTRIES, ViewsStripProvider, viewsStripHtml } from '../../../views/viewsTree';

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

const stripHtml = () => viewsStripHtml(VIEW_ENTRIES, 'codicon.css', 'csp', 'abc123');

function stripButtons(): { command: string; title: string; ariaLabel: string; icon: string }[] {
  const re = /<button type="button" data-command="([^"]+)" title="([^"]+)" aria-label="([^"]+)"><span class="codicon codicon-([^ "]+)"/g;
  return [...stripHtml().matchAll(re)].map((m) => ({ command: m[1], title: m[2], ariaLabel: m[3], icon: m[4] }));
}

suite('Views strip entry points', () => {
  test('there is at least one open command to check', () => {
    assert.ok(openCommands.length >= 4, openCommands.join(', '));
  });

  test('every contributed open command is in VIEW_ENTRIES', () => {
    const inEntries = VIEW_ENTRIES.map((e) => e.command);
    const missing = openCommands.filter((c) => !inEntries.includes(c));
    assert.deepStrictEqual(missing, [], `missing from VIEW_ENTRIES: ${missing.join(', ')}`);
  });

  test('every VIEW_ENTRIES item opens a contributed command', () => {
    const stale = VIEW_ENTRIES.map((e) => e.command).filter((c) => !openCommands.includes(c));
    assert.deepStrictEqual(stale, [], `VIEW_ENTRIES items with no contributed command: ${stale.join(', ')}`);
  });

  test('every contributed open command has an icon button in the strip', () => {
    const buttons = stripButtons();
    const missing = openCommands.filter((c) => !buttons.some((b) => b.command === c));
    assert.deepStrictEqual(missing, [], `no sidebar button for: ${missing.join(', ')}`);
  });

  test('the strip is exactly VIEW_ENTRIES, in order: an icon, the full name as hover text and accessible name', () => {
    assert.deepStrictEqual(
      stripButtons(),
      VIEW_ENTRIES.map((e) => ({ command: e.command, title: e.label, ariaLabel: e.label, icon: e.icon })),
    );
  });

  test('the strip is native buttons with no visible text, so it is keyboard-operable and theme-coloured', () => {
    const html = stripHtml();
    assert.strictEqual((html.match(/<button /g) ?? []).length, VIEW_ENTRIES.length);
    assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(html.replace(/nonce-[0-9a-f]+/g, '')), 'colours come from --vscode-* variables');
    assert.ok(/var\(--vscode-focusBorder\)/.test(html), 'a visible keyboard focus ring');
  });

  test('the strip runs a VIEW_ENTRIES command and nothing else', async () => {
    const run: string[] = [];
    const orig = vscode.commands.executeCommand;
    (vscode.commands as { executeCommand: unknown }).executeCommand = async (c: string) => void run.push(c);
    try {
      const p = new ViewsStripProvider(vscode.Uri.file('/'));
      await p.handleMessage({ type: 'open', command: 'beadweaver.openDispatch' });
      await p.handleMessage({ type: 'open', command: 'workbench.action.quit' });
      await p.handleMessage({ type: 'other', command: 'beadweaver.openPlanner' });
    } finally {
      (vscode.commands as { executeCommand: unknown }).executeCommand = orig;
    }
    assert.deepStrictEqual(run, ['beadweaver.openDispatch']);
  });

  test('the Views strip is the first view of the Beadweaver container, and a webview', () => {
    assert.strictEqual(manifest.contributes.views.beadweaver[0].id, VIEWS_VIEW_ID);
    assert.strictEqual((manifest.contributes.views.beadweaver[0] as { type?: string }).type, 'webview');
  });

  test('every Beadweaver view lists every open command in its overflow menu', () => {
    const viewIds = manifest.contributes.views.beadweaver.map((v) => v.id);
    const menu = manifest.contributes.menus['view/title'];
    const problems: string[] = [];
    assert.ok(viewIds.length >= 4);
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
});
