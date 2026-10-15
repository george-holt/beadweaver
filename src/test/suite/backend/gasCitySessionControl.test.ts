import * as assert from 'assert';
import { CityConfig } from '../../../backend/cityStore';
import { GasCitySessionControl } from '../../../backend/gasCitySessionControl';
import { FakeGasCitySupervisor } from '../../fakes/fakeGasCitySupervisor';

const config: CityConfig = { path: '/home/george/city', gcHome: '/home/george/city/.gc-home-does-not-exist' };
const CITY = 'city';

function control(supervisor: FakeGasCitySupervisor): GasCitySessionControl {
  return new GasCitySessionControl(config, CITY, supervisor.fetch);
}

/**
 * `GasCitySessionControl` against a recorded `/v0` fixture (bw-hs8.9; the fixture is
 * `FakeGasCitySupervisor`, whose doc comment says which of its bodies were actually observed live).
 * This is Gas City's own scenario set, not a straight re-run of `sessionControl.contract.ts`: that
 * shared contract assumes `attach` and `message` rise and fall together on one `attachable` flag,
 * which does not hold here -- see `gasCitySessionControl.ts`'s doc comment for why.
 */
suite('session control contract: gas city backend (recorded /v0 fixture)', () => {
  test('list reports a bead with a live session from the fixture, and drops it once stopped', async () => {
    const supervisor = new FakeGasCitySupervisor();
    supervisor.seedSession('ci-wisp-ryv', 'ci-ebm');
    supervisor.seedSession('ci-wisp-8d5'); // a pool worker with no bead yet -- not "a bead's session"
    const sessions = control(supervisor);

    assert.deepStrictEqual(await sessions.list(), [{ beadId: 'ci-ebm', attachable: false }]);

    const r = await sessions.stop('ci-ebm');
    assert.deepStrictEqual(r, { stopped: true });
    assert.strictEqual(supervisor.wasStopped('ci-wisp-ryv'), true);
    assert.deepStrictEqual(await sessions.list(), []);
  });

  test('attach always refuses: not-attachable for a live session (no Windows-reachable terminal), no-session for an unknown bead', async () => {
    const supervisor = new FakeGasCitySupervisor();
    supervisor.seedSession('ci-wisp-ryv', 'ci-ebm');
    const sessions = control(supervisor);

    const live = await sessions.attach('ci-ebm');
    assert.strictEqual(live.attached, false);
    assert.strictEqual(live.attached === false ? live.reason : undefined, 'not-attachable');

    const unknown = await sessions.attach('ci-none');
    assert.strictEqual(unknown.attached, false);
    assert.strictEqual(unknown.attached === false ? unknown.reason : undefined, 'no-session');
  });

  test('message delivers text into a bead\'s session via the nudge endpoint, regardless of attach', async () => {
    const supervisor = new FakeGasCitySupervisor();
    supervisor.seedSession('ci-wisp-ryv', 'ci-ebm');
    const sessions = control(supervisor);

    const r = await sessions.message('ci-ebm', 'Status check, reply briefly.');
    assert.deepStrictEqual(r, { sent: true });
    assert.deepStrictEqual(supervisor.sentTo('ci-wisp-ryv'), ['Status check, reply briefly.']);
  });

  test('message refuses an unknown bead with no-session', async () => {
    const supervisor = new FakeGasCitySupervisor();
    const sessions = control(supervisor);

    const r = await sessions.message('ci-none', 'hi');
    assert.strictEqual(r.sent, false);
    assert.strictEqual(r.sent === false ? r.reason : undefined, 'no-session');
  });

  test('stop refuses a bead with no live session', async () => {
    const supervisor = new FakeGasCitySupervisor();
    const sessions = control(supervisor);

    const r = await sessions.stop('ci-none');
    assert.strictEqual(r.stopped, false);
    assert.strictEqual(r.stopped === false ? r.reason : undefined, 'no-session');
  });
});
