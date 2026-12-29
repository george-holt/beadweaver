import * as assert from 'assert';
import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as path from 'path';
import { ACTION_CATALOGUE, catalogueEntryFor } from '../../../views/actionCatalogue';
import { VIEW_ENTRIES } from '../../../views/viewsTree';

/**
 * Repo rules that only read files or compare against a plain constant (bw-fmsy). They ran in the window tier (a test
 * file that loads `vscode` is a window test), so they were caught late: between 8 and 12 Dec 2026 they went red on main
 * 11 times after a bead merged. Nothing here imports `vscode` (the walk in `scripts/unit-vscode-walk.js` puts this file
 * in the plain-node half of `npm test`), so each rule runs at every Verify.
 *
 * Each rule is a pure function of the text it reads, so a second test feeds it the escape that was seen on main and
 * checks it reports it ("reproduce"): a rule that cannot fail is not a rule.
 */

/** From `out/test/suite/rules/` to the repo root. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const SRC = path.join(ROOT, 'src');
const read = (...p: string[]): string => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const manifest = JSON.parse(read('package.json'));

// ---- views/viewsTree.test.ts: the Views row and the overflow menu ----

/** Every panel command; `openBead` takes an id, so it has no entry point of its own. */
const openCommandsOf = (contributed: string[]): string[] =>
  contributed.filter((c) => c.startsWith('beadweaver.open') && c !== 'beadweaver.openBead' /* openRunLog stays in: every view's overflow menu and the icon row reach it without a row (bw-tcqa) */ && c !== 'beadweaver.openCiRun' && c !== 'beadweaver.openCiJobLog' /* Checks row verbs for a GitHub CI run (bw-uwjy) */);

const missingFromEntries = (open: string[], entries: string[]): string[] => open.filter((c) => !entries.includes(c));

type ViewTitleEntry = { command: string; when: string; group: string };

/** One entry with a regex `when` covers all views, today and for views added later. */
const missingOverflow = (open: string[], menu: ViewTitleEntry[]): string[] =>
  open
    .filter((c) => !menu.some((m) => m.command === c && /^view =~ \/\^beadweaver\\.\/$/.test(m.when) && !m.group.startsWith('navigation')))
    .map((c) => `${c}: no overflow entry with when "view =~ /^beadweaver\./"`);

// ---- views/actionLog.test.ts: AC1 parity ----

/** Every `.ts` file under `dir`, skipping test folders. */
function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? (e.name === 'test' ? [] : sources(p)) : p.endsWith('.ts') ? [p] : [];
  });
}

/** The files whose text registers a command without going through `loggedCommand` (`verbLog.ts` is the one that may). */
const directRegistrations = (files: Array<{ file: string; text: string }>): string[] =>
  files.filter((f) => !f.file.endsWith(path.join('views', 'verbLog.ts')) && /vscode\.commands\.registerCommand\(/.test(f.text)).map((f) => f.file);

// ---- settings/settingsSchema.test.ts: every key read appears in the schema ----

/** The keys `parseProjectSettings` reads off `r`. */
const keysRead = (source: string): string[] => {
  const start = source.indexOf('export function parseProjectSettings');
  const end = source.indexOf('\n}\n', start);
  assert.ok(start > 0 && end > start, 'found parseProjectSettings');
  return [...new Set([...source.slice(start, end).matchAll(/\br\.(\w+)/g)].map((m) => m[1]))];
};

// ---- vocabulary.test.ts: "gate" is only the lifecycle gate (bw-uvke.15) ----

/**
 * The Gates page and panel are the lifecycle gates themselves: "gate" is the right word there. So are the editor's host flow
 * (gatesEditHost.ts) and the bead panel (beadPanelHtml.ts), whose "Gates for this bead…" section is the same lifecycle gate
 * edited per bead (bw-uvke.6); beadPanelHtml.ts has no other "gate" string. beadRunsModel.ts names the Merge gate's group of
 * runs in the bead panel's Runs list (bw-vezu): the lifecycle gate itself; its only "gate" strings are that group's id and title.
 */
const LIFECYCLE_FILES = new Set(['gatesHtml.ts', 'gatesPanel.ts', 'gatesEditHost.ts', 'beadPanelHtml.ts', 'beadRunsModel.ts']);

/** Literals that are identifiers, not words a person reads: model keys, ids, import paths. */
const INTERNAL = new Set(['gated', 'ready-gated', 'gate-label', 'beadweaver.gates', 'bead.merge-gate']);

const gateFilesToScan = (): string[] => {
  const views = fs.readdirSync(path.join(SRC, 'views')).filter((f) => f.endsWith('.ts') && !LIFECYCLE_FILES.has(f)).map((f) => path.join(SRC, 'views', f));
  const dispatch = ['model/dispatch.ts', 'autoRevert.ts', 'waitQueue.ts'].map((f) => path.join(SRC, 'dispatch', f));
  return [...views, ...dispatch];
};

/** Every string literal on a code line that says gate/gates/gated as a word, outside comments, imports and `${}` code. */
const gateLiterals = (text: string): Array<{ line: number; text: string }> => {
  const out: Array<{ line: number; text: string }> = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const t = raw.trim();
    if (t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('import ') || /\bfrom\s+['"]/.test(t)) { return; }
    for (const m of raw.replace(/\$\{[^}]*\}/g, '').matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`\n]*)`/g)) {
      const literal = m[1] ?? m[2] ?? m[3] ?? '';
      if (/\bgate[sd]?\b/i.test(literal) && !INTERNAL.has(literal)) { out.push({ line: i + 1, text: literal }); }
    }
  });
  return out;
};

// ---- package.json: no key named twice (bw-tmev) ----

/** esbuild's own JSON warnings, the ones packaging prints: `JSON.parse` accepts a repeated key without a word. */
const duplicateKeys = (json: string): string[] =>
  esbuild
    .transformSync(json, { loader: 'json', logLevel: 'silent' })
    .warnings.map((w) => w.text)
    .filter((t) => t.startsWith('Duplicate key'));

// ---- views/actionCatalogue.test.ts: package.json menus name only cataloged commands ----

type MenuEntry = { command: string; when: string };

/** The Checks view's rows are runs, not beads: its menu entries (Open Log, bw-ubrt) are not bead-row verbs and have no catalogue entry. */
const isBeadRowEntry = (e: MenuEntry): boolean => !e.when.includes('view == beadweaver.backgroundRuns');

/** Every command package.json's `webview/context` (bead rows only) and `view/item/context` menus offer, deduped. */
function beadRowMenuCommands(menus: { 'webview/context'?: MenuEntry[]; 'view/item/context'?: MenuEntry[] }): string[] {
  const webview = (menus['webview/context'] ?? []).filter((e) => e.when.includes("webviewSection == 'bead'")).map((e) => e.command);
  const tree = (menus['view/item/context'] ?? []).filter(isBeadRowEntry).map((e) => e.command);
  return [...new Set([...webview, ...tree])];
}

const uncataloged = (commands: string[], cataloged: (c: string) => unknown): string[] => commands.filter((c) => !cataloged(c));

suite('repo rules that only read files, in the unit run (bw-fmsy)', () => {
  suite('views/viewsTree: the Views row and the overflow menu', () => {
    const contributed: string[] = manifest.contributes.commands.map((c: { command: string }) => c.command);

    test('every contributed open command is in VIEW_ENTRIES', () => {
      const missing = missingFromEntries(openCommandsOf(contributed), VIEW_ENTRIES.map((e) => e.command));
      assert.deepStrictEqual(missing, [], `missing from VIEW_ENTRIES: ${missing.join(', ')}`);
    });

    test('reproduce: a contributed open command with no VIEW_ENTRIES item is reported (the escape: beadweaver.openRunLog)', () => {
      assert.deepStrictEqual(missingFromEntries(openCommandsOf([...contributed, 'beadweaver.openRunLog2']), VIEW_ENTRIES.map((e) => e.command)), ['beadweaver.openRunLog2']);
    });

    test('every Beadweaver view lists every open command in its overflow menu', () => {
      const viewIds = manifest.contributes.views.beadweaver.map((v: { id: string }) => v.id);
      assert.ok(viewIds.length >= 4);
      assert.deepStrictEqual(missingOverflow(openCommandsOf(contributed), manifest.contributes.menus['view/title']), []);
    });

    test('reproduce: an open command with no wildcard overflow entry is reported', () => {
      const menu: ViewTitleEntry[] = [{ command: 'beadweaver.openA', when: 'view =~ /^beadweaver\\./', group: '9_more' }, { command: 'beadweaver.openB', when: 'view == beadweaver.x', group: '9_more' }];
      assert.strictEqual(missingOverflow(['beadweaver.openA', 'beadweaver.openB'], menu).length, 1);
      assert.match(missingOverflow(['beadweaver.openB'], menu)[0], /^beadweaver\.openB:/);
      // a navigation-group entry is a toolbar icon, not the overflow menu
      assert.strictEqual(missingOverflow(['beadweaver.openA'], [{ ...menu[0], group: 'navigation@1' }]).length, 1);
    });
  });

  suite('views/actionLog: AC1 parity', () => {
    test('no vscode.commands.registerCommand outside verbLog.ts', () => {
      const files = sources(SRC).map((file) => ({ file, text: fs.readFileSync(file, 'utf8') }));
      assert.ok(files.length > 100, 'read the source tree');
      assert.deepStrictEqual(directRegistrations(files).map((f) => path.relative(ROOT, f)), []);
    });

    test('reproduce: a file registering a command directly is reported (the escape: src/extension.ts)', () => {
      const found = directRegistrations([
        { file: path.join('src', 'extension.ts'), text: 'context.subscriptions.push(vscode.commands.registerCommand("x", f));' },
        { file: path.join('src', 'views', 'verbLog.ts'), text: 'vscode.commands.registerCommand(id, f)' },
        { file: path.join('src', 'a.ts'), text: 'loggedCommand("x", f)' },
      ]);
      assert.deepStrictEqual(found, [path.join('src', 'extension.ts')]);
    });
  });

  suite('settings/settingsSchema: every key read appears in the project schema', () => {
    test('every key parseProjectSettings reads appears in the project schema, which package.json registers', () => {
      const read_ = keysRead(read('src', 'settings', 'projectSettings.ts'));
      assert.ok(read_.length >= 10, `found the keys it reads (${read_.join(', ')})`);
      const schema = JSON.parse(read('schemas', 'project-settings.schema.json'));
      const missing = read_.filter((k) => !(k in schema.properties));
      assert.deepStrictEqual(missing, [], `settings read but missing from schemas/project-settings.schema.json: ${missing.join(', ')}`);

      const urls = (manifest.contributes.jsonValidation as { fileMatch: string; url: string }[]).map((j) => j.url);
      assert.ok(urls.includes('./schemas/project-settings.schema.json'));
      assert.ok(urls.includes('./schemas/machine-settings.schema.json'));
      for (const url of urls) {
        assert.ok(fs.existsSync(path.join(ROOT, url)), `${url} exists`);
      }
    });

    test('reproduce: a key read but absent from the schema is reported (the escape: testResultsPaths)', () => {
      const source = '// settings\nexport function parseProjectSettings(r) {\n  return { a: r.alpha, b: r.testResultsPaths };\n}\n';
      assert.deepStrictEqual(keysRead(source), ['alpha', 'testResultsPaths']);
      const schema: Record<string, unknown> = { alpha: {} };
      assert.deepStrictEqual(keysRead(source).filter((k) => !(k in schema)), ['testResultsPaths']);
    });
  });

  suite('vocabulary: "gate" is only the lifecycle gate (bw-uvke.15)', () => {
    test('no user-facing string outside the Gates page says "gate"', () => {
      const found = gateFilesToScan().flatMap((f) => gateLiterals(fs.readFileSync(f, 'utf8')).map((g) => `${path.relative(ROOT, f)}:${g.line}: ${g.text}`));
      assert.deepStrictEqual(found, []);
    });

    test('reproduce: a user-facing "gate" literal is reported; comments, imports, internal ids and other words are not', () => {
      const text = [
        "const a = 'Merge gate failed';",
        "// const b = 'a gate in a comment';",
        "import x from './gate';",
        "const c = 'gated';",
        "const d = 'aggregate';",
        'const e = `Checks ${gate} done`;',
      ].join('\n');
      assert.deepStrictEqual(gateLiterals(text), [{ line: 1, text: 'Merge gate failed' }]);
    });
  });

  suite('package.json names no key twice (bw-tmev)', () => {
    test('package.json has no duplicate key', () => {
      assert.deepStrictEqual(duplicateKeys(read('package.json')), [], 'JSON.parse keeps only the last copy, so an edit to the other is silently lost');
    });

    test('reproduce: a duplicate top-level key is reported even when both values match (the escape: preview)', () => {
      const found = duplicateKeys('{\n  "preview": true,\n  "main": "a",\n  "preview": true\n}\n');
      assert.strictEqual(found.length, 1);
      assert.match(found[0], /Duplicate key "preview"/);
    });
  });

  suite('views/actionCatalogue: package.json menus name only cataloged commands', () => {
    test('webview/context and view/item/context menus name only cataloged commands', () => {
      const commands = beadRowMenuCommands(manifest.contributes.menus);
      assert.ok(commands.length > 10, 'read the bead-row menus');
      const missing = uncataloged(commands, catalogueEntryFor);
      assert.deepStrictEqual(missing, [], `offered by a menu but no actionCatalogue entry: ${missing.join(', ')}`);
      assert.ok(ACTION_CATALOGUE.length > 10);
    });

    test('reproduce: a menu command with no catalogue entry is reported (the escape: a command added to a menu before its entry)', () => {
      const menus = { 'view/item/context': [{ command: 'beadweaver.notCataloged', when: 'view == beadweaver.epics' }, { command: 'beadweaver.alsoNot', when: 'view == beadweaver.backgroundRuns' }] };
      assert.deepStrictEqual(beadRowMenuCommands(menus), ['beadweaver.notCataloged']);
      assert.deepStrictEqual(uncataloged(beadRowMenuCommands(menus), catalogueEntryFor), ['beadweaver.notCataloged']);
    });
  });
});
