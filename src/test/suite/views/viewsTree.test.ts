import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { DispatchStripProvider } from '../../../views/dispatchStrip';
import { VIEW_ENTRIES } from '../../../views/viewsTree';
import type { DispatchStore } from '../../../dispatch/store';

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
const openCommands = contributed.filter((c) => c.startsWith('beadweaver.open') && c !== 'beadweaver.openBead' /* openRunLog stays in: every view's overflow menu and the icon row reach it without a row (bw-tcqa) */ && c !== 'beadweaver.openCiRun' && c !== 'beadweaver.openCiJobLog' /* Checks row verbs for a GitHub CI run (bw-uwjy) */);

const root = path.resolve(__dirname, '../../../../');
const stripTsx = fs.readFileSync(path.join(root, 'webview', 'dispatch', 'strip.tsx'), 'utf8');
const stripCss = fs.readFileSync(path.join(root, 'webview', 'dispatch', 'strip.css'), 'utf8');

/** The open-panel row is rendered from VIEW_ENTRIES by strip.tsx, so the page source must do exactly that. */
const rowSource = /function ViewButtons\(\)[\s\S]*?\n}\n/.exec(stripTsx)?.[0] ?? '';

suite('Views row (Dispatch sidebar view) entry points', () => {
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

  test('the row is rendered from VIEW_ENTRIES: an icon button each, full name as hover text and accessible name', () => {
    assert.ok(rowSource.includes('VIEW_ENTRIES.map'), 'one button per VIEW_ENTRIES item, so every contributed open command has one');
    assert.match(rowSource, /<button type="button"[^>]*title=\{e\.label\}[^>]*aria-label=\{e\.label\}/s);
    assert.match(rowSource, /codicon-\$\{e\.icon\}/);
    assert.match(rowSource, /role="toolbar"/);
    assert.match(rowSource, /postMessage\(\{ type: 'open', command: e\.command \}\)/);
  });

  test('the row is the first thing on every state of the Dispatch page', () => {
    const pages = stripTsx.split('<div class="strip-page">').slice(1);
    assert.strictEqual(pages.length, 4); // loading, message, the empty-store welcome (bw-thax.2), the strip
    for (const p of pages) {
      assert.ok(p.trimStart().startsWith('<ViewButtons />'), p.slice(0, 60));
    }
  });

  test('the row is native buttons with no visible text, theme-coloured, with a visible keyboard focus ring', () => {
    assert.ok(!/<button[^>]*>\s*[A-Za-z]/.test(rowSource.replace(/=>/g, '')), 'no visible text');
    const css = /\.view-button\s*\{[^}]*\}/.exec(stripCss)?.[0] ?? '';
    assert.match(css, /var\(--vscode-button-secondaryBackground\)/);
    assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(css), 'colours come from --vscode-* variables');
    assert.match(stripCss, /button:focus-visible\s*\{[^}]*var\(--vscode-focusBorder\)/);
  });

  test('the Dispatch view runs a VIEW_ENTRIES command and nothing else', async () => {
    const run: string[] = [];
    const orig = vscode.commands.executeCommand;
    (vscode.commands as { executeCommand: unknown }).executeCommand = async (c: string) => void run.push(c);
    try {
      const p = new DispatchStripProvider({ store: { onDidChange: () => ({ dispose: () => undefined }) } as unknown as DispatchStore, extensionUri: vscode.Uri.file('/') } as never);
      await p.handleMessage({ type: 'open', command: 'beadweaver.openDispatch' });
      await p.handleMessage({ type: 'open', command: 'workbench.action.quit' });
      await p.handleMessage({ type: 'other', command: 'beadweaver.openPlanner' });
      p.dispose();
    } finally {
      (vscode.commands as { executeCommand: unknown }).executeCommand = orig;
    }
    assert.deepStrictEqual(run, ['beadweaver.openDispatch']);
  });

  test('there is no separate Views section: beadweaver.views is not contributed', () => {
    assert.ok(!manifest.contributes.views.beadweaver.some((v) => v.id === 'beadweaver.views'));
    assert.ok(manifest.contributes.views.beadweaver.some((v) => v.id === 'beadweaver.dispatchStrip'));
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
