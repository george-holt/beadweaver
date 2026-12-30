import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { startHostCollector, type HostCollectorOptions } from '../../../metrics/hostCollector';

suite('host collector (bw-erfe)', () => {
  let workspace: string;
  let runs: { dir: string; signal: AbortSignal }[];

  setup(() => {
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-host-ws-'));
    fs.mkdirSync(path.join(workspace, 'scripts', 'metrics'), { recursive: true });
    fs.writeFileSync(path.join(workspace, 'scripts', 'metrics', 'host.js'), '');
    runs = [];
  });
  teardown(() => fs.rmSync(workspace, { recursive: true, force: true }));

  const start = (over: Partial<HostCollectorOptions> = {}) =>
    startHostCollector({
      enabled: true,
      platform: 'win32',
      workspace,
      home: 'H',
      onError: () => undefined,
      keepCollecting: async (o) => void runs.push(o),
      ...over,
    });

  test('collects into the home while the extension runs, and stops on dispose', () => {
    const running = start();
    assert.strictEqual(runs.length, 1);
    assert.strictEqual(runs[0].dir, path.join('H', 'metrics', 'host'));
    assert.strictEqual(runs[0].signal.aborted, false);
    running.dispose();
    assert.strictEqual(runs[0].signal.aborted, true);
  });

  test('does nothing outside production, off Windows, without a folder, or in a repo with no host report', () => {
    start({ enabled: false });
    start({ platform: 'linux' });
    start({ workspace: undefined });
    start({ workspace: path.join(workspace, 'elsewhere') });
    assert.strictEqual(runs.length, 0);
  });
});
