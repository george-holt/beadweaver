import * as assert from 'assert';
import { BackendError } from '../../../backend/types';
import { CityConfig } from '../../../backend/cityStore';
import { createGasCitySessionController, createGasCityWriter, cityNameOf, WslRunner } from '../../../backend/gasCityWriter';
import { FakeGasCitySupervisor } from '../../fakes/fakeGasCitySupervisor';

const config: CityConfig = { path: '/home/george/gas-ci-1/city', gcHome: '/home/george/gas-ci-1/gc-home-does-not-exist' };

suite('cityNameOf: the supervisor route name is the wsl.exe --cd path\'s own last segment', () => {
  test('a city directory two levels deep', () => {
    assert.strictEqual(cityNameOf(config), 'city');
  });
  test('a trailing slash does not change the answer', () => {
    assert.strictEqual(cityNameOf({ ...config, path: '/home/george/gas-ci-1/city/' }), 'city');
  });
});

/** Records every call; `script` always resolves with `stdout`, or rejects when `fail` is set. */
function fakeRunner(stdout: string | ((args: string[]) => string), fail?: Error): { run: WslRunner; calls: { args: string[]; cwd: string }[] } {
  const calls: { args: string[]; cwd: string }[] = [];
  const run: WslRunner = async (args, cwd) => {
    calls.push({ args, cwd });
    if (fail) {
      throw fail;
    }
    return { stdout: typeof stdout === 'function' ? stdout(args) : stdout };
  };
  return { run, calls };
}

suite('createGasCityWriter: wsl.exe argv shape (bw-hs8.13 -- confirmed against a real scratch city)', () => {
  test('every call runs through the bin-dir PATH wrapper, as separate argv elements (never string-interpolated)', async () => {
    const { run, calls } = fakeRunner(JSON.stringify({ id: 'ci-abc', title: 't', status: 'open', priority: 2, issue_type: 'task' }));
    const writer = createGasCityWriter(config, run);

    await writer.create({ title: 'Has a `backtick` and spaces', issueType: 'task', priority: 2 });

    assert.strictEqual(calls.length, 1);
    const { args, cwd } = calls[0];
    assert.strictEqual(cwd, config.path);
    assert.deepStrictEqual(args.slice(0, 6), ['--cd', config.path, '-e', 'bash', '-c', 'export PATH="$1:$HOME/.local/bin:$PATH"; cd "$2" || exit 1; shift 2; exec "$@"']);
    assert.deepStrictEqual(args.slice(6, 9), ['bash', '/home/george/gas-ci-1/bin', config.path]);
    // The title, with its backtick and spaces, is its own untouched argv element -- never spliced into the script string.
    assert.deepStrictEqual(args.slice(9), ['gc', 'bd', 'create', 'Has a `backtick` and spaces', '--type', 'task', '--priority', '2', '--json']);
  });

  test('description and acceptance criteria are appended only when present', async () => {
    const { run, calls } = fakeRunner(JSON.stringify({ id: 'ci-abc', title: 't', status: 'open', priority: 2, issue_type: 'task' }));
    const writer = createGasCityWriter(config, run);

    await writer.create({ title: 't', issueType: 'task', priority: 2, description: 'd', acceptanceCriteria: 'AC1' });

    assert.deepStrictEqual(calls[0].args.slice(9), ['gc', 'bd', 'create', 't', '--type', 'task', '--priority', '2', '--json', '--description', 'd', '--acceptance', 'AC1']);
  });
});

suite('createGasCityWriter: estimated_minutes (bw-jauv)', () => {
  test('create returns estimatedMinutes from the echo; absent and 0 stay undefined', async () => {
    const base = { id: 'ci-abc', title: 't', status: 'open', priority: 2, issue_type: 'task' };
    const withEstimate = await createGasCityWriter(config, fakeRunner(JSON.stringify({ ...base, estimated_minutes: 25 })).run).create({ title: 't', issueType: 'task', priority: 2 });
    const without = await createGasCityWriter(config, fakeRunner(JSON.stringify(base)).run).create({ title: 't', issueType: 'task', priority: 2 });
    const zero = await createGasCityWriter(config, fakeRunner(JSON.stringify({ ...base, estimated_minutes: 0 })).run).create({ title: 't', issueType: 'task', priority: 2 });
    assert.deepStrictEqual([withEstimate.estimatedMinutes, without.estimatedMinutes, zero.estimatedMinutes], [25, undefined, undefined]);
  });
});

suite('createGasCityWriter: gc bd\'s own JSON quirks (bw-hs8.13 -- confirmed against a real scratch city)', () => {
  test('show: a stray non-JSON line before the JSON array is skipped, not treated as bad-output', async () => {
    const { run } = fakeRunner('gc bd: answering from the city store\n[{"id":"ci-abc","title":"t","status":"open","priority":2,"issue_type":"task"}]');
    const writer = createGasCityWriter(config, run);

    const issue = await writer.show('ci-abc');

    assert.strictEqual(issue.id, 'ci-abc');
  });

  test('create: the bare issue object (not an array) is also accepted', async () => {
    const { run } = fakeRunner(JSON.stringify({ id: 'ci-abc', title: 't', status: 'open', priority: 2, issue_type: 'task', metadata: { bw_origin: 'bw-aaaa' } }));
    const writer = createGasCityWriter(config, run);

    const issue = await writer.create({ title: 't', issueType: 'task', priority: 2 });

    assert.strictEqual(issue.id, 'ci-abc');
    assert.strictEqual(issue.metadata?.bw_origin, 'bw-aaaa');
  });

  test('setMetadata/close: a one-element array answer is unwrapped to its issue', async () => {
    const { run, calls } = fakeRunner('[{"id":"ci-abc","title":"t","status":"closed","priority":2,"issue_type":"task"}]');
    const writer = createGasCityWriter(config, run);

    await assert.doesNotReject(writer.setMetadata('ci-abc', 'gc.work_outcome', 'abandoned'));
    await assert.doesNotReject(writer.close('ci-abc', 'abandoned: superseded'));
    assert.deepStrictEqual(calls.map((c) => c.args.slice(9, 12)), [['gc', 'bd', 'update'], ['gc', 'bd', 'close']]);
  });

  test('setMetadata sends the key/value as one JSON argv element, a string value never type-coerced', async () => {
    const { run, calls } = fakeRunner('[{"id":"ci-abc","title":"t","status":"open","priority":2,"issue_type":"task"}]');
    const writer = createGasCityWriter(config, run);

    await writer.setMetadata('ci-abc', 'bw_probe_number', '007');

    const metadataArg = calls[0].args[calls[0].args.indexOf('--metadata') + 1];
    assert.strictEqual(metadataArg, JSON.stringify({ bw_probe_number: '007' }));
  });

  test('close passes the reason as a direct --reason argv element, not stdin, and always forces (C is always disposable)', async () => {
    const { run, calls } = fakeRunner('[{"id":"ci-abc","title":"t","status":"closed","priority":2,"issue_type":"task"}]');
    const writer = createGasCityWriter(config, run);

    await writer.close('ci-abc', 'abandoned: superseded or the user bead was closed, deferred or set aside');

    assert.deepStrictEqual(calls[0].args.slice(calls[0].args.indexOf('gc')), [
      'gc',
      'bd',
      'close',
      'ci-abc',
      '--reason',
      'abandoned: superseded or the user bead was closed, deferred or set aside',
      '--force',
      '--json',
    ]);
  });

  test('a wsl.exe/gc failure is city-unreachable, never bad-output', async () => {
    const { run } = fakeRunner('', new Error('wsl.exe: command not found'));
    const writer = createGasCityWriter(config, run);

    await assert.rejects(writer.show('ci-abc'), (e: BackendError) => e.kind === 'city-unreachable');
  });

  test('non-JSON output is bad-output', async () => {
    const { run } = fakeRunner('not json at all');
    const writer = createGasCityWriter(config, run);

    await assert.rejects(writer.show('ci-abc'), (e: BackendError) => e.kind === 'bad-output');
  });

  test('sling: ok:true confirms; no stdin, agent and id are separate argv elements', async () => {
    const { run, calls } = fakeRunner('{"bead_id":"ci-abc","ok":true,"routed":true,"success":true,"target":"worker"}');
    const writer = createGasCityWriter(config, run);

    await writer.sling('ci-abc', 'worker');

    assert.deepStrictEqual(calls[0].args.slice(calls[0].args.indexOf('gc')), ['gc', 'sling', 'worker', 'ci-abc', '--json']);
  });

  test('sling: ok:false (or missing) is bad-output, not a silent success', async () => {
    const { run } = fakeRunner('{"ok":false,"error":"no such agent"}');
    const writer = createGasCityWriter(config, run);

    await assert.rejects(writer.sling('ci-abc', 'no-such-agent'), (e: BackendError) => e.kind === 'bad-output');
  });
});

suite('createGasCitySessionController: the supervisor stop/close routes cityBridge.ts needs (bw-hs8.13 AC3)', () => {
  test('stop posts to .../session/{id}/stop with the session id cityBridge already resolved', async () => {
    const supervisor = new FakeGasCitySupervisor();
    supervisor.seedSession('ci-wisp-07pc8', 'ci-xdt');
    const controller = createGasCitySessionController(config, 'city', supervisor.fetch);

    await controller.stop('ci-wisp-07pc8');

    assert.strictEqual(supervisor.wasStopped('ci-wisp-07pc8'), true);
  });

  test('close posts to .../session/{id}/close', async () => {
    const supervisor = new FakeGasCitySupervisor();
    supervisor.seedSession('ci-wisp-07pc8', 'ci-xdt');
    const controller = createGasCitySessionController(config, 'city', supervisor.fetch);

    await controller.close('ci-wisp-07pc8');

    assert.strictEqual(supervisor.wasClosed('ci-wisp-07pc8'), true);
  });

  test('stopping an unknown session rejects bad-output rather than silently succeeding', async () => {
    const supervisor = new FakeGasCitySupervisor();
    const controller = createGasCitySessionController(config, 'city', supervisor.fetch);

    await assert.rejects(controller.stop('ci-no-such-session'), (e: BackendError) => e.kind === 'bad-output');
  });

  test('message (bw-hs8.15): posts to .../session/{id}/messages with the text as the body\'s message field', async () => {
    const supervisor = new FakeGasCitySupervisor();
    supervisor.seedSession('ci-wisp-07pc8', 'ci-xdt');
    const controller = createGasCitySessionController(config, 'city', supervisor.fetch);

    await controller.message('ci-wisp-07pc8', 'hello from the cockpit');

    assert.deepStrictEqual(supervisor.sentTo('ci-wisp-07pc8'), ['hello from the cockpit']);
  });

  test('messaging an unknown session rejects bad-output rather than silently succeeding', async () => {
    const supervisor = new FakeGasCitySupervisor();
    const controller = createGasCitySessionController(config, 'city', supervisor.fetch);

    await assert.rejects(controller.message('ci-no-such-session', 'hi'), (e: BackendError) => e.kind === 'bad-output');
  });
});
