import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { machineSettingsPath, readMachineSettings } from '../../../settings/machineSettings';
import { testSlotLimitView } from '../../../views/testSlotLimitView';

suite('test slot limit view (bw-unfy.6)', () => {
  test('AC3: testSlotLimit 3 with testSlots 2 renders "limited to 2 by this machine"', () => {
    const v = testSlotLimitView(3, 2);
    assert.strictEqual(v.text, 'limited to 2 by this machine');
    assert.strictEqual(v.effective, 2);
    assert.strictEqual(v.limitedByMachine, true);
  });

  test('a limit within the machine total is shown as is, with no machine note', () => {
    assert.deepStrictEqual(testSlotLimitView(2, 2), { effective: 2, limitedByMachine: false, text: '2 test slots' });
    assert.strictEqual(testSlotLimitView(1, 4).text, '1 test slot');
  });

  test('machine.json testSlots: default 2; a set value round-trips; an invalid one reads as 2', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-machine-'));
    assert.strictEqual(readMachineSettings(home).testSlots, 2);
    for (const [v, want] of [[5, 5], [0, 2], [1.5, 2], ['3', 2], [null, 2]] as const) {
      fs.writeFileSync(machineSettingsPath(home), JSON.stringify({ testSlots: v }));
      assert.strictEqual(readMachineSettings(home).testSlots, want, `${JSON.stringify(v)}`);
    }
    fs.writeFileSync(machineSettingsPath(home), '{ not json');
    assert.strictEqual(readMachineSettings(home).testSlots, 2);
  });
});
