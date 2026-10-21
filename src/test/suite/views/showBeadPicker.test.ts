import * as assert from 'assert';
import * as vscode from 'vscode';
import { BeadPickItem, clipboardBead, pickBead, showBeadItems } from '../../../views/showBeadPicker';

const KNOWN = [
  { id: 'bw-abcd', title: 'Honorific policy' },
  { id: 'bw-abcd.1', title: 'A child' },
  { id: 'bw-7z1', title: 'A grandfathered one' },
];

suite('Go to bead offers a bead id found on the clipboard first (bw-reme.10)', () => {
  suite('clipboardBead: only a whole trimmed text that is an existing bead id', () => {
    test('an existing id, with surrounding whitespace or a trailing newline, is offered', () => {
      assert.deepStrictEqual(clipboardBead('bw-abcd', KNOWN), KNOWN[0]);
      assert.deepStrictEqual(clipboardBead('  bw-abcd.1\r\n', KNOWN), KNOWN[1]);
      assert.deepStrictEqual(clipboardBead('bw-7z1', KNOWN), KNOWN[2]);
    });
    test('an id that does not exist is not offered', () => {
      assert.strictEqual(clipboardBead('bw-zzzz', KNOWN), undefined);
    });
    test('prose that merely contains an id is not offered', () => {
      assert.strictEqual(clipboardBead('see bw-abcd for details', KNOWN), undefined);
      assert.strictEqual(clipboardBead('bw-abcd.', KNOWN), undefined);
    });
    test('multi-line text, even when a line is an id, is not offered', () => {
      assert.strictEqual(clipboardBead('bw-abcd\nbw-abcd.1', KNOWN), undefined);
      assert.strictEqual(clipboardBead('bw-abcd\nsecret', KNOWN), undefined);
    });
    test('an empty, blank or missing clipboard offers nothing', () => {
      assert.strictEqual(clipboardBead('', KNOWN), undefined);
      assert.strictEqual(clipboardBead('   \n ', KNOWN), undefined);
      assert.strictEqual(clipboardBead(undefined, KNOWN), undefined);
    });
  });

  suite('showBeadItems: the clipboard entry is first and follows the query', () => {
    const rest = [
      { label: 'bw-abcd Honorific policy', id: 'bw-abcd' },
      { label: 'bw-qqqq Other', id: 'bw-qqqq' },
    ];
    const clip = KNOWN[0];
    test('with a clipboard bead and an empty query it is the first item, labelled From clipboard, then the rest unchanged', () => {
      const items = showBeadItems(rest, clip, '');
      assert.strictEqual(items[0].label, 'From clipboard: bw-abcd - Honorific policy');
      assert.strictEqual(items[0].id, 'bw-abcd');
      assert.strictEqual(items[0].alwaysShow, true);
      assert.deepStrictEqual(items.slice(1), rest);
    });
    test('without a clipboard bead the list is exactly the rest', () => {
      assert.deepStrictEqual(showBeadItems(rest, undefined, ''), rest);
    });
    test('a query that does not match the id removes the clipboard entry', () => {
      assert.deepStrictEqual(showBeadItems(rest, clip, 'Other'), rest);
      assert.deepStrictEqual(showBeadItems(rest, clip, 'zzz'), rest);
    });
    test('typing the id (or part of it) keeps the clipboard entry, and the bead is still among the rest', () => {
      for (const q of ['bw-abcd', 'BW-ABCD', 'abc']) {
        const items = showBeadItems(rest, clip, q);
        assert.strictEqual(items[0].id, 'bw-abcd');
        assert.ok(items.slice(1).some((i) => i.id === 'bw-abcd'));
      }
    });
  });
});

suite('pickBead drives the real quick pick (bw-reme.10)', () => {
  const rest = [
    { label: 'bw-abcd Honorific policy', id: 'bw-abcd' },
    { label: 'bw-qqqq Other', id: 'bw-qqqq' },
  ];
  // bw-kqwm: wait on the quick pick itself, not a fixed delay. The workbench reports its active item back to the extension
  // host asynchronously, and an Enter it sees before then accepts nothing, so pickBead resolves undefined under load.
  const originalCreate = vscode.window.createQuickPick;
  const setCreate = (fn: typeof originalCreate) => ((vscode.window as { createQuickPick: typeof originalCreate }).createQuickPick = fn);
  let shown: Promise<vscode.QuickPick<BeadPickItem>>;
  setup(() => {
    shown = new Promise((resolve) => {
      setCreate(<T extends vscode.QuickPickItem>() => {
        setCreate(originalCreate);
        const qp = originalCreate<T>();
        const show = qp.show.bind(qp);
        qp.show = () => {
          show();
          resolve(qp as unknown as vscode.QuickPick<BeadPickItem>);
        };
        return qp;
      });
    });
  });
  teardown(() => setCreate(originalCreate));
  async function activeIs(qp: vscode.QuickPick<BeadPickItem>, id: string): Promise<void> {
    const deadline = Date.now() + 10_000;
    while (qp.activeItems[0]?.id !== id) {
      assert.ok(Date.now() < deadline, `the quick pick never made ${id} active (active: ${qp.activeItems.map((i) => i.id).join(', ') || 'none'})`);
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  test('Down then Enter opens the clipboard bead, and the clipboard was read exactly once', async () => {
    let reads = 0;
    const picked = pickBead(rest, KNOWN, async () => (reads++, 'bw-abcd.1'), 'Show which bead?');
    const qp = await shown;
    assert.strictEqual(qp.items[0].id, 'bw-abcd.1');
    await vscode.commands.executeCommand('workbench.action.quickOpenSelectNext');
    await activeIs(qp, 'bw-abcd.1');
    await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
    assert.strictEqual(await picked, 'bw-abcd.1');
    assert.strictEqual(reads, 1);
  });

  test('with nothing useful on the clipboard the first bead is active as before, so Enter opens it', async () => {
    const picked = pickBead(rest, KNOWN, async () => 'hello world', 'Show which bead?');
    await activeIs(await shown, 'bw-abcd');
    await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
    assert.strictEqual(await picked, 'bw-abcd');
  });

  test('a clipboard that cannot be read leaves the picker unchanged', async () => {
    const picked = pickBead(rest, KNOWN, () => Promise.reject(new Error('denied')), 'Show which bead?');
    await activeIs(await shown, 'bw-abcd');
    await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
    assert.strictEqual(await picked, 'bw-abcd');
  });
});
