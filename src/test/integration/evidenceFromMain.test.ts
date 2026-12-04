import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gatherEvidence, gatherEvidenceFromMain, RawBead, sourceFromBeads } from '../../closeout/evidence';
import { gitMainFiles, safeRel } from '../../dispatch/mainFiles';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

/** A repo whose `main` has docs/demos/fx-epic.1/ and docs/design/widgets.md, with the working tree on a branch that lacks both. */
function repoOnOtherBranch(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-axzc2-git-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 't');
  fs.mkdirSync(path.join(dir, 'docs', 'demos', 'fx-epic.1', 'shots'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'docs', 'design'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'demos', 'fx-epic.1', 'README.md'), '# demo\n');
  fs.writeFileSync(path.join(dir, 'docs', 'demos', 'fx-epic.1', 'shots', 'a.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255]));
  fs.writeFileSync(path.join(dir, 'docs', 'design', 'widgets.md'), '# Widgets\n\n## Export *(not built)*\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'main');
  git(dir, 'checkout', '-q', '-b', 'feature');
  git(dir, 'rm', '-rq', 'docs');
  git(dir, 'commit', '-qm', 'feature drops docs');
  assert.ok(!fs.existsSync(path.join(dir, 'docs', 'design')), 'the fixture checkout lacks the pages');
  return dir;
}

suite('evidence from main: real git (bw-axzc.2)', () => {
  let dir: string;
  setup(() => (dir = repoOnOtherBranch()));
  teardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('gitMainFiles reads main while another branch is checked out: kind, read, files, a byte-exact temp copy, dispose', async () => {
    const main = gitMainFiles(dir);
    try {
      assert.strictEqual(main.kind('docs/design/widgets.md'), undefined, 'nothing is known until the listing is read');
      await main.ready();
      assert.strictEqual(main.kind('docs/design/widgets.md'), 'file');
      assert.strictEqual(main.kind('docs/demos/fx-epic.1'), 'folder');
      assert.strictEqual(main.kind('docs/nope.md'), undefined);
      assert.strictEqual(await main.read('docs/design/widgets.md'), '# Widgets\n\n## Export *(not built)*\n');
      assert.deepStrictEqual(main.files('docs/demos/fx-epic.1'), ['README.md', 'shots/a.png']);
      assert.strictEqual(main.materialized('docs/demos/fx-epic.1/shots/a.png'), undefined, 'no copy until one is asked for');
      const copy = (await main.materialize('docs/demos/fx-epic.1/shots/a.png')) as string;
      assert.ok(copy.startsWith(main.tempRoot));
      assert.strictEqual(main.materialized('docs/demos/fx-epic.1/shots/a.png'), copy, 'the copy made is the one a draw can use');
      assert.deepStrictEqual([...fs.readFileSync(copy)], [0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255]);
      assert.ok(fs.existsSync(path.join((await main.materialize('docs/demos/fx-epic.1')) as string, 'shots', 'a.png')), 'a folder is copied whole');
    } finally {
      main.dispose();
    }
    assert.ok(!fs.existsSync(main.tempRoot), 'dispose removes the temp copies');
  });

  test('unsafe paths are never read from main', async () => {
    const main = gitMainFiles(dir);
    await main.ready();
    for (const bad of ['', '/docs/design/widgets.md', 'C:/x', '../docs', 'docs/../docs/design/widgets.md']) {
      assert.strictEqual(safeRel(bad), undefined, bad);
      assert.strictEqual(main.kind(bad), undefined, bad);
      assert.strictEqual(await main.materialize(bad), undefined, bad);
    }
  });

  test('the close-out bundle for a merged child reports the demo and the spec page present, with main\'s content', async () => {
    const main = gitMainFiles(dir);
    const beads: RawBead[] = [
      { id: 'fx-epic', title: 'Epic', status: 'open', issue_type: 'epic', description: 'See docs/design/widgets.md.', acceptance_criteria: '1. Widgets render' },
      { id: 'fx-epic.1', title: 'Render (AC1)', status: 'closed', parent: 'fx-epic', metadata: { merged_commit: SHA } },
    ];
    try {
      const b = await gatherEvidenceFromMain('fx-epic', sourceFromBeads(beads), { repoRoot: dir, mainFiles: main });
      assert.deepStrictEqual(b.criteria[0].children[0].demoMedia, ['docs/demos/fx-epic.1/shots/a.png']);
      assert.deepStrictEqual(b.notBuilt, [{ page: 'docs/design/widgets.md', line: 3, text: '## Export *(not built)*' }]);
      const without = gatherEvidence('fx-epic', sourceFromBeads(beads), { repoRoot: dir });
      assert.deepStrictEqual(without.criteria[0].children[0].demoMedia, [], 'without main the checkout\'s branch decides (the bug)');
    } finally {
      main.dispose();
    }
  });
});
