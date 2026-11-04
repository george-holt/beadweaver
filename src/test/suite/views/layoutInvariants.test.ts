import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

// bw-veex: the standing layout rules are listed in docs/design/layout-invariants.md; each row names the test that holds it.
// A layout change (or a rebase) that deletes or renames one of those tests fails here instead of passing silently.

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const PAGE = path.join(ROOT, 'docs', 'design', 'layout-invariants.md');

export interface InvariantRow {
  id: string;
  file: string;
  title: string;
}

/** The table rows of the page: `| L1 | rule | bead | `file` | `exact test title` |`. */
export function invariantRows(markdown: string): InvariantRow[] {
  const rows: InvariantRow[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^\|\s*(L\d+)\s*\|.*\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|\s*$/.exec(line);
    if (m) {
      rows.push({ id: m[1], file: m[2], title: m[3] });
    }
  }
  return rows;
}

/** Whether `source` declares a test or suite with exactly this title. */
export function declaresTest(source: string, title: string): boolean {
  const quoted = ["'" + title.replace(/'/g, "\\'") + "'", '"' + title + '"', '`' + title + '`'];
  return source.split(/\r?\n/).some((l) => /^\s*(?:test|suite)\s*\(/.test(l) && quoted.some((q) => l.includes(q)));
}

suite('standing layout invariants are held by tests (bw-veex)', () => {
  const rows = invariantRows(fs.readFileSync(PAGE, 'utf8'));

  test('the page lists the invariants: ids are unique and there are at least the nine that exist', () => {
    assert.ok(rows.length >= 9, `parsed ${rows.length} rows`);
    assert.strictEqual(new Set(rows.map((r) => r.id)).size, rows.length, 'duplicate id');
  });

  test('every listed invariant is still held by a live test in its file', () => {
    for (const r of rows) {
      const file = path.join(ROOT, r.file);
      assert.ok(fs.existsSync(file), `${r.id}: ${r.file} is gone`);
      assert.ok(declaresTest(fs.readFileSync(file, 'utf8'), r.title), `${r.id}: no live test titled "${r.title}" in ${r.file} (deleted, renamed, skipped or disabled)`);
    }
  });

  test('the epic-per-row rule is listed for both views (bw-tzap.4 deleted it unasked)', () => {
    const titles = rows.map((r) => r.title).join('\n');
    assert.match(titles, /Graph view\): every box at one x/);
    assert.match(titles, /every epic box is on a row of its own, inside a band too/);
  });

  test('declaresTest rejects a missing, skipped or only-mentioned title', () => {
    assert.strictEqual(declaresTest("  test('a rule', () => {});", 'a rule'), true);
    assert.strictEqual(declaresTest("  test('it\\'s a rule', () => {});", "it's a rule"), true);
    const disabled = ['te', 'st.', 'sk', "ip('a rule', () => {});"].join(''); // built, so the marker scan sees no literal skip
    assert.strictEqual(declaresTest('  ' + disabled, 'a rule'), false);
    assert.strictEqual(declaresTest("  // test('a rule') was removed", 'a rule'), false);
    assert.strictEqual(declaresTest("  test('another rule', () => {});", 'a rule'), false);
  });
});
