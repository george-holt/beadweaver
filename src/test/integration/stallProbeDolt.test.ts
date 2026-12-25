import * as assert from 'assert';
import { execFileSync, spawn } from 'child_process';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { probeDolt } from '../../metrics/stallProbes';

/** The stall probe speaks Dolt's wire protocol by hand (bw-gsgx), so it is checked against a real `dolt sql-server`. */
suite('stall probe against a real dolt sql-server (bw-gsgx)', () => {
  test('gets SELECT 1 answered', async function () {
    this.timeout(60_000);
    try {
      execFileSync('dolt', ['version'], { stdio: 'ignore' });
    } catch {
      this.skip();
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-stalldolt-'));
    const data = path.join(dir, 'data');
    fs.mkdirSync(data);
    const free = net.createServer();
    await new Promise<void>((r) => free.listen(0, '127.0.0.1', r));
    const { port } = free.address() as net.AddressInfo;
    await new Promise<void>((r) => free.close(() => r()));
    // Its own HOME, so the server never reads or writes the user's dolt configuration.
    const server = spawn('dolt', ['sql-server', '-H', '127.0.0.1', '-P', String(port)], { cwd: data, env: { ...process.env, HOME: dir, USERPROFILE: dir, DOLT_ROOT_PATH: dir }, stdio: 'ignore' });
    try {
      let result = await probeDolt({ host: '127.0.0.1', port, user: 'root' });
      for (let i = 0; i < 100 && 'error' in result && result.error; i++) {
        await new Promise((r) => setTimeout(r, 200));
        result = await probeDolt({ host: '127.0.0.1', port, user: 'root' });
      }
      assert.ok('ms' in result && result.error === undefined && result.refused === undefined, JSON.stringify(result));
    } finally {
      const gone = server.exitCode === null ? new Promise((r) => server.once('exit', r)) : Promise.resolve();
      server.kill();
      await gone;
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });
});
