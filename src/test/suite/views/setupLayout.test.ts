import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SetupPage, setupModel, type SetupDeps } from '../../../views/setupPage';
import { renderSetup, renderSetupDetails } from '../../../views/setupHtml';
import type { FolderFacts } from '../../../views/setupNeeds';

/** bw-bafa: the setup page reads in one pass: side-by-side cards, short help, one status line, Save always in view. */

const FULL: FolderFacts = { hasGit: true, userName: 'Ada', userEmail: 'ada@example.com' };

function folder(): { home: string; repo: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-layout-'));
  const repo = path.join(base, 'team-repo');
  fs.mkdirSync(repo, { recursive: true });
  return { home: path.join(base, 'home'), repo };
}

const page = (facts: FolderFacts = FULL, branches: string[] = ['main', 'feature/x']): string => {
  const f = folder();
  return renderSetup(setupModel({ home: f.home, repoRoot: f.repo, tracked: () => false, folder: () => facts, defaultBranch: () => 'main', branches: () => branches }), 'n');
};

/** The `<section>` elements of the page, so a count can be made per section. */
const sections = (html: string): string[] => [...html.matchAll(/<section\b[\s\S]*?<\/section>/g)].map((m) => m[0]);

suite('setup page layout (bw-bafa)', () => {
  test('AC1: the cards sit in a grid that stacks when narrow, and each list is its own closed details element', () => {
    const html = page();
    assert.match(html, /\.cards\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:[^}]*auto-fit[^}]*minmax\(/, 'a grid rule that wraps to one column when narrow');
    const cards = /<div class="cards">([\s\S]*?)<\/div>\s*<\/section>/.exec(html);
    assert.ok(cards, 'the cards are inside the grid');
    const lists = (cards![1].match(/<ul>/g) ?? []).length;
    assert.strictEqual(lists, 4, 'two lists on each of the two cards');
    assert.strictEqual((cards![1].match(/<details>/g) ?? []).length, lists, 'one closed details element per list');
    assert.doesNotMatch(cards![1], /<details[^>]*\bopen\b/);
  });

  test('AC2: the target branch is one input with a datalist of the branches, and no list box', () => {
    const html = page();
    assert.strictEqual((html.match(/id="target"/g) ?? []).length, 1);
    assert.match(html, /<input type="text" id="target" list="target-list"/);
    assert.match(html, /<datalist id="target-list">[\s\S]*<option value="feature\/x">[\s\S]*<\/datalist>/);
    assert.doesNotMatch(html, /<select id="target-list"/);
    assert.doesNotMatch(html, /Local branches/);
    // Only the landing choice is a select now.
    assert.deepStrictEqual([...html.matchAll(/<select id="([^"]+)"/g)].map((m) => m[1]), ['landing']);
  });

  test('AC2: the details message fills the datalist with options', () => {
    const f = folder();
    const m = setupModel({ home: f.home, repoRoot: f.repo, tracked: () => false, folder: () => FULL, defaultBranch: () => 'main', branches: () => ['main', 'feature/x'] });
    const d = renderSetupDetails(m) as { branchesHtml: string };
    assert.match(d.branchesHtml, /<option value="feature\/x">/);
    assert.doesNotMatch(d.branchesHtml, /<select|<datalist/);
    assert.match(page(), /getElementById\('target-list'\)\.innerHTML = d\.branchesHtml/);
  });

  test('AC3: What this folder needs shows only when git or an identity is missing', () => {
    assert.doesNotMatch(page(FULL), /id="init-branch"|id="git-name"|id="git-email"/, 'a folder with git and an identity is asked for nothing');
    assert.match(page(FULL), /<section id="needs" hidden>/, 'the section is hidden, and exists so late details can reveal it');
    const noGit = page({ hasGit: false });
    assert.match(noGit, /<section id="needs">/);
    assert.match(noGit, /What this folder needs/);
    assert.match(noGit, /id="init-branch"/);
    const noEmail = page({ hasGit: true, userName: 'Ada' });
    assert.match(noEmail, /<section id="needs">/);
    assert.match(noEmail, /id="git-email"/);
    assert.doesNotMatch(noEmail, /id="git-name"/);
    // Late details reveal it only when something is missing.
    assert.match(page(), /getElementById\('needs'\)\.hidden = d\.needsHtml\.trim\(\) === ''/);
  });

  test('AC3: the bead id prefix has its own row, outside What this folder needs', () => {
    for (const facts of [FULL, { hasGit: false } as FolderFacts]) {
      const html = page(facts);
      const own = sections(html).find((s) => s.includes('id="id-prefix"'));
      assert.ok(own, 'the prefix is in a section');
      assert.doesNotMatch(own!, /id="needs"/);
      assert.match(own!, /<h2>Bead id prefix<\/h2>/);
    }
  });

  test('AC4: each section shows at most one line of help, the rest is under a closed More', () => {
    const html = page({ hasGit: false });
    for (const s of sections(html)) {
      const visible = s.replace(/<details[\s\S]*?<\/details>/g, '');
      assert.ok((visible.match(/class="help"/g) ?? []).length <= 1, `at most one help line outside More in: ${s.slice(0, 80)}`);
      assert.doesNotMatch(s, /<details[^>]*\bopen\b/, 'More starts closed');
    }
    const moreSections = sections(html).filter((s) => s.includes('<summary>More</summary>'));
    assert.ok(moreSections.length >= 4, 'the long paragraphs moved under More');
    // The text that was a paragraph still exists, under More.
    assert.match(html, /<summary>More<\/summary>[\s\S]*turn ideas into working code/);
    assert.match(html, /<summary>More<\/summary>[\s\S]*never been tested/);
    assert.match(html, /<summary>More<\/summary>[\s\S]*Squashes the bead onto the local target branch|<summary>More<\/summary>[\s\S]*Local squashes the bead/);
  });

  test('AC5: backup is one line with a Back up the bead store... button that asks the host to back up', () => {
    const html = page();
    const backup = sections(html).find((s) => s.includes('id="backup"'))!;
    assert.ok(backup);
    assert.match(backup, /<button type="button" class="btn" id="backup">Back up the bead store\.\.\.<\/button>/);
    assert.strictEqual((backup.replace(/<details[\s\S]*?<\/details>/g, '').match(/<p\b/g) ?? []).length, 1, 'one line outside More');
    assert.match(html, /type: 'backupStore'/);
  });

  test('AC6: Save and Cancel are in a sticky footer with the plan above them and one status line', () => {
    const html = page();
    assert.match(html, /\.footer\s*\{[^}]*position:\s*sticky[^}]*bottom:\s*0/);
    const footer = /<footer class="footer">([\s\S]*?)<\/footer>/.exec(html);
    assert.ok(footer, 'a footer');
    const inner = footer![1];
    assert.ok(inner.indexOf('id="plan"') >= 0 && inner.indexOf('id="plan"') < inner.indexOf('id="save"'), 'the approval plan is just above Save');
    assert.match(inner, /id="save"/);
    assert.match(inner, /id="cancel"/);
    assert.strictEqual((html.match(/id="status"/g) ?? []).length, 1);
    assert.ok(inner.includes('id="status"'), 'the status line is in the footer');
    assert.match(html, /type: 'cancel'/);
  });

  test('AC7: space is reserved for what git fills in, so nothing jumps', () => {
    const html = page();
    assert.match(html, /#why\s*\{[^}]*min-height/);
    assert.match(html, /#status\s*\{[^}]*min-height/);
    // The git-dependent section is the last one above the footer, so nothing visible moves when it appears.
    const ids = [...html.matchAll(/<section id="([a-z-]+)"/g)].map((m) => m[1]);
    assert.strictEqual(ids[ids.length - 1], 'needs');
  });

  test('the inline script is valid JavaScript', () => {
    const script = /<script nonce="n">([\s\S]*)<\/script>/.exec(page())![1];
    assert.doesNotThrow(() => new Function('acquireVsCodeApi', 'document', 'window', script + '\nreturn 0;'));
  });
});

suite('setup page host messages (bw-bafa)', () => {
  teardown(() => SetupPage.current?.panel.dispose());

  const open = (over: Partial<SetupDeps>): SetupPage => {
    const f = folder();
    return SetupPage.show({ home: f.home, repoRoot: f.repo, metricsRunner: async () => { throw new Error('none'); }, ...over });
  };

  test('AC5: the backup button runs beadweaver.backupStore', async () => {
    const ran: string[] = [];
    const p = open({ runCommand: (id) => void ran.push(id) });
    await p.handleMessage({ type: 'backupStore' });
    assert.deepStrictEqual(ran, ['beadweaver.backupStore']);
    assert.strictEqual(SetupPage.current, p, 'the page stays open');
  });

  test('AC6: Cancel closes the page and records nothing', async () => {
    const f = folder();
    const p = SetupPage.show({ home: f.home, repoRoot: f.repo, metricsRunner: async () => { throw new Error('none'); } });
    await p.handleMessage({ type: 'cancel' });
    assert.strictEqual(SetupPage.current, undefined);
    assert.strictEqual(fs.existsSync(f.home), false);
  });
});
