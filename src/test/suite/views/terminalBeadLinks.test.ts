import * as assert from 'assert';
import type { DispatchItem } from '../../../dispatch/model/dispatch';
import type { ResolveStore } from '../../../views/beadMentions';
import { BEAD_VERBS_COMMAND } from '../../../views/beadVerbPicker';
import { BeadTerminalLinkProvider } from '../../../views/terminalBeadLinks';

/** Only the fields `resolveBead` reads; the rest of a `DispatchItem` is irrelevant here. */
const STORE: ResolveStore = {
  model: {
    items: [{ id: 'bw-kdnq', title: 'Fix the thing', state: 'ready', terminal: false, manualClaim: false, onHold: false, mergedUnverified: false } as DispatchItem],
    epics: [],
    closedItems: [{ id: 'bw-done.1', title: 'Done child', issueType: 'task', blocks: [] }],
  },
};

suite('terminalBeadLinks: Ctrl+click a bead id in a terminal', () => {
  test('a line with two known ids and one unknown gives exactly two links, at the ids, with id - state - title tooltips', () => {
    const line = 'claimed bw-kdnq; bw-nope is not a bead; see bw-done.1.';
    const links = new BeadTerminalLinkProvider(STORE).provideTerminalLinks({ line });
    assert.deepStrictEqual(
      links.map((l) => ({ text: line.substr(l.startIndex, l.length), startIndex: l.startIndex, length: l.length, tooltip: l.tooltip })),
      [
        { text: 'bw-kdnq', startIndex: 8, length: 7, tooltip: 'bw-kdnq - ready - Fix the thing' },
        { text: 'bw-done.1', startIndex: 44, length: 9, tooltip: 'bw-done.1 - closed - Done child' },
      ],
    );
  });

  test('no model yet gives no links', () => {
    assert.deepStrictEqual(new BeadTerminalLinkProvider({ model: undefined }).provideTerminalLinks({ line: 'bw-kdnq' }), []);
  });

  test('handleTerminalLink executes beadweaver.beadVerbs with the id', async () => {
    const executed: [string, string][] = [];
    const provider = new BeadTerminalLinkProvider(STORE, async (command, id) => void executed.push([command, id]));
    const [link] = provider.provideTerminalLinks({ line: 'bw-kdnq' });
    await provider.handleTerminalLink(link);
    assert.deepStrictEqual(executed, [[BEAD_VERBS_COMMAND, 'bw-kdnq']]);
    assert.strictEqual(BEAD_VERBS_COMMAND, 'beadweaver.beadVerbs');
  });
});
