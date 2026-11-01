import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CityConfig, CityNotConfiguredError, binDirOf, cityConfigFromSettings, CityStore, readSupervisorPort, supervisorUrl, wslArgs, WslRunner } from '../../../backend/cityStore';
import { BackendError } from '../../../backend/types';

const rawIssue = {
  id: 'ci-1',
  title: 'City bead',
  status: 'in_progress',
  priority: 1,
  issue_type: 'task',
  dependencies: [{ depends_on_id: 'ci-0', type: 'blocks' }],
};

function gcHome(supervisorToml: string | undefined): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gc-home-'));
  if (supervisorToml !== undefined) {
    fs.writeFileSync(path.join(dir, 'supervisor.toml'), supervisorToml);
  }
  return dir;
}

function fakeRunner(stdout: string, calls: string[][] = []): WslRunner {
  return async (args) => {
    calls.push(args);
    return { stdout };
  };
}

function failingRunner(err: unknown): WslRunner {
  return async () => {
    throw err;
  };
}

suite('CityStore: supervisor port from the city\'s own config', () => {
  test('reads [supervisor] port = N from <gcHome>/supervisor.toml', () => {
    assert.strictEqual(readSupervisorPort(gcHome('[supervisor]\nport = 37591\n')), 37591);
  });

  test('a second city with a different supervisor.toml resolves a different port -- never a fixed 8372', () => {
    const a = readSupervisorPort(gcHome('[supervisor]\nport = 40001\n'));
    const b = readSupervisorPort(gcHome('[supervisor]\nport = 40002\n'));
    assert.notStrictEqual(a, b);
    assert.strictEqual(a, 40001);
    assert.strictEqual(b, 40002);
  });

  test('missing supervisor.toml falls back to the machine default (8372), not a throw', () => {
    assert.strictEqual(readSupervisorPort(gcHome(undefined)), 8372);
  });

  test('supervisorUrl builds the loopback URL from the city\'s own config', () => {
    const config: CityConfig = { path: '/home/george/city1', gcHome: gcHome('[supervisor]\nport = 41234\n') };
    assert.strictEqual(supervisorUrl(config), 'http://127.0.0.1:41234');
  });
});

suite('wslArgs: wraps a city command so gc is found without being on wsl.exe -e\'s bare PATH (bw-fxdj)', () => {
  test('binDirOf swaps the city path\'s last segment for bin, the sibling scripts/gas/setup-city.sh installs into', () => {
    assert.strictEqual(binDirOf({ path: '/home/george/gas-ci-1/city', gcHome: '/irrelevant' }), '/home/george/gas-ci-1/bin');
  });

  test('wraps the real command in a bash -c PATH-exporting script, passing the bin dir, city path and command as argv -- never interpolated', () => {
    const config: CityConfig = { path: '/home/george/gas-ci-1/city', gcHome: '/irrelevant' };
    const args = wslArgs(config, ['gc', 'bd', 'list', '--json']);
    assert.deepStrictEqual(args, [
      '--cd',
      '/home/george/gas-ci-1/city',
      '-e',
      'bash',
      '-c',
      'export PATH="$1:$HOME/.local/bin:$PATH"; cd "$2" || exit 1; shift 2; exec "$@"',
      'bash',
      '/home/george/gas-ci-1/bin',
      '/home/george/gas-ci-1/city',
      'gc',
      'bd',
      'list',
      '--json',
    ]);
  });
});

suite('CityStore: status via an injectable fake runner (no real WSL needed)', () => {
  test('status() runs gc bd list --json inside the city via wsl.exe --cd, wrapped so gc is found on PATH (bw-fxdj), and parses the issues', async () => {
    const calls: string[][] = [];
    const config: CityConfig = { path: '/home/george/city1', gcHome: gcHome(undefined) };
    const store = new CityStore(config, fakeRunner(JSON.stringify([rawIssue]), calls));
    const issues = await store.status();
    assert.deepStrictEqual(calls[0], wslArgs(config, ['gc', 'bd', 'list', '--json']));
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].id, 'ci-1');
    assert.strictEqual(issues[0].status, 'in_progress');
    assert.deepStrictEqual(issues[0].dependencies, [{ dependsOnId: 'ci-0', type: 'blocks' }]);
  });

  test('status() carries estimated_minutes as estimatedMinutes; absent and 0 stay undefined (bw-jauv)', async () => {
    const config: CityConfig = { path: '/home/george/city1', gcHome: gcHome(undefined) };
    const raw = [{ ...rawIssue, id: 'a', estimated_minutes: 20 }, { ...rawIssue, id: 'b' }, { ...rawIssue, id: 'c', estimated_minutes: 0 }];
    const issues = await new CityStore(config, fakeRunner(JSON.stringify(raw))).status();
    assert.deepStrictEqual(issues.map((i) => i.estimatedMinutes), [20, undefined, undefined]);
  });

  test('status() rejects with bad-output when gc bd list does not emit JSON', async () => {
    const config: CityConfig = { path: '/home/george/city1', gcHome: gcHome(undefined) };
    const store = new CityStore(config, fakeRunner('not json'));
    await assert.rejects(store.status(), (e: BackendError) => e.kind === 'bad-output');
  });

  test('status() skips a stray non-JSON line before the JSON (gc bd list --json, bw-pfyt)', async () => {
    const config: CityConfig = { path: '/home/george/city1', gcHome: gcHome(undefined) };
    const stdout = 'gc bd: answering from the city store\n' + JSON.stringify([rawIssue]);
    const store = new CityStore(config, fakeRunner(stdout));
    const issues = await store.status();
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].id, 'ci-1');
  });

  test('status() parses an empty-array answer with no stray line', async () => {
    const config: CityConfig = { path: '/home/george/city1', gcHome: gcHome(undefined) };
    const store = new CityStore(config, fakeRunner('[]'));
    assert.deepStrictEqual(await store.status(), []);
  });

  test('status() rejects with bad-output when the stray line is followed by invalid JSON', async () => {
    const config: CityConfig = { path: '/home/george/city1', gcHome: gcHome(undefined) };
    const stdout = 'gc bd: answering from the city store\n[not valid json';
    const store = new CityStore(config, fakeRunner(stdout));
    await assert.rejects(store.status(), (e: BackendError) => e.kind === 'bad-output');
  });
});

suite('cityConfigFromSettings: CityConfig built from beadweaver.gasCity.* settings', () => {
  function reader(values: Record<string, unknown>): (key: string) => unknown {
    return (key) => values[key];
  }

  test('builds a CityConfig from the setting values, and its supervisor URL uses the fixture supervisor.toml port', () => {
    const home = gcHome('[supervisor]\nport = 40455\n');
    const config = cityConfigFromSettings(reader({ 'gasCity.path': '/home/george/gas-ci-1/city', 'gasCity.gcHome': home }));
    assert.deepStrictEqual(config, { path: '/home/george/gas-ci-1/city', gcHome: home });
    assert.strictEqual(supervisorUrl(config), 'http://127.0.0.1:40455');
  });

  test('both settings empty: throws CityNotConfiguredError naming beadweaver.gasCity.path', () => {
    assert.throws(
      () => cityConfigFromSettings(reader({})),
      (e: Error) => e instanceof CityNotConfiguredError && e.message.includes('beadweaver.gasCity.path'),
    );
  });

  test('path set but gcHome empty: throws CityNotConfiguredError naming beadweaver.gasCity.gcHome', () => {
    assert.throws(
      () => cityConfigFromSettings(reader({ 'gasCity.path': '/home/george/gas-ci-1/city', 'gasCity.gcHome': '   ' })),
      (e: Error) => e instanceof CityNotConfiguredError && e.message.includes('beadweaver.gasCity.gcHome'),
    );
  });

  test('gcHome points at a missing directory: throws CityNotConfiguredError naming beadweaver.gasCity.gcHome, not city-unreachable', () => {
    const missing = path.join(os.tmpdir(), 'bw-no-such-gc-home-' + Date.now());
    assert.throws(
      () => cityConfigFromSettings(reader({ 'gasCity.path': '/home/george/gas-ci-1/city', 'gasCity.gcHome': missing })),
      (e: Error) => e instanceof CityNotConfiguredError && e.message.includes('beadweaver.gasCity.gcHome') && e.message.includes(missing),
    );
  });
});

suite('CityStore: reachable() probes the supervisor itself, not gc bd (bw-hs8.14)', () => {
  test('a response (even an error status) from GET <supervisor>/v0/cities counts as reachable', async () => {
    const config: CityConfig = { path: '/home/george/city1', gcHome: gcHome(undefined) };
    const store = new CityStore(config, fakeRunner('[]'));
    const calls: string[] = [];
    const fakeFetch = (async (url: string) => {
      calls.push(url);
      return { status: 404 } as Response;
    }) as typeof fetch;
    assert.strictEqual(await store.reachable(fakeFetch), true);
    assert.strictEqual(calls[0], `${supervisorUrl(config)}/v0/cities`);
  });

  test('a rejecting fetch (supervisor or wsl.exe loopback forwarding down) is the only false, and it never throws', async () => {
    const config: CityConfig = { path: '/home/george/city1', gcHome: gcHome(undefined) };
    const store = new CityStore(config, fakeRunner('[]'));
    const fakeFetch = (async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch;
    assert.strictEqual(await store.reachable(fakeFetch), false);
  });
});

suite('CityStore: a wsl.exe/supervisor failure is city-unreachable, distinct from unreachable', () => {
  test('wsl.exe itself failing (e.g. WSL is off) rejects with kind city-unreachable', async () => {
    const config: CityConfig = { path: '/home/george/city1', gcHome: gcHome(undefined) };
    const store = new CityStore(config, failingRunner(Object.assign(new Error('wsl.exe exited with code 4294967295'), { stderr: 'WSL is not installed' })));
    await assert.rejects(store.status(), (e: BackendError) => e instanceof BackendError && e.kind === 'city-unreachable');
  });

  test('the city\'s own gc/bd failing inside WSL also rejects city-unreachable, never the Dolt-specific unreachable kind', async () => {
    const config: CityConfig = { path: '/home/george/city1', gcHome: gcHome(undefined) };
    const store = new CityStore(config, failingRunner(Object.assign(new Error('command failed'), { stderr: 'Dolt server unreachable: connection refused' })));
    const err = await store.status().catch((e) => e as BackendError);
    assert.ok(err instanceof BackendError);
    assert.strictEqual(err.kind, 'city-unreachable');
    assert.notStrictEqual(err.kind, 'unreachable');
  });
});
