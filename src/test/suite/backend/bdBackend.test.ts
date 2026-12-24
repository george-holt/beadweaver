import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, BdRunner } from '../../../backend/bdBackend';
import { BackendError } from '../../../backend/types';

const rawIssue = {
  id: 'bw-1',
  title: 'First',
  description: 'desc',
  acceptance_criteria: 'ac',
  status: 'open',
  priority: 1,
  issue_type: 'task',
  assignee: 'Ann',
  parent: 'bw-0',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-02T00:00:00Z',
  dependencies: [{ issue_id: 'bw-1', depends_on_id: 'bw-0', type: 'blocks' }],
  metadata: { claude_session_id: 'sess-1' },
  labels: ['team-x'],
};

function workspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-adapter-'));
  fs.mkdirSync(path.join(dir, '.beads'));
  return dir;
}

function fakeRunner(stdout: string, calls: string[][] = []): BdRunner {
  return async (args) => {
    calls.push(args);
    return { stdout };
  };
}

suite('BdBackend', () => {
  test('storeCommentsByBead reads every bead\'s comments from one bd export, a bead without any left out', async () => {
    const calls: string[][] = [];
    const lines = [
      { id: 'bw-1', comments: [{ id: 'c1', author: 'Ann', text: 'first', created_at: '2026-10-01T00:00:00Z' }] },
      { id: 'bw-2' },
    ];
    const backend = new BdBackend(workspace(), fakeRunner(`${lines.map((l) => JSON.stringify(l)).join('\n')}\n`, calls));
    const byBead = await backend.storeCommentsByBead();
    assert.deepStrictEqual(calls, [['export']]);
    assert.deepStrictEqual([...byBead], [['bw-1', [{ id: 'c1', author: 'Ann', text: 'first', createdAt: '2026-10-01T00:00:00Z' }]]]);
  });

  test('storeCommentsByBead rejects output that is not JSON lines as bad-output', async () => {
    const backend = new BdBackend(workspace(), fakeRunner('warning: not json'));
    await assert.rejects(backend.storeCommentsByBead(), (e: unknown) => e instanceof BackendError && e.kind === 'bad-output');
  });

  test('list parses bd list --all --json into issues, closed included (the model needs them for done counts)', async () => {
    const calls: string[][] = [];
    const backend = new BdBackend(workspace(), fakeRunner(JSON.stringify([rawIssue]), calls));
    const issues = await backend.list();
    assert.deepStrictEqual(calls[0], ['list', '--all', '--json']);
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].id, 'bw-1');
    assert.strictEqual(issues[0].issueType, 'task');
    assert.strictEqual(issues[0].acceptanceCriteria, 'ac');
    assert.strictEqual(issues[0].parent, 'bw-0');
    assert.deepStrictEqual(issues[0].dependencies, [{ dependsOnId: 'bw-0', type: 'blocks' }]);
    assert.deepStrictEqual(issues[0].metadata, { claude_session_id: 'sess-1' });
    assert.deepStrictEqual(issues[0].labels, ['team-x']);
  });

  test("show's nested dependency shape (id/dependency_type, bd 1.3.1) parses the same as list's flat one (depends_on_id/type) (bw-yzwf.6)", async () => {
    const nestedDep = { id: 'bw-0', title: 'Other', status: 'open', priority: 2, issue_type: 'task', dependency_type: 'blocks' };
    const backend = new BdBackend(workspace(), fakeRunner(JSON.stringify([{ ...rawIssue, dependencies: [nestedDep] }])));
    const issue = await backend.show('bw-1');
    assert.deepStrictEqual(issue.dependencies, [{ dependsOnId: 'bw-0', type: 'blocks' }]);
  });

  test('estimated_minutes becomes estimatedMinutes; absent, null and 0 stay undefined, never 0 (bw-jauv)', async () => {
    const backend = new BdBackend(workspace(), fakeRunner(JSON.stringify([
      { ...rawIssue, id: 'a', estimated_minutes: 45 },
      { ...rawIssue, id: 'b' },
      { ...rawIssue, id: 'c', estimated_minutes: null },
      { ...rawIssue, id: 'd', estimated_minutes: 0 },
    ])));
    const issues = await backend.list();
    assert.deepStrictEqual(issues.map((i) => i.estimatedMinutes), [45, undefined, undefined, undefined]);
  });

  test('show returns the single issue from the array bd emits', async () => {
    const calls: string[][] = [];
    const backend = new BdBackend(workspace(), fakeRunner(JSON.stringify([rawIssue]), calls));
    const issue = await backend.show('bw-1');
    assert.deepStrictEqual(calls[0], ['show', 'bw-1', '--json']);
    assert.strictEqual(issue.id, 'bw-1');
  });

  test('toIssue maps design from bd show (bw-yzwf.1)', async () => {
    const backend = new BdBackend(workspace(), fakeRunner(JSON.stringify([{ ...rawIssue, design: 'use a temp file' }])));
    const issue = await backend.show('bw-1');
    assert.strictEqual(issue.design, 'use a temp file');
  });

  test('show rejects when bd returns no issue', async () => {
    const backend = new BdBackend(workspace(), fakeRunner('[]'));
    await assert.rejects(backend.show('bw-9'), (e: BackendError) => e.kind === 'command-failed');
  });

  test('ready runs bd ready excluding containers', async () => {
    const calls: string[][] = [];
    const backend = new BdBackend(workspace(), fakeRunner(JSON.stringify([rawIssue]), calls));
    const issues = await backend.ready();
    assert.deepStrictEqual(calls[0], ['ready', '--json', '--exclude-type=epic', '--limit', '0']);
    assert.strictEqual(issues[0].id, 'bw-1');
  });

  test('rejects with no-workspace when the root has no .beads, without running bd', async () => {
    const calls: string[][] = [];
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-bare-'));
    const backend = new BdBackend(bare, fakeRunner('[]', calls));
    await assert.rejects(backend.list(), (e: BackendError) => e.kind === 'no-workspace');
    assert.strictEqual(calls.length, 0);
  });

  test('rejects with bd-missing when the runner reports ENOENT', async () => {
    const runner: BdRunner = async () => {
      throw Object.assign(new Error('spawn bd ENOENT'), { code: 'ENOENT' });
    };
    const backend = new BdBackend(workspace(), runner);
    await assert.rejects(backend.list(), (e: BackendError) => e.kind === 'bd-missing');
  });

  test('rejects with command-failed carrying stderr when bd exits non-zero', async () => {
    const runner: BdRunner = async () => {
      throw Object.assign(new Error('exit 1'), { code: 1, stderr: 'boom' });
    };
    const backend = new BdBackend(workspace(), runner);
    await assert.rejects(
      backend.list(),
      (e: BackendError) => e.kind === 'command-failed' && e.message.includes('boom'),
    );
  });

  test('rejects with bad-output when stdout is not a JSON array', async () => {
    const backend = new BdBackend(workspace(), fakeRunner('not json'));
    await assert.rejects(backend.list(), (e: BackendError) => e.kind === 'bad-output');
  });

  test('show rejects ids that are not plain bead ids, without running bd', async () => {
    const calls: string[][] = [];
    const backend = new BdBackend(workspace(), fakeRunner('[]', calls));
    await assert.rejects(backend.show('bw-1 & calc'), (e: BackendError) => e.kind === 'command-failed');
    assert.strictEqual(calls.length, 0);
  });

  suite('create', () => {
    const graphResult = (over: object = {}) => JSON.stringify({ ids: { n1: 'bw-9' }, ...over });

    /** Records the --graph plan file's content (parsed) alongside the args, and answers `show bw-9` with `issue`. */
    function recorder(stdout: string, issue: object = { ...rawIssue, id: 'bw-9' }) {
      const calls: { args: string[] }[] = [];
      let plan: { nodes: { key: string; title: string; type: string; priority: number; description?: string }[] } | undefined;
      const run: BdRunner = async (args) => {
        calls.push({ args });
        if (args[0] === 'show') {
          return { stdout: JSON.stringify([issue]) };
        }
        const file = args[args.indexOf('--graph') + 1];
        plan = JSON.parse(fs.readFileSync(file, 'utf8'));
        return { stdout };
      };
      return { calls, run, plan: () => plan };
    }

    test('writes title, type, priority and description into a --graph plan file, never on the command line', async () => {
      const r = recorder(graphResult());
      const issue = await new BdBackend(workspace(), r.run).create({ title: 'Ship it & "go"', issueType: 'feature', priority: 1, description: 'uses % and &' });
      assert.strictEqual(issue.id, 'bw-9');
      assert.deepStrictEqual(r.calls[0].args.slice(0, 2), ['create', '--graph']);
      assert.ok(!r.calls[0].args.some((a) => a.includes('&') || a.includes('"')), 'the title never reaches the command line');
      assert.deepStrictEqual(r.plan(), { nodes: [{ key: 'n1', title: 'Ship it & "go"', type: 'feature', priority: 1, description: 'uses % and &' }] });
      assert.deepStrictEqual(r.calls[1].args, ['show', 'bw-9', '--json']);
    });

    test('omits description when not given', async () => {
      const r = recorder(graphResult());
      await new BdBackend(workspace(), r.run).create({ title: 'No description', issueType: 'task', priority: 2 });
      assert.deepStrictEqual(r.plan()?.nodes[0], { key: 'n1', title: 'No description', type: 'task', priority: 2 });
    });

    test('rejects an empty or blank title without running bd', async () => {
      const r = recorder(graphResult());
      await assert.rejects(new BdBackend(workspace(), r.run).create({ title: '   ', issueType: 'task', priority: 2 }), (e: BackendError) => e.kind === 'command-failed');
      assert.strictEqual(r.calls.length, 0);
    });

    test('rejects an out-of-range priority without running bd', async () => {
      const r = recorder(graphResult());
      await assert.rejects(new BdBackend(workspace(), r.run).create({ title: 'x', issueType: 'task', priority: 9 }), (e: BackendError) => e.kind === 'command-failed');
      assert.strictEqual(r.calls.length, 0);
    });

    test('rejects with no-workspace when the root has no .beads, without running bd', async () => {
      const calls: string[][] = [];
      const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-bare-'));
      await assert.rejects(new BdBackend(bare, fakeRunner('[]', calls)).create({ title: 'x', issueType: 'task', priority: 2 }), (e: BackendError) => e.kind === 'no-workspace');
      assert.strictEqual(calls.length, 0);
    });

    test('a plan-validation error (non-zero exit, {error} in stdout) surfaces that message as command-failed', async () => {
      const run: BdRunner = async () => {
        throw Object.assign(new Error('exit 1'), { code: 1, stderr: '', stdout: JSON.stringify({ error: 'invalid type "bogus"' }) });
      };
      await assert.rejects(
        new BdBackend(workspace(), run).create({ title: 'x', issueType: 'bogus', priority: 2 }),
        (e: BackendError) => e.kind === 'command-failed' && e.message.includes('invalid type "bogus"'),
      );
    });

    test('a runner failure with no parseable stdout falls back to the generic mapping (stderr)', async () => {
      const run: BdRunner = async () => {
        throw Object.assign(new Error('exit 1'), { code: 1, stderr: 'disk full' });
      };
      await assert.rejects(
        new BdBackend(workspace(), run).create({ title: 'x', issueType: 'task', priority: 2 }),
        (e: BackendError) => e.kind === 'command-failed' && e.message.includes('disk full'),
      );
    });

    test('rejects with bd-missing when the runner reports ENOENT', async () => {
      const run: BdRunner = async () => {
        throw Object.assign(new Error('spawn bd ENOENT'), { code: 'ENOENT' });
      };
      await assert.rejects(new BdBackend(workspace(), run).create({ title: 'x', issueType: 'task', priority: 2 }), (e: BackendError) => e.kind === 'bd-missing');
    });

    test('bad-output when bd emits neither ids nor error', async () => {
      const r = recorder(JSON.stringify({ schema_version: 1 }));
      await assert.rejects(new BdBackend(workspace(), r.run).create({ title: 'x', issueType: 'task', priority: 2 }), (e: BackendError) => e.kind === 'bad-output');
    });

    test('bad-output when stdout is not JSON', async () => {
      const r = recorder('not json');
      await assert.rejects(new BdBackend(workspace(), r.run).create({ title: 'x', issueType: 'task', priority: 2 }), (e: BackendError) => e.kind === 'bad-output');
    });

    test('the temp plan file is removed after create, success or failure', async () => {
      let file = '';
      const run: BdRunner = async (args) => {
        if (args[0] === 'show') {
          return { stdout: JSON.stringify([{ ...rawIssue, id: 'bw-9' }]) };
        }
        file = args[args.indexOf('--graph') + 1];
        return { stdout: graphResult() };
      };
      await new BdBackend(workspace(), run).create({ title: 'x', issueType: 'task', priority: 2 });
      assert.ok(!fs.existsSync(file), 'removed on success');

      const failing: BdRunner = async (args) => {
        file = args[args.indexOf('--graph') + 1];
        throw Object.assign(new Error('exit 1'), { code: 1, stderr: 'boom' });
      };
      await assert.rejects(new BdBackend(workspace(), failing).create({ title: 'x', issueType: 'task', priority: 2 }));
      assert.ok(!fs.existsSync(file), 'removed on failure too');
    });

    suite('kit idFormat "bw" (bw-dvjz: the extension\'s own create is otherwise the one id-minting path the kit guard cannot see)', () => {
      function kitWorkspace(idFormat: string): string {
        const dir = workspace();
        fs.mkdirSync(path.join(dir, '.claude', 'kit'), { recursive: true });
        fs.writeFileSync(path.join(dir, '.claude', 'kit', 'config.json'), JSON.stringify({ idFormat }));
        return dir;
      }

      /**
       * `show` always echoes back whatever id it was asked for; `rename` replays `renameOutcomes`
       * in order, 'fail' once exhausted. `bd rename` ignores `--json` and always prints a plain
       * `Renamed <old> -> <new>` line on success (confirmed against real bd, bw-yzwf.8), so success
       * here is a zero-exit with non-JSON stdout, not a parsed echo.
       */
      function recorderWithRename(renameOutcomes: ('ok' | 'fail')[]) {
        const calls: { args: string[] }[] = [];
        let renameIndex = 0;
        const run: BdRunner = async (args) => {
          calls.push({ args });
          if (args[0] === 'show') {
            return { stdout: JSON.stringify([{ ...rawIssue, id: args[1] }]) };
          }
          if (args[0] === 'create') {
            return { stdout: graphResult() };
          }
          if (args[0] === 'rename') {
            const outcome = renameOutcomes[renameIndex] ?? 'fail';
            renameIndex += 1;
            if (outcome === 'ok') {
              return { stdout: `Renamed ${args[1]} -> ${args[2]}\n` };
            }
            throw Object.assign(new Error('exit 1'), { code: 1, stderr: `Error: issue ${args[2]} already exists` });
          }
          throw new Error(`recorderWithRename: unexpected args ${args.join(' ')}`);
        };
        return { calls, run };
      }

      test('renames the newly created issue to a conformant id, without a `--json` flag bd ignores on rename', async () => {
        const r = recorderWithRename(['ok']);
        const issue = await new BdBackend(kitWorkspace('bw'), r.run).create({ title: 'x', issueType: 'task', priority: 2 });
        const rename = r.calls.find((c) => c.args[0] === 'rename');
        assert.ok(rename, 'rename was called');
        assert.deepStrictEqual(rename?.args.slice(0, 1), ['rename']);
        assert.strictEqual(rename?.args[1], 'bw-9');
        assert.match(rename?.args[2] ?? '', /^bw-[abcdefghjkmnpqrstuvwxyz]{4}$/);
        assert.strictEqual(rename?.args.length, 3, `expected exactly [rename, old, new], no --json: ${rename?.args.join(' ')}`);
        assert.strictEqual(issue.id, rename?.args[2]);
      });

      test('a rename collision retries with a new candidate', async () => {
        const r = recorderWithRename(['fail', 'ok']);
        const issue = await new BdBackend(kitWorkspace('bw'), r.run).create({ title: 'x', issueType: 'task', priority: 2 });
        const renames = r.calls.filter((c) => c.args[0] === 'rename');
        assert.strictEqual(renames.length, 2);
        assert.strictEqual(issue.id, renames[1].args[2]);
      });

      test("falls back to bd's own id when every rename attempt fails", async () => {
        const r = recorderWithRename([]);
        const issue = await new BdBackend(kitWorkspace('bw'), r.run).create({ title: 'x', issueType: 'task', priority: 2 });
        const renames = r.calls.filter((c) => c.args[0] === 'rename');
        assert.strictEqual(renames.length, 20);
        assert.strictEqual(issue.id, 'bw-9');
      });

      test('no kit config: bd\'s own id is kept, no rename attempted', async () => {
        const r = recorder(graphResult());
        const issue = await new BdBackend(workspace(), r.run).create({ title: 'x', issueType: 'task', priority: 2 });
        assert.ok(!r.calls.some((c) => c.args[0] === 'rename'));
        assert.strictEqual(issue.id, 'bw-9');
      });

      test('idFormat other than "bw": bd\'s own id is kept, no rename attempted', async () => {
        const r = recorder(graphResult());
        const issue = await new BdBackend(kitWorkspace('other'), r.run).create({ title: 'x', issueType: 'task', priority: 2 });
        assert.ok(!r.calls.some((c) => c.args[0] === 'rename'));
        assert.strictEqual(issue.id, 'bw-9');
      });

      test("idFormat is read from main's committed kit config, not the checked-out one (bw-axzc.1)", async () => {
        // The checked-out config says 'other'; main's says 'bw'.
        const r = recorderWithRename(['ok']);
        const backend = new BdBackend(kitWorkspace('other'), r.run, undefined, async () => JSON.stringify({ idFormat: 'bw' }));
        await backend.create({ title: 'x', issueType: 'task', priority: 2 });
        assert.ok(r.calls.some((c) => c.args[0] === 'rename'), 'renamed although the checked-out config says "other"');
      });

      test('idFormat: main carrying no kit config means none, even when the checked-out branch has one (bw-axzc.1)', async () => {
        const r = recorder(graphResult());
        await new BdBackend(kitWorkspace('bw'), r.run, undefined, async () => null).create({ title: 'x', issueType: 'task', priority: 2 });
        assert.ok(!r.calls.some((c) => c.args[0] === 'rename'));
      });

      test('idFormat: when main cannot be read, the working-tree config is used (bw-axzc.1)', async () => {
        const r = recorderWithRename(['ok']);
        await new BdBackend(kitWorkspace('bw'), r.run, undefined, async () => undefined).create({ title: 'x', issueType: 'task', priority: 2 });
        assert.ok(r.calls.some((c) => c.args[0] === 'rename'));
      });

      test('unreadable kit config: bd\'s own id is kept, no rename attempted', async () => {
        const dir = workspace();
        fs.mkdirSync(path.join(dir, '.claude', 'kit'), { recursive: true });
        fs.writeFileSync(path.join(dir, '.claude', 'kit', 'config.json'), '{not json');
        const r = recorder(graphResult());
        const issue = await new BdBackend(dir, r.run).create({ title: 'x', issueType: 'task', priority: 2 });
        assert.ok(!r.calls.some((c) => c.args[0] === 'rename'));
        assert.strictEqual(issue.id, 'bw-9');
      });
    });
  });

  suite('writes', () => {
    const labelResult = (status: string) => JSON.stringify([{ issue_id: 'bw-1', label: 'draft', status }]);
    const issueResult = (over: object) => JSON.stringify([{ ...rawIssue, ...over }]);

    /** Records every call including stdin, so tests can assert on what reached bd. */
    function recorder(stdout: string) {
      const calls: { args: string[]; stdin?: string }[] = [];
      const run: BdRunner = async (args, _cwd, stdin) => {
        calls.push({ args, stdin });
        return { stdout };
      };
      return { calls, run };
    }

    test('updateMany (bw-pbhb) is one bd update over every id, with --if-status, and confirms each id\'s echo', async () => {
      const echo = JSON.stringify(['bw-1', 'bw-2', 'bw-3'].map((id) => ({ ...rawIssue, id, status: 'in_progress', labels: ['dispatch-queued'], metadata: { dispatch_wait_reason: 'blocked' } })));
      const r = recorder(echo);
      await new BdBackend(workspace(), r.run).updateMany(['bw-1', 'bw-2', 'bw-3'], { addLabels: ['dispatch-queued'], status: 'in_progress', metadata: { dispatch_wait_reason: 'blocked' } }, { ifStatus: 'open' });
      assert.strictEqual(r.calls.length, 1, 'one bd process');
      const args = r.calls[0].args;
      assert.deepStrictEqual(args.slice(0, 4), ['update', 'bw-1', 'bw-2', 'bw-3']);
      assert.deepStrictEqual(args.slice(4, 10), ['--add-label', 'dispatch-queued', '--status', 'in_progress', '--if-status', 'open']);
      assert.strictEqual(args[10], '--metadata');
      assert.strictEqual(args[args.length - 1], '--json');
    });

    test('updateMany (bw-pbhb) rejects when an id is missing from bd\'s echo or its echo disagrees', async () => {
      const one = JSON.stringify([{ ...rawIssue, id: 'bw-1', status: 'in_progress', labels: ['dispatch-queued'] }]);
      await assert.rejects(
        new BdBackend(workspace(), recorder(one).run).updateMany(['bw-1', 'bw-2'], { addLabels: ['dispatch-queued'], status: 'in_progress' }),
        /did not confirm the change on bw-2/,
      );
      const wrong = JSON.stringify([{ ...rawIssue, id: 'bw-1', status: 'open', labels: [] }]);
      await assert.rejects(new BdBackend(workspace(), recorder(wrong).run).updateMany(['bw-1'], { addLabels: ['dispatch-queued'] }), /did not confirm the change on bw-1/);
    });

    test('addLabel runs bd label add and accepts status "added"', async () => {
      const r = recorder(labelResult('added'));
      await new BdBackend(workspace(), r.run).addLabel('bw-1', 'draft');
      assert.deepStrictEqual(r.calls[0].args, ['label', 'add', 'bw-1', 'draft', '--json']);
    });

    test('removeLabel runs bd label remove and accepts status "removed"', async () => {
      const r = recorder(labelResult('removed'));
      await new BdBackend(workspace(), r.run).removeLabel('bw-1', 'draft');
      assert.deepStrictEqual(r.calls[0].args, ['label', 'remove', 'bw-1', 'draft', '--json']);
    });

    test('relabel is one bd update adding and removing together, confirmed from its echo (bw-yyag)', async () => {
      const r = recorder(issueResult({ labels: ['dispatch-failed', 'p1'] }));
      await new BdBackend(workspace(), r.run).relabel('bw-1', 'dispatch-failed', ['dispatch-submitted', 'dispatch-verifying']);
      assert.strictEqual(r.calls.length, 1);
      assert.deepStrictEqual(r.calls[0].args, [
        'update', 'bw-1', '--add-label', 'dispatch-failed', '--remove-label', 'dispatch-submitted', '--remove-label', 'dispatch-verifying', '--json',
      ]);
    });

    test('relabel whose echo still carries a removed label, or lacks the added one, is bad-output', async () => {
      const stale = recorder(issueResult({ labels: ['dispatch-failed', 'dispatch-submitted'] }));
      await assert.rejects(new BdBackend(workspace(), stale.run).relabel('bw-1', 'dispatch-failed', ['dispatch-submitted']), (e: BackendError) => e.kind === 'bad-output');
      const missing = recorder(issueResult({ labels: [] }));
      await assert.rejects(new BdBackend(workspace(), missing.run).relabel('bw-1', 'dispatch-failed', ['dispatch-submitted']), (e: BackendError) => e.kind === 'bad-output');
    });

    test('a label write whose read-back status is wrong is bad-output', async () => {
      const r = recorder(labelResult('removed'));
      await assert.rejects(new BdBackend(workspace(), r.run).addLabel('bw-1', 'draft'), (e: BackendError) => e.kind === 'bad-output');
    });

    test('setMetadata runs bd update --set-metadata and checks the value read back', async () => {
      const r = recorder(issueResult({ metadata: { branch: 'bead/bw-1' } }));
      await new BdBackend(workspace(), r.run).setMetadata('bw-1', 'branch', 'bead/bw-1');
      assert.deepStrictEqual(r.calls[0].args, ['update', 'bw-1', '--set-metadata', 'branch=bead/bw-1', '--json']);
    });

    test('setMetadata carries a value the shell would mangle (a verify JSON record) in a --metadata file, not on the command line', async () => {
      const value = JSON.stringify({ passed: false, reason: 'a "b" & %PATH%, c', at: '2026-10-05T00:00:00.000Z' });
      let fileBody = '';
      let file = '';
      const run: BdRunner = async (args) => {
        const flag = args.indexOf('--metadata');
        assert.notStrictEqual(flag, -1, `expected --metadata in ${args.join(' ')}`);
        assert.ok(!args.some((a) => a.includes('&')), 'the value must not reach the command line');
        file = args[flag + 1].replace(/^@/, '');
        fileBody = fs.readFileSync(file, 'utf8');
        return { stdout: issueResult({ metadata: { verify: JSON.parse(fileBody).verify } }) };
      };
      await new BdBackend(workspace(), run).setMetadata('bw-1', 'verify', value);
      assert.deepStrictEqual(JSON.parse(fileBody), { verify: value });
      assert.ok(!fs.existsSync(file), 'the temp file is removed afterwards');
    });

    test('setMetadata is bad-output when the value did not take', async () => {
      const r = recorder(issueResult({ metadata: { branch: 'other' } }));
      await assert.rejects(
        new BdBackend(workspace(), r.run).setMetadata('bw-1', 'branch', 'bead/bw-1'),
        (e: BackendError) => e.kind === 'bad-output',
      );
    });

    test('setMetadata confirms an echo bd typed as a number or boolean, by its string form (bw-rdcs.14)', async () => {
      for (const [value, echoed] of [['0', 0], ['12345678', 12345678], ['007', 7], ['true', true]] as const) {
        const sent: unknown[] = [];
        const run: BdRunner = async (args) => {
          const file = args.indexOf('--metadata');
          const inline = args.indexOf('--set-metadata');
          if (file !== -1) {
            sent.push(JSON.parse(fs.readFileSync(args[file + 1].replace(/^@/, ''), 'utf8')).k);
          } else if (inline !== -1) {
            sent.push(args[inline + 1].replace(/^k=/, ''));
          }
          return { stdout: issueResult({ metadata: { k: echoed } }) };
        };
        await assert.doesNotReject(new BdBackend(workspace(), run).setMetadata('bw-1', 'k', value), `${value} echoed as ${String(echoed)}`);
        assert.deepStrictEqual(sent, [value], `${value}: bd is sent the string itself, once`);
      }
    });

    test('setMetadata keeps strings strict: a different string, or a number that is not the value, is bad-output (bw-rdcs.14)', async () => {
      for (const [value, echoed] of [['0', '1'], ['abc', 'abd'], ['0', 1], ['abc', 0], ['abc', true], ['true', false], ['0', undefined]] as const) {
        const r = recorder(issueResult({ metadata: { k: echoed } }));
        await assert.rejects(new BdBackend(workspace(), r.run).setMetadata('bw-1', 'k', value), (e: BackendError) => e.kind === 'bad-output', `${value} vs ${String(echoed)}`);
      }
    });

    test('a numeric- or boolean-looking value is sent in a --metadata file so bd stores it as the string it is (bw-rdcs.14)', async () => {
      for (const value of ['0', '1e5', '12345678', 'true']) {
        let body = '';
        const run: BdRunner = async (args) => {
          assert.ok(args.includes('--metadata'), `${value}: expected --metadata in ${args.join(' ')}`);
          body = fs.readFileSync(args[args.indexOf('--metadata') + 1].replace(/^@/, ''), 'utf8');
          return { stdout: issueResult({ metadata: { k: JSON.parse(body).k } }) };
        };
        await new BdBackend(workspace(), run).setMetadata('bw-1', 'k', value);
        assert.deepStrictEqual(JSON.parse(body), { k: value });
      }
    });

    test('unsetMetadata runs bd update --unset-metadata and checks the key is gone from the echo', async () => {
      const r = recorder(issueResult({ metadata: { other: 'x' } }));
      await new BdBackend(workspace(), r.run).unsetMetadata('bw-1', 'failure_reason');
      assert.deepStrictEqual(r.calls[0].args, ['update', 'bw-1', '--unset-metadata', 'failure_reason', '--json']);
      await new BdBackend(workspace(), recorder(issueResult({})).run).unsetMetadata('bw-1', 'failure_reason');
    });

    test('unsetMetadata is bad-output when the key is still there', async () => {
      const r = recorder(issueResult({ metadata: { failure_reason: 'boom' } }));
      await assert.rejects(new BdBackend(workspace(), r.run).unsetMetadata('bw-1', 'failure_reason'), (e: BackendError) => e.kind === 'bad-output');
    });

    test('update with metadata and unsetMetadata never puts --metadata and --unset-metadata in one bd call (bd refuses it, bw-qsau)', async () => {
      const r = recorder(issueResult({ labels: ['dispatch-needs-merge'], metadata: { summary: 's' } }));
      await new BdBackend(workspace(), r.run).update('bw-1', {
        addLabels: ['dispatch-needs-merge'],
        metadata: { summary: 's' },
        unsetMetadata: ['failure_reason', 'waiting_reason'],
      });
      assert.strictEqual(r.calls.length, 2);
      assert.deepStrictEqual(r.calls[0].args, ['update', 'bw-1', '--unset-metadata', 'failure_reason', '--unset-metadata', 'waiting_reason', '--json']);
      assert.ok(r.calls[1].args.includes('--metadata') && !r.calls[1].args.includes('--unset-metadata'));
      assert.ok(r.calls[1].args.includes('--add-label'));
    });

    test('setStatus runs bd update --status and checks the status read back', async () => {
      const r = recorder(issueResult({ status: 'blocked' }));
      await new BdBackend(workspace(), r.run).setStatus('bw-1', 'blocked');
      assert.deepStrictEqual(r.calls[0].args, ['update', 'bw-1', '--status', 'blocked', '--json']);
      await assert.rejects(new BdBackend(workspace(), recorder(issueResult({ status: 'open' })).run).setStatus('bw-1', 'blocked'), (e: BackendError) => e.kind === 'bad-output');
    });

    test('defer runs bd defer (with --until when given) and checks the deferred status read back (bw-rdcs.9)', async () => {
      const r = recorder(issueResult({ status: 'deferred' }));
      await new BdBackend(workspace(), r.run).defer('bw-1');
      await new BdBackend(workspace(), r.run).defer('bw-1', '2026-11-01');
      assert.deepStrictEqual(r.calls[0].args, ['defer', 'bw-1', '--json']);
      assert.deepStrictEqual(r.calls[1].args, ['defer', 'bw-1', '--until=2026-11-01', '--json']);
      await assert.rejects(new BdBackend(workspace(), recorder(issueResult({ status: 'open' })).run).defer('bw-1'), (e: BackendError) => e.kind === 'bad-output');
      for (const until of ['tomorrow & calc', 'next monday', '']) {
        await assert.rejects(new BdBackend(workspace(), r.run).defer('bw-1', until), (e: BackendError) => e.kind === 'command-failed', until);
      }
    });

    test('undefer runs bd undefer and checks the open status read back', async () => {
      const r = recorder(issueResult({ status: 'open' }));
      await new BdBackend(workspace(), r.run).undefer('bw-1');
      assert.deepStrictEqual(r.calls[0].args, ['undefer', 'bw-1', '--json']);
      await assert.rejects(new BdBackend(workspace(), recorder(issueResult({ status: 'deferred' })).run).undefer('bw-1'), (e: BackendError) => e.kind === 'bad-output');
      await assert.rejects(new BdBackend(workspace(), recorder('[]').run).undefer('bw-1'), (e: BackendError) => e.kind === 'command-failed');
    });

    test('setPriority runs bd update --priority and checks the priority read back', async () => {
      const r = recorder(issueResult({ priority: 1 }));
      await new BdBackend(workspace(), r.run).setPriority('bw-1', 1);
      assert.deepStrictEqual(r.calls[0].args, ['update', 'bw-1', '--priority', '1', '--json']);
      await assert.rejects(new BdBackend(workspace(), recorder(issueResult({ priority: 2 })).run).setPriority('bw-1', 1), (e: BackendError) => e.kind === 'bad-output');
      await assert.rejects(new BdBackend(workspace(), recorder(issueResult({})).run).setPriority('bw-1', 5), (e: BackendError) => e.kind === 'command-failed');
    });

    test('setParent runs bd update --parent= (never a bare empty arg, bw-yzwf.6) and checks the parent read back via a fresh show', async () => {
      const r = recorder(issueResult({ parent: 'bw-0' }));
      await new BdBackend(workspace(), r.run).setParent('bw-1', 'bw-0');
      assert.deepStrictEqual(r.calls[0].args, ['update', 'bw-1', '--parent=bw-0', '--json']);
      assert.deepStrictEqual(r.calls[1].args, ['show', 'bw-1', '--json']);
    });

    test('setParent clears the parent with --parent= and checks it is gone on show', async () => {
      const r = recorder(issueResult({ parent: undefined }));
      await new BdBackend(workspace(), r.run).setParent('bw-1', undefined);
      assert.deepStrictEqual(r.calls[0].args, ['update', 'bw-1', '--parent=', '--json']);
    });

    test('setParent is bad-output when the show read-back still carries the old parent (bd update --parent does not echo it)', async () => {
      const r = recorder(issueResult({ parent: 'bw-5' }));
      await assert.rejects(new BdBackend(workspace(), r.run).setParent('bw-1', 'bw-0'), (e: BackendError) => e.kind === 'bad-output');
    });

    test('addDependency runs bd dep add --type and checks the edge read back via a fresh show', async () => {
      const r = recorder(issueResult({ dependencies: [{ depends_on_id: 'bw-0', type: 'blocks' }] }));
      await new BdBackend(workspace(), r.run).addDependency('bw-1', 'bw-0', 'blocks');
      assert.deepStrictEqual(r.calls[0].args, ['dep', 'add', 'bw-1', 'bw-0', '--type', 'blocks', '--json']);
      assert.deepStrictEqual(r.calls[1].args, ['show', 'bw-1', '--json']);
    });

    test('addDependency is bad-output when the edge is missing from the show read-back', async () => {
      const r = recorder(issueResult({ dependencies: [] }));
      await assert.rejects(new BdBackend(workspace(), r.run).addDependency('bw-1', 'bw-0', 'blocks'), (e: BackendError) => e.kind === 'bad-output');
    });

    test("addDependency surfaces bd's own cycle/duplicate-type refusal verbatim (its {error} is on stdout, not stderr), not the generic exit-code message", async () => {
      const run: BdRunner = async () => {
        throw Object.assign(new Error('Command failed: bd dep add'), { stdout: JSON.stringify({ error: 'adding dependency would create a cycle' }), stderr: '' });
      };
      await assert.rejects(
        new BdBackend(workspace(), run).addDependency('bw-1', 'bw-0', 'blocks'),
        (e: BackendError) => e.kind === 'command-failed' && e.message === 'adding dependency would create a cycle',
      );
    });

    test('removeDependency runs bd dep remove and checks the edge is gone on show', async () => {
      const r = recorder(issueResult({ dependencies: [] }));
      await new BdBackend(workspace(), r.run).removeDependency('bw-1', 'bw-0');
      assert.deepStrictEqual(r.calls[0].args, ['dep', 'remove', 'bw-1', 'bw-0', '--json']);
      assert.deepStrictEqual(r.calls[1].args, ['show', 'bw-1', '--json']);
    });

    test('removeDependency is bad-output when the edge is still there on the show read-back', async () => {
      const r = recorder(issueResult({ dependencies: [{ depends_on_id: 'bw-0', type: 'blocks' }] }));
      await assert.rejects(new BdBackend(workspace(), r.run).removeDependency('bw-1', 'bw-0'), (e: BackendError) => e.kind === 'bad-output');
    });

    test('close sends the reason on stdin, never on the command line', async () => {
      const r = recorder(issueResult({ status: 'closed', close_reason: 'a "b" & %PATH%', metadata: {} }));
      await new BdBackend(workspace(), r.run).close('bw-1', 'a "b" & %PATH%');
      assert.deepStrictEqual(r.calls[0].args, ['close', 'bw-1', '--reason-file', '-', '--json']);
      assert.strictEqual(r.calls[0].stdin, 'a "b" & %PATH%');
    });

    test('close is bad-output when the issue did not end up closed', async () => {
      const r = recorder(issueResult({ status: 'open' }));
      await assert.rejects(new BdBackend(workspace(), r.run).close('bw-1', 'why'), (e: BackendError) => e.kind === 'bad-output');
    });

    test('close clears claude_session_id once the close lands, since bd close never does (bw-caxe)', async () => {
      const calls: string[][] = [];
      const run: BdRunner = async (args) => {
        calls.push(args);
        return {
          stdout: args[0] === 'close'
            ? issueResult({ status: 'closed', metadata: { claude_session_id: 'sess-1' } })
            : issueResult({ status: 'closed', metadata: {} }),
        };
      };
      await new BdBackend(workspace(), run).close('bw-1', 'done');
      assert.deepStrictEqual(calls, [
        ['close', 'bw-1', '--reason-file', '-', '--json'],
        ['update', 'bw-1', '--unset-metadata', 'claude_session_id', '--json'],
      ]);
    });

    test('close makes no follow-up call when the closed issue carries no claude_session_id', async () => {
      const calls: string[][] = [];
      const run: BdRunner = async (args) => {
        calls.push(args);
        return { stdout: issueResult({ status: 'closed', metadata: {} }) };
      };
      await new BdBackend(workspace(), run).close('bw-1', 'done');
      assert.strictEqual(calls.length, 1, 'nothing to clear -- no --unset-metadata call');
    });

    test('close surfaces bad-output if clearing claude_session_id does not read back cleared', async () => {
      const run: BdRunner = async (args) =>
        args[0] === 'close'
          ? { stdout: issueResult({ status: 'closed', metadata: { claude_session_id: 'sess-1' } }) }
          : { stdout: issueResult({ status: 'closed', metadata: { claude_session_id: 'sess-1' } }) };
      await assert.rejects(new BdBackend(workspace(), run).close('bw-1', 'done'), (e: BackendError) => e.kind === 'bad-output');
    });

    test('close strips stale dispatch-* labels once the close lands, since bd close never does either (bw-smgf)', async () => {
      const calls: string[][] = [];
      const run: BdRunner = async (args) => {
        calls.push(args);
        if (args[0] === 'close') {
          return { stdout: issueResult({ status: 'closed', metadata: {}, labels: ['dispatch-running', 'dispatch-cleanup-pending', 'team-x'] }) };
        }
        return { stdout: JSON.stringify([{ issue_id: 'bw-1', label: args[3], status: 'removed' }]) };
      };
      await new BdBackend(workspace(), run).close('bw-1', 'done');
      assert.deepStrictEqual(calls, [
        ['close', 'bw-1', '--reason-file', '-', '--json'],
        ['label', 'remove', 'bw-1', 'dispatch-running', '--json'],
      ]);
    });

    test('close makes no label-remove call when the closed issue carries no stale dispatch-* label', async () => {
      const calls: string[][] = [];
      const run: BdRunner = async (args) => {
        calls.push(args);
        return { stdout: issueResult({ status: 'closed', metadata: {}, labels: ['dispatch-cleanup-pending', 'team-x'] }) };
      };
      await new BdBackend(workspace(), run).close('bw-1', 'done');
      assert.strictEqual(calls.length, 1, 'nothing stale to strip -- no label remove call, and dispatch-cleanup-pending survives');
    });

    test('appendNotes sends the text on stdin and checks the notes read back end with it', async () => {
      const text = 'Use port "8080" & keep %PATH%';
      // `bd note --json` emits a bare object, not the one-element array `bd update --json` does.
      const r = recorder(JSON.stringify({ ...rawIssue, notes: `earlier
${text}` }));
      await new BdBackend(workspace(), r.run).appendNotes('bw-1', text);
      assert.deepStrictEqual(r.calls[0].args, ['note', 'bw-1', '--stdin', '--json']);
      assert.strictEqual(r.calls[0].stdin, text);
    });

    test('appendNotes is bad-output when the notes read back do not end with the text', async () => {
      const r = recorder(JSON.stringify({ ...rawIssue, notes: 'something else' }));
      await assert.rejects(new BdBackend(workspace(), r.run).appendNotes('bw-1', 'answer'), (e: BackendError) => e.kind === 'bad-output');
    });

    suite('updateText (bw-yzwf.1)', () => {
      const FIELDS = [
        ['title', '--title', 'title'],
        ['description', '--description', 'description'],
        ['acceptanceCriteria', '--acceptance', 'acceptance_criteria'],
        ['design', '--design', 'design'],
        ['notes', '--notes', 'notes'],
      ] as const;

      /**
       * `bd edit`'s own success output is plain text, not JSON (updateText never parses it); `show`
       * answers with `showResult`. The edit call's `BW_EDIT_SOURCE` file is read here, while it still
       * exists: `updateText` removes its temp dir in a `finally` before a test can look at it.
       */
      function editRecorder(showResult: string) {
        const calls: { args: string[]; env?: Record<string, string>; sourceFileContent?: string }[] = [];
        const run: BdRunner = async (args, _cwd, _stdin, env) => {
          const sourceFileContent = args[0] === 'edit' && env?.BW_EDIT_SOURCE ? fs.readFileSync(env.BW_EDIT_SOURCE, 'utf8') : undefined;
          calls.push({ args, env, sourceFileContent });
          return { stdout: args[0] === 'show' ? showResult : '' };
        };
        return { calls, run };
      }

      for (const [field, flag, prop] of FIELDS) {
        test(`${field}: runs bd edit ${flag}, carries the value only in a temp file, never in args or on the echoed command line`, async () => {
          const value = 'tricky " & | ^ % ! < > ; $() ` --flag\r\nline2\nline3 é 日本 😀';
          const r = editRecorder(issueResult({ [prop]: value }));
          await new BdBackend(workspace(), r.run).updateText('bw-1', field, value);
          const editCall = r.calls.find((c) => c.args[0] === 'edit');
          assert.deepStrictEqual(editCall?.args, ['edit', 'bw-1', flag]);
          assert.ok(!r.calls.some((c) => c.args.some((a) => a.includes(value))), 'the value never reaches any call\'s args');
          assert.ok(editCall?.env?.BW_EDIT_SOURCE, 'BW_EDIT_SOURCE is set on the edit call\'s env, not its args');
          assert.strictEqual(editCall?.sourceFileContent, value);
          assert.ok(editCall?.env?.EDITOR?.startsWith('node '), 'EDITOR names the helper script via node');
          assert.ok(!fs.existsSync(path.dirname(editCall?.env?.BW_EDIT_SOURCE as string)), 'the temp dir is removed afterwards');
        });
      }

      test('an empty value round-trips for every field but title', async () => {
        for (const [field, flag, prop] of FIELDS.filter(([f]) => f !== 'title')) {
          const r = editRecorder(issueResult({ [prop]: undefined }));
          await assert.doesNotReject(new BdBackend(workspace(), r.run).updateText('bw-1', field, ''), `${field}: an absent read-back confirms an empty value`);
          const editCall = r.calls.find((c) => c.args[0] === 'edit');
          assert.deepStrictEqual(editCall?.args, ['edit', 'bw-1', flag], `${field}: ran bd edit ${flag}`);
          assert.strictEqual(editCall?.sourceFileContent, '', `${field}: the temp file carried the empty value`);
        }
      });

      test('rejects bad-output when the read-back disagrees', async () => {
        const r = editRecorder(issueResult({ notes: 'something else' }));
        await assert.rejects(new BdBackend(workspace(), r.run).updateText('bw-1', 'notes', 'expected'), (e: BackendError) => e.kind === 'bad-output');
      });

      test('a blank or whitespace-only title is refused before bd runs', async () => {
        const r = editRecorder(issueResult({}));
        await assert.rejects(new BdBackend(workspace(), r.run).updateText('bw-1', 'title', '   '), (e: BackendError) => e.kind === 'command-failed');
        assert.strictEqual(r.calls.length, 0);
      });

      test('an unknown id surfaces bd edit\'s own {error} JSON as command-failed', async () => {
        const run: BdRunner = async (args) => {
          assert.strictEqual(args[0], 'edit', 'show must not run after a failed edit');
          throw Object.assign(new Error('exit 1'), { code: 1, stdout: JSON.stringify({ error: 'resolving bw-9: no issue found matching "bw-9"' }) });
        };
        await assert.rejects(
          new BdBackend(workspace(), run).updateText('bw-9', 'notes', 'x'),
          (e: BackendError) => e.kind === 'command-failed' && e.message.includes('no issue found'),
        );
      });

      test('rejects with no-workspace without running bd', async () => {
        const r = editRecorder(issueResult({}));
        const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-bare-'));
        await assert.rejects(new BdBackend(bare, r.run).updateText('bw-1', 'notes', 'x'), (e: BackendError) => e.kind === 'no-workspace');
        assert.strictEqual(r.calls.length, 0);
      });

      test('a shell-significant id is rejected before bd runs', async () => {
        const r = editRecorder(issueResult({}));
        await assert.rejects(new BdBackend(workspace(), r.run).updateText('bw-1 & calc', 'notes', 'x'), (e: BackendError) => e.kind === 'command-failed');
        assert.strictEqual(r.calls.length, 0);
      });
    });

    test('addComment sends the text on stdin via bd comments add -f - and checks the echo carries it (bw-vayz.1)', async () => {
      const text = 'bw-event {"v":1} & %PATH%';
      const r = recorder(JSON.stringify({ id: 'c1', issue_id: 'bw-1', text }));
      await new BdBackend(workspace(), r.run).addComment('bw-1', text);
      assert.deepStrictEqual(r.calls[0].args, ['comments', 'add', 'bw-1', '-f', '-', '--json']);
      assert.strictEqual(r.calls[0].stdin, text);
      await assert.rejects(new BdBackend(workspace(), recorder(JSON.stringify({ text: 'other' })).run).addComment('bw-1', text), (e: BackendError) => e.kind === 'bad-output');
    });

    test('comments runs bd comments <id> --json and maps each row (bw-vayz.1)', async () => {
      const r = recorder(JSON.stringify([{ id: 'c1', issue_id: 'bw-1', author: 'me', text: 'one', created_at: '2026-10-11T19:48:38Z' }, { text: 'two' }]));
      const got = await new BdBackend(workspace(), r.run).comments('bw-1');
      assert.deepStrictEqual(r.calls[0].args, ['comments', 'bw-1', '--json']);
      assert.deepStrictEqual(got, [{ id: 'c1', author: 'me', text: 'one', createdAt: '2026-10-11T19:48:38Z' }, { text: 'two' }]);
    });

    test('bd exiting 0 with [] (unknown id) is command-failed', async () => {
      const r = recorder('[]');
      await assert.rejects(new BdBackend(workspace(), r.run).setStatus('bw-9', 'open'), (e: BackendError) => e.kind === 'command-failed');
    });

    test('write rejects with no-workspace without running bd', async () => {
      const r = recorder('[]');
      const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-bare-'));
      await assert.rejects(new BdBackend(bare, r.run).addLabel('bw-1', 'x'), (e: BackendError) => e.kind === 'no-workspace');
      assert.strictEqual(r.calls.length, 0);
    });

    test('write maps ENOENT to bd-missing and non-zero exit to command-failed with stderr', async () => {
      const missing: BdRunner = async () => {
        throw Object.assign(new Error('spawn bd ENOENT'), { code: 'ENOENT' });
      };
      await assert.rejects(new BdBackend(workspace(), missing).setStatus('bw-1', 'open'), (e: BackendError) => e.kind === 'bd-missing');
      const failing: BdRunner = async () => {
        throw Object.assign(new Error('exit 1'), { code: 1, stderr: 'invalid status' });
      };
      await assert.rejects(
        new BdBackend(workspace(), failing).setStatus('bw-1', 'bogus'),
        (e: BackendError) => e.kind === 'command-failed' && e.message.includes('invalid status'),
      );
    });

    test('shell-significant ids, labels, keys, values and statuses are rejected before bd runs', async () => {
      const r = recorder('[]');
      const b = new BdBackend(workspace(), r.run);
      const bad = (p: Promise<void>) => assert.rejects(p, (e: BackendError) => e.kind === 'command-failed');
      await bad(b.addLabel('bw-1 & calc', 'x'));
      await bad(b.addLabel('bw-1', 'x & calc'));
      await bad(b.removeLabel('bw-1', '-rf'));
      await bad(b.setMetadata('bw-1', 'k y', 'v'));
      await bad(b.unsetMetadata('bw-1', 'k y'));
      await bad(b.setStatus('bw-1', 'open & calc'));
      await bad(b.close('bw-1 & calc', 'r'));
      assert.strictEqual(r.calls.length, 0);
    });
  });

  suite('storage profile wiring (bw-srza)', () => {
    test('the env provider\'s result reaches the runner as its fourth argument, on reads and writes', async () => {
      const seen: (Record<string, string> | undefined)[] = [];
      const run: BdRunner = async (args, _cwd, _stdin, env) => {
        seen.push(env);
        return { stdout: args[0] === 'list' ? '[]' : JSON.stringify([{ ...rawIssue, status: 'blocked' }]) };
      };
      const b = new BdBackend(workspace(), run, async () => ({ BEADS_DOLT_PASSWORD: 'pw' }));
      await b.list();
      await b.setStatus('bw-1', 'blocked');
      assert.deepStrictEqual(seen, [{ BEADS_DOLT_PASSWORD: 'pw' }, { BEADS_DOLT_PASSWORD: 'pw' }]);
    });

    test('without a provider the runner gets no env', async () => {
      let env: unknown = 'unset';
      const run: BdRunner = async (_a, _c, _s, e) => {
        env = e;
        return { stdout: '[]' };
      };
      await new BdBackend(workspace(), run).list();
      assert.strictEqual(env, undefined);
    });

    const failing = (stderr: string): BdRunner => async () => {
      throw Object.assign(new Error('exit 1'), { code: 1, stderr });
    };
    const kinds: [string, string][] = [
      ["Error 1045 (28000): Access denied for user 'u'", 'access-denied'],
      ['x509: certificate signed by unknown authority', 'tls'],
      ['Dolt server unreachable at 127.0.0.1:3308', 'unreachable'],
      ['database "hd" not found on Dolt server at 127.0.0.1:3308', 'database-not-found'],
      ['PROJECT IDENTITY MISMATCH — refusing to connect', 'identity-mismatch'],
    ];
    for (const [stderr, kind] of kinds) {
      test(`a read failing with "${stderr.slice(0, 30)}…" is ${kind}, message keeps bd's text (identity-mismatch has its own, bw-qscg)`, async () => {
        await assert.rejects(
          new BdBackend(workspace(), failing(stderr)).list(),
          (e: BackendError) => e.kind === kind && (kind === 'identity-mismatch' || e.message.includes(stderr)),
        );
      });
    }

    test('a write failing with access denied is access-denied too', async () => {
      await assert.rejects(
        new BdBackend(workspace(), failing('Access denied for user')).setStatus('bw-1', 'open'),
        (e: BackendError) => e.kind === 'access-denied',
      );
    });
  });

  test('rejects with bd-missing when the Windows shell reports command not found (9009)', async () => {
    const runner: BdRunner = async () => {
      throw Object.assign(new Error('exit 9009'), { code: 9009 });
    };
    await assert.rejects(new BdBackend(workspace(), runner).list(), (e: BackendError) => e.kind === 'bd-missing');
  });
});
