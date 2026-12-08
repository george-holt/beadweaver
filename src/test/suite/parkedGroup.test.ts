import * as assert from 'assert';
import { STATES, visibleGroupOf } from '../../dispatch/model/dispatch';
import { cardKindOf } from '../../views/cardAnatomy';

/**
 * bw-hfze.9 item 1: `parked` (main is red) was Working in `visibleGroupOf` but a Failed card in `cardKindOf`.
 * Both now read `STATE_TABLE` (bw-hfze.8); this pins that a state's card never contradicts its group.
 */
const plain = (state: (typeof STATES)[number]) => ({ state, mergedUnverified: false, endedNoHandoff: false, sessionDead: false });

suite('parked: the same group on the graph card as in visibleGroupOf (bw-hfze.9)', () => {
  test('parked is Working in visibleGroupOf and a running card, not a failed one', () => {
    assert.strictEqual(visibleGroupOf(plain('parked')), 'working');
    assert.strictEqual(cardKindOf({ state: 'parked' }), 'running');
  });

  test('no state in Working draws a failed card, and no state in Waiting on the user draws a running one', () => {
    for (const s of STATES) {
      const group = visibleGroupOf(plain(s));
      const kind = cardKindOf({ state: s });
      if (group === 'working') {
        assert.notStrictEqual(kind, 'failed', s);
      }
      if (group === 'waitingOnYou') {
        assert.ok(kind === 'failed' || kind === 'decision' || s === 'cleanup-pending', `${s} -> ${kind}`);
      }
    }
  });
});
