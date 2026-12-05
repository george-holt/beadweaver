import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, execBd } from '../../backend/bdBackend';
import { DispatchStore } from '../../dispatch/store';
import { configureTrace, TraceEvent } from '../../metrics/trace';
import { PaintChannel } from '../../metrics/paintTrace';
import { renderIssuesList } from '../../views/issuesListHtml';
import { initPreparedStore } from '../preparedStore';

// Real bd: integration tier only (the unit tier selects *.fake.test.js from this folder; see suite/index.ts).
const ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };

function bdInstalled(): boolean {
  try {
    execFileSync('bd', ['--version'], { shell: process.platform === 'win32', stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * bw-dkuz AC1: a real refresh over a real bd workspace, traced to a file, leaves a loadable trace with the
 * refresh's trigger, each bd call (args and duration) and the state-derivation spans. Set `BW_TRACE_KEEP` to a
 * path to keep a copy of the trace (the capture recipe in docs/design/runtime-performance.md).
 */
suite('Trace: a real refresh over real bd (bw-dkuz)', function () {
  this.timeout(120000);
  teardown(() => configureTrace(undefined));

  test('the trace file shows the trigger, each bd call and the derivation spans', async function () {
    if (!bdInstalled()) {
      this.skip();
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-trace-real-'));
    const opts = { cwd: dir, shell: process.platform === 'win32', stdio: 'ignore' as const, env: { ...process.env, ...ENV } };
    try {
      execFileSync('git', ['init', '-q', '.'], opts);
      initPreparedStore(['--prefix', 'zz', '--non-interactive'], opts);
      const backend = new BdBackend(dir, execBd, async () => ENV);
      await backend.create({ title: 'trace probe', priority: 2, issueType: 'task' });

      const file = path.join(dir, 'trace.json');
      configureTrace(file);
      const store = new DispatchStore(
        { get: () => backend.list(), onDidChange: () => ({ dispose: () => undefined }) },
        { liveSessions: () => [], onDidChange: () => undefined },
        () => ({ rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 }),
      );
      await store.refresh('test: file watch');
      // The view half (bw-tqzp): build the issues page from the same read through a channel over a host that
      // never acks, standing in for a panel; no real webview paints in this tier, so its paint span ends unfinished.
      const issues = await backend.list();
      const host = {
        webview: { html: '', postMessage: async () => true, onDidReceiveMessage: () => ({ dispose: () => undefined }) },
        onDidDispose: () => ({ dispose: () => undefined }),
      };
      const channel = new PaintChannel('issuesList', host);
      channel.setHtml(() => renderIssuesList({ kind: 'issues', issues }, 'nonce', Date.now()));
      channel.dispose();
      configureTrace(undefined);

      const events = JSON.parse(`${fs.readFileSync(file, 'utf8').replace(/,\s*$/, '')}]`) as TraceEvent[];
      const refresh = events.find((e) => e.name === 'refresh' && e.ph === 'b');
      assert.deepStrictEqual(refresh?.args, { trigger: 'test: file watch' });
      const bdBegin = events.filter((e) => e.cat === 'bd' && e.ph === 'b');
      assert.ok(bdBegin.length >= 1, 'at least one bd call is traced');
      assert.ok(Array.isArray((bdBegin[0].args as { args: unknown }).args), 'the bd call carries its args');
      const bdEnd = events.find((e) => e.cat === 'bd' && e.ph === 'e' && e.id === bdBegin[0].id);
      assert.ok(bdEnd && bdEnd.ts >= bdBegin[0].ts, 'the bd call ends after it begins');
      assert.ok(events.some((e) => e.name === 'deriveDispatch' && e.ph === 'X'), 'deriveDispatch is traced');
      assert.ok(events.some((e) => e.name === 'derivePlanning' && e.ph === 'X'), 'derivePlanning is traced');
      assert.ok(events.some((e) => e.name === 'build issuesList' && e.cat === 'view' && e.ph === 'X'), 'the page build is traced');
      const paintEnd = events.find((e) => e.cat === 'paint' && e.ph === 'e');
      assert.strictEqual(paintEnd?.args?.unfinished, true, 'a paint that never acked is marked unfinished');
      if (process.env.BW_TRACE_KEEP) {
        fs.copyFileSync(file, process.env.BW_TRACE_KEEP);
      }
    } finally {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Windows can keep the embedded store's files locked a moment; a leftover temp directory is not a failure.
      }
    }
  });
});
