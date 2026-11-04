import * as assert from 'assert';
import * as vscode from 'vscode';
import { vscodeActionsUi } from '../../../views/dispatchCommands';

/** Stands in for `vscode.window.<fn>` for the span of one test; always restores it, even on failure. */
function stub<K extends keyof typeof vscode.window>(key: K, fn: (typeof vscode.window)[K]): () => void {
  const original = vscode.window[key];
  (vscode.window as any)[key] = fn;
  return () => {
    (vscode.window as any)[key] = original;
  };
}

/** Runs `body` with the given stubs installed, restoring every one afterwards. */
async function withStubs(stubs: Array<() => void>, body: () => Promise<void>): Promise<void> {
  try {
    await body();
  } finally {
    stubs.reverse().forEach((r) => r());
  }
}

/** Queues answers for successive showInputBox calls; records the options it was given. */
function inputBoxAnswering(answer: string | undefined, seen: vscode.InputBoxOptions[] = []): () => void {
  return stub('showInputBox', (async (opts?: vscode.InputBoxOptions) => {
    if (opts) {
      seen.push(opts);
    }
    return answer;
  }) as any);
}

/** A showQuickPick that picks the item whose `label` (or `choice`) matches, or dismisses when `pick` is undefined. */
function quickPickChoosing(pick: ((items: any[]) => any) | undefined): () => void {
  return stub('showQuickPick', (async (items: any[]) => (pick ? pick(items) : undefined)) as any);
}

function warningAnswering(answer: string | undefined, seen: unknown[][] = []): () => void {
  return stub('showWarningMessage', (async (...args: unknown[]) => {
    seen.push(args);
    return answer;
  }) as any);
}

suite('vscodeActionsUi: the dialogs in front of irreversible verbs (bw-rgta)', () => {
  suite('pickLabelToKeep', () => {
    test('a dismissed QuickPick keeps nothing (undefined)', async () => {
      const r = quickPickChoosing(undefined);
      await withStubs([r], async () => {
        assert.strictEqual(await vscodeActionsUi.pickLabelToKeep('bw-a', ['dispatch-running', 'dispatch-failed']), undefined);
      });
    });

    test('picking an item returns that label', async () => {
      const r = quickPickChoosing((items) => items.find((i) => i.label === 'dispatch-failed'));
      await withStubs([r], async () => {
        assert.strictEqual(await vscodeActionsUi.pickLabelToKeep('bw-a', ['dispatch-running', 'dispatch-failed']), 'dispatch-failed');
      });
    });
  });

  suite('chooseSetAside', () => {
    test('dismissing the Later/Never pick sets nothing aside', async () => {
      const r = quickPickChoosing(undefined);
      await withStubs([r], async () => {
        assert.strictEqual(await vscodeActionsUi.chooseSetAside('bw-a'), undefined);
      });
    });

    test('Later with an empty until defers indefinitely: {kind:"later"} with no until key', async () => {
      const q = quickPickChoosing((items) => items.find((i) => i.choice === 'later'));
      const i = inputBoxAnswering('   ');
      await withStubs([q, i], async () => {
        const choice = await vscodeActionsUi.chooseSetAside('bw-a');
        assert.deepStrictEqual(choice, { kind: 'later' });
        assert.ok(!('until' in (choice as object)));
      });
    });

    test('Later with +7d defers until +7d', async () => {
      const q = quickPickChoosing((items) => items.find((i) => i.choice === 'later'));
      const i = inputBoxAnswering(' +7d ');
      await withStubs([q, i], async () => {
        assert.deepStrictEqual(await vscodeActionsUi.chooseSetAside('bw-a'), { kind: 'later', until: '+7d' });
      });
    });

    test('dismissing the until prompt (Esc) defers nothing: undefined, not an indefinite defer', async () => {
      const q = quickPickChoosing((items) => items.find((i) => i.choice === 'later'));
      const i = inputBoxAnswering(undefined);
      await withStubs([q, i], async () => {
        assert.strictEqual(await vscodeActionsUi.chooseSetAside('bw-a'), undefined);
      });
    });

    test('the until prompt only accepts a date, +Nd/h/w, or empty', async () => {
      const seen: vscode.InputBoxOptions[] = [];
      const q = quickPickChoosing((items) => items.find((i) => i.choice === 'later'));
      const i = inputBoxAnswering('', seen);
      await withStubs([q, i], async () => {
        await vscodeActionsUi.chooseSetAside('bw-a');
        const validate = seen[0].validateInput!;
        assert.strictEqual(validate('2026-11-01'), undefined);
        assert.strictEqual(validate('+7d'), undefined);
        assert.strictEqual(validate(''), undefined);
        assert.ok(validate('tomorrow'), 'free text is rejected with a message');
      });
    });

    test('Never wanted with a reason closes with the trimmed reason', async () => {
      const q = quickPickChoosing((items) => items.find((i) => i.choice === 'never'));
      const i = inputBoxAnswering('  superseded by bw-b  ');
      await withStubs([q, i], async () => {
        assert.deepStrictEqual(await vscodeActionsUi.chooseSetAside('bw-a'), { kind: 'never', reason: 'superseded by bw-b' });
      });
    });

    test("dismissing the Never reason prompt does not close the bead as won't-do", async () => {
      const q = quickPickChoosing((items) => items.find((i) => i.choice === 'never'));
      const i = inputBoxAnswering(undefined);
      await withStubs([q, i], async () => {
        assert.strictEqual(await vscodeActionsUi.chooseSetAside('bw-a'), undefined);
      });
    });

    test('the Never reason prompt rejects an empty or blank reason', async () => {
      const seen: vscode.InputBoxOptions[] = [];
      const q = quickPickChoosing((items) => items.find((i) => i.choice === 'never'));
      const i = inputBoxAnswering(undefined, seen);
      await withStubs([q, i], async () => {
        await vscodeActionsUi.chooseSetAside('bw-a');
        const validate = seen[0].validateInput!;
        assert.ok(validate(''));
        assert.ok(validate('   '));
        assert.strictEqual(validate('because'), undefined);
      });
    });
  });

  suite('confirmAlreadyMerged', () => {
    const SHA = 'abcdef0123456789abcdef0123456789abcdef01';
    const SHA2 = '1234567890abcdef1234567890abcdef12345678';

    test('one candidate: a dismissed modal stamps nothing', async () => {
      const w = warningAnswering(undefined);
      await withStubs([w], async () => {
        assert.strictEqual(await vscodeActionsUi.confirmAlreadyMerged('bw-a', [SHA]), undefined);
      });
    });

    test('one candidate: any answer other than "Confirm" stamps nothing', async () => {
      const w = warningAnswering('Cancel');
      await withStubs([w], async () => {
        assert.strictEqual(await vscodeActionsUi.confirmAlreadyMerged('bw-a', [SHA]), undefined);
      });
    });

    test('one candidate: "Confirm" returns the full commit, asked in a modal', async () => {
      const seen: unknown[][] = [];
      const w = warningAnswering('Confirm', seen);
      await withStubs([w], async () => {
        assert.strictEqual(await vscodeActionsUi.confirmAlreadyMerged('bw-a', [SHA]), SHA);
        assert.strictEqual((seen[0][1] as vscode.MessageOptions).modal, true);
        assert.strictEqual(seen[0][2], 'Confirm');
        assert.ok(String(seen[0][0]).includes(SHA.slice(0, 12)));
      });
    });

    test('three candidates: a dismissed QuickPick stamps nothing, and no modal is shown', async () => {
      let warned = false;
      const w = stub('showWarningMessage', (async () => {
        warned = true;
        return 'Confirm';
      }) as any);
      const q = quickPickChoosing(undefined);
      await withStubs([w, q], async () => {
        assert.strictEqual(await vscodeActionsUi.confirmAlreadyMerged('bw-a', [SHA, SHA2, 'c'.repeat(40)]), undefined);
        assert.strictEqual(warned, false);
      });
    });

    test('three candidates: picking one returns that full commit, not the shortened label', async () => {
      const c3 = 'c'.repeat(40);
      const q = quickPickChoosing((items) => items.find((i) => i.description === SHA2));
      await withStubs([q], async () => {
        assert.strictEqual(await vscodeActionsUi.confirmAlreadyMerged('bw-a', [SHA, SHA2, c3]), SHA2);
      });
    });
  });

  suite('confirmMergedUnverified', () => {
    const SHA = 'abcdef0123456789abcdef0123456789abcdef01';

    test('a dismissed modal accepts nothing (false)', async () => {
      const w = warningAnswering(undefined);
      await withStubs([w], async () => {
        assert.strictEqual(await vscodeActionsUi.confirmMergedUnverified('bw-a', SHA), false);
      });
    });

    test('any answer other than "Confirm" accepts nothing', async () => {
      const w = warningAnswering('Cancel');
      await withStubs([w], async () => {
        assert.strictEqual(await vscodeActionsUi.confirmMergedUnverified('bw-a', SHA), false);
      });
    });

    test('"Confirm" accepts, asked in a modal naming the commit', async () => {
      const seen: unknown[][] = [];
      const w = warningAnswering('Confirm', seen);
      await withStubs([w], async () => {
        assert.strictEqual(await vscodeActionsUi.confirmMergedUnverified('bw-a', SHA), true);
        assert.strictEqual((seen[0][1] as vscode.MessageOptions).modal, true);
        assert.ok(String(seen[0][0]).includes(SHA.slice(0, 12)));
      });
    });
  });
});
