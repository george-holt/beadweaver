import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, execBd } from '../../backend/bdBackend';
import { backendContract } from './backend.contract';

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

backendContract('real bd adapter', (ctx) => {
  if (!bdInstalled()) {
    console.log('SKIPPED: bd is not installed, so the real-bd backend contract cannot run');
    ctx.skip();
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-backend-contract-'));
  const opts = { cwd: dir, shell: process.platform === 'win32', stdio: 'ignore' as const, env: { ...process.env, ...ENV } };
  execFileSync('git', ['init', '-q', '.'], opts);
  execFileSync('bd', ['init', '--prefix', 'zz', '--non-interactive'], opts);
  const backend = new BdBackend(dir, execBd, async () => ENV);
  return {
    backend,
    dispose: () => {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Windows can keep the embedded store's files locked a moment; a leftover temp directory is not a failure.
      }
    },
  };
});
