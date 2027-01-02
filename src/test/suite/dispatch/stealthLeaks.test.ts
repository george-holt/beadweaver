import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { checkBead, ChangedFile, VerifyWorkspace } from '../../../dispatch/verify';
import { findStealthLeaks } from '../../../dispatch/stealthLeaks';

/**
 * bw-dfsv.4: a Stealth repo's verify refuses a branch that shows Beads or Beadweaver, naming each leak; a Shared repo's
 * branch is never checked. And the contract a Stealth session receives keeps the evidence off the tree.
 */

const ID = 'bw-dfsv.4';
const ROOT = path.resolve(__dirname, '../../../..');

const issue: Issue = {
  id: ID,
  title: 'x',
  status: 'in_progress',
  priority: 1,
  issueType: 'task',
  acceptanceCriteria: 'It works',
  labels: ['dispatch-verifying'],
  dependencies: [],
  metadata: { outcome: 'done', summary: 's', ac_evidence: '[{"criterion":1,"met":true,"evidence":"e"}]' },
};

function workspace(files: ChangedFile[], commits: string[] = [], added: { path: string; text: string }[] = []): VerifyWorkspace {
  return {
    changedFiles: async () => files,
    addedLines: async () => added,
    branchCommits: async () => commits.map((message, i) => ({ sha: `abcdef0${i}`.padEnd(40, '0'), message })),
    run: async () => ({ exitCode: 0, output: '9 passing' }),
  };
}

const added = (p: string): ChangedFile => ({ path: p, status: 'added' });

suite('stealth leak check', () => {
  test('stealth leak check: a branch adding .beads/x fails verify naming the path', async () => {
    const r = await checkBead(issue, workspace([added('src/a.ts'), added('.beads/x')]), { commands: ['npm test'], stealth: true });
    assert.strictEqual(r.passed, false);
    assert.match(r.reason ?? '', /stealth-leaks: .*\.beads\/x/);
  });

  test('stealth leak check: a branch adding docs/demos/<id>/a.png fails naming the path', async () => {
    const r = await checkBead(issue, workspace([added(`docs/demos/${ID}/a.png`)]), { commands: ['npm test'], stealth: true });
    assert.strictEqual(r.passed, false);
    assert.match(r.reason ?? '', new RegExp(`docs/demos/${ID.replace('.', '\\.')}/a\\.png`));
  });

  test('stealth leak check: a commit message containing the bead id fails naming the commit', async () => {
    const r = await checkBead(issue, workspace([added('src/a.ts')], ['Add the thing', `Fix the other thing (${ID})`]), { commands: ['npm test'], stealth: true });
    assert.strictEqual(r.passed, false);
    assert.match(r.reason ?? '', /commit abcdef01 has the bead id bw-dfsv\.4/);
    assert.doesNotMatch(r.reason ?? '', /commit abcdef00/);
  });

  test('stealth leak check: Beadweaver .claude files and decision-log entries citing a bead id fail', () => {
    const leaks = findStealthLeaks({
      beadId: ID,
      files: [added('.claude/kit/hooks/x.js'), added('.claude/commands/bw-dispatch.md'), added('.claude/commands/mine.md'), added('docs/decisions/process.md')],
      addedLines: [
        { path: 'docs/decisions/process.md', text: '## Chose X (bw-abcd)' },
        { path: 'docs/decisions/other.md', text: 'no id here' },
      ],
      commitMessages: [],
    });
    assert.strictEqual(leaks.length, 3);
    assert.ok(leaks.some((l) => l.startsWith('.claude/kit/hooks/x.js')));
    assert.ok(leaks.some((l) => l.startsWith('.claude/commands/bw-dispatch.md')));
    assert.ok(leaks.some((l) => l.startsWith('docs/decisions/process.md') && l.includes('bw-abcd')));
  });

  test('stealth leak check: a clean branch passes', async () => {
    const r = await checkBead(issue, workspace([added('src/a.ts'), { path: 'README.md', status: 'modified' }], ['Add the thing'], [{ path: 'src/a.ts', text: 'const a = 1;' }]), { commands: ['npm test'], stealth: true });
    const check = r.checks.find((c) => c.name === 'stealth-leaks');
    assert.ok(check?.ok, check?.detail);
    assert.strictEqual(r.passed, true);
  });

  test('stealth leak check: a Shared repo\'s branch is never checked', async () => {
    // The demo file is not here: media outside the allowed folders fails in every repo, Shared included (bw-vbsy.4, mediaRule.test.ts).
    const leaky = workspace([added('.beads/x'), added(`docs/demos/${ID}/a.txt`)], [`work on ${ID}`]);
    for (const opts of [{ commands: ['npm test'] }, { commands: ['npm test'], stealth: false }]) {
      const r = await checkBead(issue, leaky, opts);
      assert.strictEqual(r.passed, true);
      assert.ok(!r.checks.some((c) => c.name === 'stealth-leaks'));
    }
  });
});

suite('stealth dispatch contract', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { stealthDispatchContract } = require('../../../../scripts/kit/stealth-contract.js') as { stealthDispatchContract(base: string): string };
  const base = fs.readFileSync(path.join(ROOT, '.claude', 'commands', 'bw-dispatch.md'), 'utf8');

  test('stealth dispatch contract: names the off-tree evidence location, keeps bead ids out of decision entries and has no docs/demos instruction', () => {
    const text = stealthDispatchContract(base);
    assert.match(text, /bd comments add \$0/);
    assert.match(text, /Evidence goes on the bead, not in the repo/);
    assert.match(text, /Never put a bead id in an entry/);
    assert.doesNotMatch(text, /docs\/demos|DECISIONS\.md/i);
  });

  test('stealth dispatch contract: forbids a bead id in a commit message and keeps the rest of the contract', () => {
    const text = stealthDispatchContract(base);
    assert.match(text, /Never put a bead\s+id in a commit message/);
    assert.strictEqual(text.match(/bw-handoff-contract: \d+/)?.[0], base.match(/bw-handoff-contract: \d+/)?.[0]);
    assert.ok(text.includes('## Steps'));
    assert.ok(text.includes('**Never** merge, close, push'));
  });

  test('stealth dispatch contract: the built plugin ships it as bw-dispatch-stealth, the shared contract untouched', () => {
    const shipped = fs.readFileSync(path.join(ROOT, 'plugin', 'commands', 'bw-dispatch-stealth.md'), 'utf8');
    assert.strictEqual(shipped, stealthDispatchContract(base));
    assert.match(base, /\.beads\/bw-media/); // the demo bullet the Stealth contract replaces (bw-vbsy.1 moved it from docs/demos)
  });
});
