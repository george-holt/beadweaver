import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { MIRRORED_DIRS, resolveHandoffScript } from '../../dispatch/stableScripts';

// bw-czub AC2: a session launched under extension version N can still run its handoff and phase scripts after N is deleted.

const repo = path.resolve(__dirname, '../../../');

suite('the staged handoff script runs after the extension version that staged it is gone (bw-czub)', () => {
  test('handoff.js and phase.js start from the stable path once the versioned directory is deleted', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-czub-run-'));
    try {
      const v1 = path.join(root, 'george-holt.beadweaver-1.0.1');
      for (const dir of MIRRORED_DIRS) {
        fs.mkdirSync(path.join(v1, dir), { recursive: true });
        for (const f of fs.readdirSync(path.join(repo, dir)).filter((n) => n.endsWith('.js'))) {
          fs.copyFileSync(path.join(repo, dir, f), path.join(v1, dir, f));
        }
      }
      const script = resolveHandoffScript(v1, path.join(root, 'storage', 'dispatch-scripts'));
      assert.ok(script && !script.includes('beadweaver-1.0.1'), String(script));
      fs.rmSync(v1, { recursive: true, force: true });
      const handoff = spawnSync(process.execPath, [script!], { encoding: 'utf8' });
      assert.doesNotMatch(handoff.stderr, /Cannot find module/, handoff.stderr);
      const phase = spawnSync(process.execPath, [script!.replace(/handoff\.js$/, 'phase.js')], { encoding: 'utf8' });
      assert.strictEqual(phase.status, 1);
      assert.match(phase.stderr, /missing <id>/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
