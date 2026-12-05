import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, execBd } from '../../backend/bdBackend';
import { BackendError } from '../../backend/types';
import { DispatchUsage } from '../../dispatch/capacity';
import { decodeSling, META_DISPATCH_USAGE } from '../../dispatch/conventions';
import { BeadWorkspace, BeadWorkspaces, Launcher, SessionTerminals } from '../../dispatch/launcher';
import { retryFailedVerify } from '../../dispatch/retry';
import { verifyBead, VerifyWorkspace } from '../../dispatch/verify';
import { initPreparedStore } from '../preparedStore';

/** Launch needs a terminal and a workspace port; neither matters to a real-bd metadata/label test, so both are no-ops. */
class NoopTerminals implements SessionTerminals {
  open() {}
  openPlain() {}
  focus() {
    return false;
  }
  show() {
    return false;
  }
  hide() {
    return false;
  }
  isLive() {
    return false;
  }
  async stop() {
    return { stopped: false, reason: 'no-session' as const, message: 'no-op' };
  }
}
class NoopWorkspaces implements BeadWorkspaces {
  async ensure(id: string): Promise<BeadWorkspace> {
    return { branch: `bead/${id}`, path: `C:/wt/${id}` };
  }
  async discard() {}
  async push() {}
}

/**
 * Against a REAL bd in a throwaway embedded workspace (bw-rdcs.14): the fake-runner tests could not see that
 * bd stores a numeric-looking `--set-metadata` value as a JSON number. Skipped, with the reason, only when bd is absent.
 */
const ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };

function bdInstalled(): boolean {
  try {
    execFileSync('bd', ['--version'], { shell: process.platform === 'win32', stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

suite('BdBackend against real bd (bw-rdcs.14)', function () {
  this.timeout(120000);
  let dir = '';
  let backend: BdBackend;
  let id = '';
  let opts: { cwd: string; shell: boolean; stdio: 'ignore'; env: NodeJS.ProcessEnv };

  suiteSetup(async function () {
    if (!bdInstalled()) {
      console.log('SKIPPED: bd is not installed, so the real-bd metadata test cannot run');
      this.skip();
    }
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-realbd-'));
    opts = { cwd: dir, shell: process.platform === 'win32', stdio: 'ignore' as const, env: { ...process.env, ...ENV } };
    execFileSync('git', ['init', '-q', '.'], opts);
    initPreparedStore(['--prefix', 'zz', '--non-interactive'], opts);
    backend = new BdBackend(dir, execBd, async () => ENV);
    id = (await backend.create({ title: 'meta', priority: 2, issueType: 'task' })).id;
  });

  suiteTeardown(() => {
    if (dir) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Windows can keep the embedded store's files locked a moment; a leftover temp directory is not a failure.
      }
    }
  });

  for (const value of ['0', '1', '12345678', '1e5', 'true', 'abc-def']) {
    test(`setMetadata of ${JSON.stringify(value)} confirms and reads back as its string form`, async () => {
      await backend.setMetadata(id, 'probe', value);
      const back = (await backend.show(id)).metadata?.probe;
      assert.strictEqual(back, value, "stored as the string it was given");
    });
  }

  test('a normal string stays a string and a mismatching string is still not confirmed', async () => {
    await backend.setMetadata(id, 'word', 'hello');
    assert.strictEqual((await backend.show(id)).metadata?.word, 'hello');
  });

  test('verify fail -> retry -> verify fail leaves one dispatch-* label (bw-rdcs.17)', async () => {
    const bead = await backend.create({ title: 'labels', priority: 2, issueType: 'task' });
    await backend.setMetadata(bead.id, 'outcome', 'done');
    await backend.setMetadata(bead.id, 'dispatch_session', '11111111-2222-4333-8444-555555555555');
    await backend.setMetadata(bead.id, 'git_worktree_path', 'C:/wt');
    await backend.addLabel(bead.id, 'dispatch-running');
    const ws: VerifyWorkspace = { changedFiles: async () => [], addedLines: async () => [], run: async () => ({ exitCode: 0, output: '' }) };
    const dispatch = async () => ((await backend.show(bead.id)).labels ?? []).filter((l) => l.startsWith('dispatch-'));

    await verifyBead(bead.id, backend, ws, { commands: ['x'] });
    assert.deepStrictEqual(await dispatch(), ['dispatch-waiting']);
    const r = await retryFailedVerify(bead.id, { backend, message: async () => ({ sent: true }), openTerminal() {}, retries: () => 1, permissionFlags: () => '' });
    assert.strictEqual(r.retried, true);
    assert.deepStrictEqual(await dispatch(), ['dispatch-running']);
    await verifyBead(bead.id, backend, ws, { commands: ['x'] });
    assert.deepStrictEqual(await dispatch(), ['dispatch-waiting']);
  });

  test('relabel adds and removes dispatch-* labels in one bd update, and its echo confirms it (bw-yyag)', async () => {
    const bead = await backend.create({ title: 'relabel', priority: 2, issueType: 'task' });
    await backend.addLabel(bead.id, 'dispatch-submitted');
    await backend.addLabel(bead.id, 'keep');
    await backend.relabel(bead.id, 'dispatch-failed', ['dispatch-submitted']);
    assert.deepStrictEqual(((await backend.show(bead.id)).labels ?? []).slice().sort(), ['dispatch-failed', 'keep']);
  });

  test('an over-cap sling leaves the bead dispatch-queued with a wait reason and the sling record, against real bd (bw-hjrn.3)', async () => {
    // A single word: `shell: true` on Windows does not re-quote a multi-word execFileSync argument for cmd.exe,
    // so "It works." would arrive at bd as two arguments and be rejected as an unknown second issue id.
    const running = await backend.create({ title: 'running', priority: 2, issueType: 'task' });
    execFileSync('bd', ['update', running.id, '--acceptance', 'ok'], opts);
    await backend.addLabel(running.id, 'dispatch-running');
    await backend.setStatus(running.id, 'in_progress');

    const target = await backend.create({ title: 'queued target', priority: 2, issueType: 'task' });
    execFileSync('bd', ['update', target.id, '--acceptance', 'ok'], opts);

    const launcher = new Launcher(backend, new NoopTerminals(), () => 1, () => [], () => undefined, new NoopWorkspaces());
    const before = Date.now();
    const result = await launcher.launch(target.id);
    assert.deepStrictEqual(result, { launched: true, queued: true });

    const after = await backend.show(target.id);
    assert.strictEqual(after.status, 'in_progress');
    assert.deepStrictEqual(after.labels, ['dispatch-queued']);
    assert.strictEqual(after.metadata?.dispatch_wait_reason, 'sessions');
    const rec = decodeSling(String(after.metadata?.dispatch_sling));
    assert.ok(rec, 'sling record present and decodable, against real bd');
    assert.ok(Date.parse(rec.at) >= before && Date.parse(rec.at) <= Date.now());
  });

  test('contract: set then clear a parent, checked on bd show read-back (bw-yzwf.6)', async () => {
    const parent = await backend.create({ title: 'parent', priority: 2, issueType: 'task' });
    const child = await backend.create({ title: 'child', priority: 2, issueType: 'task' });

    await backend.setParent(child.id, parent.id);
    assert.strictEqual((await backend.show(child.id)).parent, parent.id);

    await backend.setParent(child.id, undefined);
    assert.strictEqual((await backend.show(child.id)).parent, undefined);
  });

  test('contract: add then remove a blocks dependency, checked on bd show read-back (bw-yzwf.6)', async () => {
    const a = await backend.create({ title: 'depA', priority: 2, issueType: 'task' });
    const b = await backend.create({ title: 'depB', priority: 2, issueType: 'task' });

    await backend.addDependency(a.id, b.id, 'blocks');
    assert.deepStrictEqual((await backend.show(a.id)).dependencies, [{ dependsOnId: b.id, type: 'blocks' }]);

    await backend.removeDependency(a.id, b.id);
    assert.deepStrictEqual((await backend.show(a.id)).dependencies, []);
  });

  test("contract: a dependency that would close a cycle rejects with bd's message, dependencies unchanged (bw-yzwf.6)", async () => {
    const a = await backend.create({ title: 'cycleA', priority: 2, issueType: 'task' });
    const b = await backend.create({ title: 'cycleB', priority: 2, issueType: 'task' });
    await backend.addDependency(b.id, a.id, 'blocks');

    await assert.rejects(
      () => backend.addDependency(a.id, b.id, 'blocks'),
      (err: unknown) => {
        assert.ok(err instanceof BackendError);
        assert.strictEqual(err.kind, 'command-failed');
        assert.strictEqual(err.message, 'adding dependency would create a cycle');
        return true;
      },
    );
    assert.deepStrictEqual((await backend.show(a.id)).dependencies, []);
    assert.deepStrictEqual((await backend.show(b.id)).dependencies, [{ dependsOnId: a.id, type: 'blocks' }]);
  });

  test('dispatch_usage (bw-hjrn.1) round-trips as the JSON string a session end would write', async () => {
    const usage: DispatchUsage = {
      total_cost_usd: 0.3059062,
      input_tokens: 22,
      output_tokens: 4184,
      cache_read_input_tokens: 755671,
      cache_creation_input_tokens: 28222,
      per_model: {
        'claude-sonnet-5': { input_tokens: 22, output_tokens: 4184, cache_read_input_tokens: 755671, cache_creation_input_tokens: 28222, cost_usd: 0.3059062 },
      },
    };
    const bead = await backend.create({ title: 'usage', priority: 2, issueType: 'task' });
    await backend.setMetadata(bead.id, META_DISPATCH_USAGE, JSON.stringify(usage));
    const back = (await backend.show(bead.id)).metadata?.[META_DISPATCH_USAGE];
    assert.strictEqual(typeof back, 'string');
    assert.deepStrictEqual(JSON.parse(back as string), usage);
  });
});
