import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { demoMediaOf, sharedDemoMediaOf } from '../../dispatch/demoMedia';
import { gatherEvidence, sourceFromBeads } from '../../closeout/evidence';

// bw-vbsy.1: a bead's demo lives in the main checkout's .beads/bw-media/<id>/, shared by every worktree, never committed.

const repo = path.resolve(__dirname, '../../../');
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
// eslint-disable-next-line @typescript-eslint/no-require-imports
const handoffScript = require(path.join(repo, 'scripts', 'dispatch', 'handoff.js')) as {
  main(argv: string[], io: Record<string, unknown>): number;
};

const ID = 'fx-demo.1';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255]);

suite('a bead demo is kept in the shared, ignored .beads/bw-media/<id>/ (bw-vbsy.1)', () => {
  let main: string;
  let worktree: string;
  setup(() => {
    main = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bw-vbsy1-')));
    git(main, 'init', '-q', '-b', 'main');
    git(main, 'config', 'user.email', 't@example.com');
    git(main, 'config', 'user.name', 't');
    fs.copyFileSync(path.join(repo, '.gitignore'), path.join(main, '.gitignore'));
    fs.writeFileSync(path.join(main, 'README.md'), '# fx\n');
    git(main, 'add', '.');
    git(main, 'commit', '-qm', 'main');
    worktree = path.join(main, '.beads', 'worktrees', ID);
    git(main, 'worktree', 'add', '-q', '-b', `bead/${ID}`, worktree);
  });
  teardown(() => fs.rmSync(main, { recursive: true, force: true }));

  test('a session in the worktree writes its demo to the main checkout; the handoff records the path; the demo still reads after the worktree is removed; none of it is committed', () => {
    // The session side: resolve the shared folder from inside the worktree, as a bead session does.
    const folder = execFileSync(process.execPath, [path.join(repo, 'scripts', 'demo', 'media-dir.js'), ID], { cwd: worktree, encoding: 'utf8' }).trim();
    assert.strictEqual(fs.realpathSync(folder), path.join(main, '.beads', 'bw-media', ID), 'the folder is the main checkout\'s, not the worktree\'s');
    fs.mkdirSync(path.join(folder, 'screenshots'));
    fs.writeFileSync(path.join(folder, 'screenshots', '01.png'), PNG);
    fs.writeFileSync(path.join(folder, 'recording.mp4'), 'mp4');
    fs.writeFileSync(path.join(worktree, 'change.txt'), 'the bead\'s own change\n');
    git(worktree, 'add', 'change.txt');
    git(worktree, 'commit', '-qm', 'change');

    // The handoff records the path.
    const metadata: Record<string, string> = {};
    let labels = ['dispatch-running'];
    const bead = () => ({ id: ID, labels, acceptance_criteria: 'Demo shows', metadata });
    const out: string[] = [];
    const handoffFile = path.join(os.tmpdir(), `bw-vbsy1-handoff-${process.pid}.json`);
    fs.writeFileSync(handoffFile, JSON.stringify({ outcome: 'done', summary: 's', handoff: 'h', tests_touched: [], ac_evidence: [{ criterion: 1, met: true, evidence: 'shown' }] }));
    try {
      const code = handoffScript.main([ID, handoffFile], {
        cwd: worktree,
        bd: (args: string[]) => {
          if (args[0] === 'update') {
            for (let i = 0; i < args.length; i++) {
              if (args[i] === '--add-label') {
                labels = [...labels, args[i + 1]];
              } else if (args[i] === '--remove-label') {
                labels = labels.filter((l) => l !== args[i + 1]);
              } else if (args[i] === '--set-metadata') {
                const kv = args[i + 1];
                metadata[kv.slice(0, kv.indexOf('='))] = kv.slice(kv.indexOf('=') + 1);
              }
            }
            return '';
          }
          return JSON.stringify([bead()]);
        },
        inspectBranch: () => ({ porcelain: '', ahead: 1 }),
        stdout: { write: (s: string) => out.push(s) },
        stderr: { write: (s: string) => out.push(s) },
      });
      assert.strictEqual(code, 0, out.join(''));
    } finally {
      fs.rmSync(handoffFile, { force: true });
    }
    assert.strictEqual(metadata.demo_media, `.beads/bw-media/${ID}`, 'the handoff records where the demo is');

    // The worktree goes away (what the merge queue does after landing).
    git(main, 'worktree', 'remove', '--force', worktree);
    assert.ok(!fs.existsSync(worktree), 'the worktree is gone');

    // The decision screen's and the close-out's readers still find the demo, from the recorded worktree path or the main checkout.
    assert.deepStrictEqual(sharedDemoMediaOf(worktree, ID), ['recording.mp4', 'screenshots/01.png']);
    assert.deepStrictEqual(demoMediaOf(main, ID), ['recording.mp4', 'screenshots/01.png']);
    assert.deepStrictEqual([...fs.readFileSync(path.join(main, '.beads', 'bw-media', ID, 'screenshots', '01.png'))], [...PNG], 'byte-exact');
    const bundle = gatherEvidence(
      'fx-epic',
      sourceFromBeads([
        { id: 'fx-epic', title: 'e', status: 'open', issue_type: 'epic', description: '' },
        { id: ID, title: 'c', status: 'open', parent: 'fx-epic', description: '', metadata: { git_worktree_path: worktree } },
      ]),
      { repoRoot: main },
    );
    assert.deepStrictEqual(bundle.criteria.flatMap((e) => e.children).flatMap((c) => c.demoMedia).sort(), [`.beads/bw-media/${ID}/recording.mp4`, `.beads/bw-media/${ID}/screenshots/01.png`]);

    // Nothing of the demo is committed or committable.
    assert.strictEqual(git(main, 'ls-files', '.beads/bw-media'), '', 'no demo file is tracked');
    assert.strictEqual(git(main, 'status', '--porcelain', '--', '.beads/bw-media'), '', 'the folder is ignored');
    assert.ok(git(main, 'check-ignore', `.beads/bw-media/${ID}/recording.mp4`).length > 0);
    assert.strictEqual(git(main, 'ls-tree', '-r', '--name-only', `bead/${ID}`).split('\n').filter((f) => f.includes('bw-media')).length, 0, 'the bead branch holds no demo');
  });
});
