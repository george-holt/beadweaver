import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend } from '../../../../backend/bdBackend';
import { DispatchPrefs, deriveDispatch } from '../../../../dispatch/model/dispatch';

// Compiled to out/test/suite/dispatch/model; the captured output stays under src/ (tsc copies no JSON).
const FIXTURES = path.resolve(__dirname, '../../../../../src/test/fixtures/bd-ready');
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 4, gateLabels: [], staleAfterDays: 5 };

/** A backend that returns the captured stdout of `bd list` / `bd ready`, parsed by the real adapter. */
function captured(): BdBackend {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ready-'));
  fs.mkdirSync(path.join(root, '.beads'));
  return new BdBackend(root, async (args) => ({ stdout: fs.readFileSync(path.join(FIXTURES, args[0] === 'ready' ? 'ready.json' : 'list.json'), 'utf8') }));
}

suite('readiness vs bd ready (§4.3)', () => {
  test("the model's deps-ready set equals bd ready's, on the captured fixture store", async () => {
    const backend = captured();
    const [issues, ready] = [await backend.list(), await backend.ready()];
    const model = deriveDispatch({ issues, liveSessions: new Set(), now: Date.parse('2026-10-10T00:00:00Z') }, PREFS);

    // The §4.3 rule: open, not deferred, no open blocks blocker. Held beads (in_progress) carry no
    // gates; label/criteria gates are the model's own and bd ready does not apply them.
    const modelReady = model.items.filter((i) => i.state !== 'deferred' && i.gates.find((g) => g.gate === 'deps')?.ok === true).map((i) => i.id);

    assert.deepStrictEqual(modelReady.sort(), ready.map((i) => i.id).sort());
  });

  test('the fixture exercises every clause of the rule, so it cannot pass vacuously', async () => {
    const backend = captured();
    const [issues, ready] = [await backend.list(), await backend.ready()];
    const readyIds = new Set(ready.map((i) => i.id));
    const status = (id: string) => issues.find((i) => i.id === id)?.status;
    assert.strictEqual(status('fx-ffff'), 'deferred');
    assert.strictEqual(status('fx-gggg'), 'in_progress');
    assert.ok(!readyIds.has('fx-ffff') && !readyIds.has('fx-gggg'), 'bd ready drops deferred and in_progress');
    assert.ok(!readyIds.has('fx-cccc') && !readyIds.has('fx-kkkk') && !readyIds.has('fx-qqqq'), 'bd ready drops beads with an open blocker');
    assert.ok(readyIds.has('fx-eeee'), 'a closed blocker does not block');
    assert.ok(readyIds.has('fx-pppp'), 'a non-blocks edge does not block');
    assert.ok(readyIds.has('fx-hhhh') && readyIds.has('fx-jjjj'), 'bd ready does not apply the criteria or draft gates');
  });
});
