import * as assert from 'assert';
import * as path from 'path';
import { Issue } from '../../backend/types';
import { checkBead, ChangedFile, VerifyWorkspace } from '../../dispatch/verify';
import type { TestSelection } from '../../dispatch/testSelection';

/**
 * bw-qhkb.5 AC1 and AC2: verify against the real selector and this repo's own import graph. The workspace is a fake that
 * reports a chosen diff and records the commands it is asked to run; `selectTests` is `scripts/select-tests.js` run on the
 * real checkout (what `gitVerifyWorkspace` does), so what is asserted is what a handoff with that diff would run.
 * Needs `out/` built (the host tests are told from the unit tests by walking it), which is how this suite runs.
 */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const selector = require('../../../scripts/select-tests.js') as { select(o: { changed: string[]; root: string }): TestSelection };
const REPO_ROOT = path.resolve(__dirname, '../../..');
const GATE = ['npm run compile', 'npm test'];

const issue: Issue = {
  id: 'bw-x',
  title: 'x',
  status: 'in_progress',
  priority: 1,
  issueType: 'task',
  acceptanceCriteria: 'It works',
  labels: ['dispatch-running'],
  dependencies: [],
  metadata: { outcome: 'done', summary: 's', handoff: 'h', tests_touched: '[]', ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'e' }]) },
};

async function rerunFor(paths: string[]): Promise<{ ran: string[]; detail: string; ok: boolean }> {
  const ran: string[] = [];
  const files: ChangedFile[] = paths.map((p) => ({ path: p, status: 'modified' }));
  const ws: VerifyWorkspace = {
    changedFiles: async () => files,
    addedLines: async () => [],
    selectTests: async (changed) => selector.select({ changed, root: REPO_ROOT }),
    run: async (command) => {
      ran.push(command);
      return { exitCode: 0, output: '' };
    },
  };
  const r = await checkBead(issue, ws, { commands: GATE });
  const rerun = r.checks.find((c) => c.name === 'rerun');
  assert.ok(rerun, 'verify ran a rerun check');
  return { ran, detail: rerun.detail, ok: rerun.ok };
}

suite('verify runs unit tests plus only the integration tests the change reaches (bw-qhkb.5)', function () {
  // Each test runs the real selector over the import graph (about 12 s idle); a full integration tier on a busy machine
  // starved it past mocha's 30 s default (bw-fubm verify run).
  this.timeout(180000);

  test('AC1: a docs-only or film-only handoff runs the gate commands and no integration test, so opens no window', async () => {
    for (const paths of [['docs/design/conventions.md', 'docs/demos/bw-x/shot.png'], ['video/cut.mp4', 'media/icon.png'], ['README.md']]) {
      const r = await rerunFor(paths);
      assert.deepStrictEqual(r.ran, GATE, paths.join());
      assert.ok(r.ok);
      assert.match(r.detail, /no integration tests selected: no changed file reaches them \(skipped host \d+, integration \d+, tooling \d+, kit \d+\)/);
    }
  });

  test('AC2: a handoff that changes a screen also runs the VS Code tests that reach it, and the check says what ran and what was skipped', async () => {
    const r = await rerunFor(['src/views/askPrompt.ts']);
    assert.deepStrictEqual(r.ran.slice(0, 2), GATE);
    const host = r.ran.find((c) => c.startsWith('node scripts/run-selected.js host '));
    assert.ok(host, `a host command was built: ${r.ran.join(' | ')}`);
    assert.ok(host.includes('src/test/suite/views/askForm.test.ts'), host);
    assert.ok(!r.ran.some((c) => /run-selected\.js (kit|tooling)/.test(c)), 'no kit or tooling test reaches a view');
    assert.match(r.detail, /integration tests selected by what the change reaches, ran host \d+ of \d+ \(.*askForm\.test\.ts.*\)/);
    assert.match(r.detail, /skipped .*kit \d+.*\(no changed file reaches them\)/);
  });

  test('bw-fubm: when the configured commands already end with the host tier, an unplaceable change runs it once and every other tier still runs', async () => {
    const withHost = [...GATE, 'npm run test:integration-host'];
    const ran: string[] = [];
    const ws: VerifyWorkspace = {
      changedFiles: async () => [{ path: 'package.json', status: 'modified' }],
      addedLines: async () => [],
      selectTests: async (changed) => selector.select({ changed, root: REPO_ROOT }),
      run: async (command) => {
        ran.push(command);
        return { exitCode: 0, output: '' };
      },
    };
    await checkBead(issue, ws, { commands: withHost });
    assert.strictEqual(ran.filter((c) => c === 'npm run test:integration-host').length, 1, ran.join(' | '));
    assert.deepStrictEqual(new Set(ran), new Set([...withHost, 'npm run test:integration', 'npm run test:scripts', 'npm run test:kit']));
    assert.strictEqual(new Set(ran).size, ran.length, 'no command ran twice');
  });

  test('a change the selector cannot place runs every integration tier, and says why', async () => {
    const r = await rerunFor(['package.json']);
    assert.deepStrictEqual(r.ran, [...GATE, 'npm run test:integration-host', 'npm run test:integration', 'npm run test:scripts', 'npm run test:kit']);
    assert.match(r.detail, /every integration test ran, because the change could not be placed: package\.json/);
  });
});
