import * as assert from 'assert';
import {
  beadBackend,
  checkCityReachable,
  checkCitySuggestion,
  EMPTY_SUGGESTION_STATE,
  META_DISPATCH_BACKEND,
  pollCitySuggestion,
  readBackendSetting,
  runnerStateFor,
} from '../../../backend/backendSelection';

const from = (values: Record<string, unknown>) => (key: string) => values[key];

suite('backend selection', () => {
  suite('readBackendSetting (AC1: with no setting, new beads go to lite)', () => {
    test('unset, blank or unrecognised reads as lite', () => {
      assert.strictEqual(readBackendSetting(from({})), 'lite');
      assert.strictEqual(readBackendSetting(from({ backend: '' })), 'lite');
      assert.strictEqual(readBackendSetting(from({ backend: 'bogus' })), 'lite');
      assert.strictEqual(readBackendSetting(from({ backend: 'lite' })), 'lite');
    });

    test('gasCity is honoured', () => {
      assert.strictEqual(readBackendSetting(from({ backend: 'gasCity' })), 'gasCity');
    });
  });

  suite('checkCitySuggestion (AC2: a reachable city while lite is chosen yields exactly one suggestion and does not change the backend)', () => {
    test('a city that is reachable from the start shows the notice once, not again while it stays reachable', () => {
      const first = checkCitySuggestion('lite', 'scratch', true);
      assert.strictEqual(first.show, true);
      const second = checkCitySuggestion('lite', 'scratch', true, first.state);
      assert.strictEqual(second.show, false);
      const third = checkCitySuggestion('lite', 'scratch', true, second.state);
      assert.strictEqual(third.show, false);
    });

    test('never shown while gasCity is already chosen, and checking never changes the backend (it is a pure function with no backend field to mutate)', () => {
      const result = checkCitySuggestion('gasCity', 'scratch', true);
      assert.strictEqual(result.show, false);
    });

    test('an unreachable city shows nothing', () => {
      assert.strictEqual(checkCitySuggestion('lite', 'scratch', false).show, false);
    });

    test('each city is tracked independently', () => {
      const a = checkCitySuggestion('lite', 'alpha', true);
      const b = checkCitySuggestion('lite', 'beta', true, a.state);
      assert.strictEqual(a.show, true);
      assert.strictEqual(b.show, true);
    });
  });

  suite('beadBackend (AC3: a switch changes only where the next dispatch goes; a running bead keeps what it started with)', () => {
    test('reads the bead\'s own recorded backend, not a live setting', () => {
      assert.strictEqual(beadBackend({ [META_DISPATCH_BACKEND]: 'lite' }), 'lite');
      assert.strictEqual(beadBackend({ [META_DISPATCH_BACKEND]: 'gasCity' }), 'gasCity');
    });

    test('a bead launched before this existed (no record) falls back to lite by default', () => {
      assert.strictEqual(beadBackend(undefined), 'lite');
      assert.strictEqual(beadBackend({}), 'lite');
      assert.strictEqual(beadBackend({ [META_DISPATCH_BACKEND]: 'nonsense' }), 'lite');
    });

    test('a running bead\'s own record is unaffected by the setting changing afterwards', () => {
      const runningBeadMetadata = { [META_DISPATCH_BACKEND]: 'lite' };
      const settingNow = readBackendSetting(from({ backend: 'gasCity' }));
      assert.strictEqual(settingNow, 'gasCity');
      assert.strictEqual(beadBackend(runningBeadMetadata), 'lite');
    });
  });

  suite('runnerStateFor (AC4: a bead whose recorded backend is unreachable is in the Runner offline state)', () => {
    test('gasCity, unreachable: runner-offline', () => {
      assert.strictEqual(runnerStateFor('gasCity', false), 'runner-offline');
    });

    test('gasCity, reachable: ok', () => {
      assert.strictEqual(runnerStateFor('gasCity', true), 'ok');
    });

    test('lite is always ok -- it runs natively, with no daemon to lose -- regardless of what `reachable` says', () => {
      assert.strictEqual(runnerStateFor('lite', false), 'ok');
      assert.strictEqual(runnerStateFor('lite', true), 'ok');
    });
  });

  suite('checkCityReachable / pollCitySuggestion (AC5: a reachability change mid-session never throws, a fake probe flipped between two checks)', () => {
    test('a throwing probe counts as unreachable, not a crash', async () => {
      const throwing = async () => {
        throw new Error('wsl.exe is not on PATH');
      };
      await assert.doesNotReject(() => checkCityReachable(throwing));
      assert.strictEqual(await checkCityReachable(throwing), false);
    });

    test('a probe flipped between two checks never throws, and the suggestion tracks each flip', async () => {
      let next = true;
      const flipping = async () => {
        const v = next;
        next = !next;
        return v;
      };
      const firstCheck = await pollCitySuggestion('lite', 'scratch', flipping);
      assert.strictEqual(firstCheck.show, true); // false -> true (EMPTY_SUGGESTION_STATE starts unreachable)
      const secondCheck = await pollCitySuggestion('lite', 'scratch', flipping, firstCheck.state);
      assert.strictEqual(secondCheck.show, false); // now unreachable
    });

    test('a probe that throws on the second check still never throws, and resets the suggestion', async () => {
      let calls = 0;
      const sometimesThrows: () => Promise<boolean> = async () => {
        calls++;
        if (calls === 2) {
          throw new Error('WSL went away mid-session');
        }
        return true;
      };
      const first = await pollCitySuggestion('lite', 'scratch', sometimesThrows, EMPTY_SUGGESTION_STATE);
      assert.strictEqual(first.show, true);
      const second = await pollCitySuggestion('lite', 'scratch', sometimesThrows, first.state);
      assert.strictEqual(second.show, false);
      const third = await pollCitySuggestion('lite', 'scratch', sometimesThrows, second.state);
      assert.strictEqual(third.show, true); // false -> true again: the thrown check reset it to unreachable
    });
  });
});
