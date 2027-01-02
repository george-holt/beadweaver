import * as assert from 'assert';
import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { checkBead } from '../../dispatch/verify';
import { gitVerifyWorkspace } from '../../dispatch/verifyWorkspace';

// bw-jkpf: a bead that removes a feature deletes that feature's tests. verify's test-integrity wants each removal named in
// tests_touched; the first handoff must say which, so the session never learns them from a failed verify.

const HANDOFF = path.resolve(__dirname, '../../../scripts/dispatch/handoff.js');

interface Entry {
  test: string;
  reason: string;
}

suite('a bead that removes a feature and its tests (bw-jkpf, real git)', () => {
  let root: string;
  let repo: string;
  let store: string;
  let fakeBd: string;

  const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  const write = (file: string, content: string): void => fs.writeFileSync(path.join(repo, file), content);
  const commit = (message: string): void => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-jkpf-'));
    repo = path.join(root, 'repo');
    store = path.join(root, 'store.json');
    fakeBd = path.join(root, 'fake-bd.js');
    fs.mkdirSync(repo);
    fs.writeFileSync(store, JSON.stringify({ acceptance_criteria: 'The banner is gone.', metadata: {} }));
    fs.writeFileSync(
      fakeBd,
      [
        `const fs=require('fs');const f=${JSON.stringify(store)};const s=JSON.parse(fs.readFileSync(f,'utf8'));const a=process.argv.slice(2);`,
        "if(a[0]==='update'){for(let i=2;i<a.length;i+=2){if(a[i]!=='--set-metadata')continue;const kv=a[i+1];const j=kv.indexOf('=');s.metadata[kv.slice(0,j)]=kv.slice(j+1);}fs.writeFileSync(f,JSON.stringify(s));}",
        'else{process.stdout.write(JSON.stringify([s]));}',
      ].join('\n'),
    );
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'T');
    git('config', 'user.email', 't@example.com');
    git('config', 'commit.gpgsign', 'false');
    write('banner.ts', 'export const banner = 1;\n');
    write('banner.test.ts', "test('banner fades in', () => {});\n");
    write('page.test.ts', "test('page shows the banner', () => {});\ntest('page has a title', () => {});\n");
    commit('root');
    git('checkout', '-q', '-b', 'bead/bw-x');
    fs.rmSync(path.join(repo, 'banner.ts'));
    fs.rmSync(path.join(repo, 'banner.test.ts'));
    write('page.test.ts', "test('page has a title', () => {});\n");
    commit('remove the banner');
    git('checkout', '-q', 'main');
    write('later.test.ts', "test('added on main', () => {});\n");
    commit('main moves on');
    git('checkout', '-q', 'bead/bw-x');
  });

  teardown(() => {
    try {
      fs.rmSync(root, { recursive: true, force: true });
    } catch {
      // temp cleanup is best effort (the VS Code host can refuse to delete read-only git objects)
    }
  });

  const handoff = (touched: Entry[]) => {
    const file = path.join(root, 'handoff.json');
    fs.writeFileSync(file, JSON.stringify({ outcome: 'done', summary: 's', handoff: 'h', tests_touched: touched, ac_evidence: [{ criterion: 1, met: true, evidence: 'e' }] }));
    return spawnSync(process.execPath, [HANDOFF, 'bw-x', file], { cwd: repo, encoding: 'utf8', env: { ...process.env, BW_HANDOFF_BD: fakeBd } });
  };
  const metadata = (): Record<string, string> => (JSON.parse(fs.readFileSync(store, 'utf8')) as { metadata: Record<string, string> }).metadata;

  const integrityCheck = async (meta: Record<string, string>) => {
    const issue: Issue = { id: 'bw-x', title: 'Remove the banner', status: 'in_progress', priority: 2, issueType: 'task', acceptanceCriteria: 'The banner is gone.', labels: [], dependencies: [], metadata: meta };
    const ws = gitVerifyWorkspace(repo);
    try {
      const result = await checkBead(issue, ws, { commands: [], skipRerun: true });
      const check = result.checks.find((c) => c.name === 'test-integrity');
      assert.ok(check, JSON.stringify(result.checks));
      return check;
    } finally {
      await ws.dispose!();
    }
  };

  test('with no tests_touched entry, the handoff is refused naming each removed test, as verify would fail it', async () => {
    const refused = handoff([]);
    assert.strictEqual(refused.status, 1, refused.stdout);
    assert.match(refused.stderr, /banner\.test\.ts deleted without a tests_touched entry/);
    assert.match(refused.stderr, /page\.test\.ts: test "page shows the banner" removed without a tests_touched entry/);
    assert.doesNotMatch(refused.stderr, /added on main|later\.test\.ts/);
    assert.deepStrictEqual(metadata(), {}, 'nothing is written on a refusal');

    const check = await integrityCheck({ outcome: 'done', summary: 's', tests_touched: '[]', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]' });
    assert.strictEqual(check.ok, false);
    assert.match(check.detail, /banner\.test\.ts deleted without a tests_touched entry/);
    assert.match(check.detail, /"page shows the banner" removed without a tests_touched entry/);
  });

  test('the entries the refusal names are enough: the handoff is written and test-integrity passes', async () => {
    const { stderr } = handoff([]);
    const named = [...stderr.matchAll(/- (\S+) deleted without|: test "([^"]+)" removed without/g)].map((m) => m[1] ?? m[2]);
    assert.deepStrictEqual(named, ['banner.test.ts', 'page shows the banner']);

    const accepted = handoff(named.map((name) => ({ test: name, reason: 'the banner is removed' })));
    assert.strictEqual(accepted.status, 0, accepted.stderr);

    const check = await integrityCheck(metadata());
    assert.strictEqual(check.ok, true, check.detail);
  });
});
