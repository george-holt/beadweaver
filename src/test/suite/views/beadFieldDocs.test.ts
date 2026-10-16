import * as assert from 'assert';
import * as vscode from 'vscode';
import { Issue } from '../../../backend/types';
import { IssueActions, IssueActionsBackend, IssueActionsUi } from '../../../views/issueActions';
import { BeadFieldDocs, BeadFieldDocsBackend, BeadFieldDocsUi, beadFieldUri } from '../../../views/beadFieldDocs';
import { settledAt } from '../waitFor';

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}

type Store = Record<string, Issue>;

function makeBackend(store: Store): { backend: IssueActionsBackend; docs: BeadFieldDocsBackend; calls: string[] } {
  const calls: string[] = [];
  const backend: IssueActionsBackend = {
    create: async () => {
      throw new Error('unused');
    },
    setStatus: async () => {},
    setPriority: async () => {},
    setIssueType: async () => {},
    setAssignee: async () => {},
    close: async () => {},
    undefer: async () => {},
    reopen: async () => {},
    addComment: async () => {},
    addLabel: async () => {},
    removeLabel: async () => {},
    setParent: async () => {},
    addDependency: async () => {},
    removeDependency: async () => {},
    dependents: async () => [],
    delete: async () => {},
    updateText: async (id, field, value) => {
      calls.push(`updateText ${id} ${field} ${value}`);
      const current = store[id];
      if (!current) {
        throw new Error(`not found: ${id}`);
      }
      if (calls.some((c) => c.startsWith('FAIL '))) {
        throw new Error('backend failure');
      }
      store[id] = { ...current, [field]: value };
    },
  };
  const docs: BeadFieldDocsBackend = {
    show: async (id) => {
      const found = store[id];
      if (!found) {
        throw new Error(`not found: ${id}`);
      }
      return found;
    },
  };
  return { backend, docs, calls };
}

function makeUi(confirmAnswer = { value: true }): { ui: IssueActionsUi; confirmAnswer: { value: boolean }; asked: string[] } {
  const asked: string[] = [];
  return {
    ui: {
      confirm: async (m) => {
        asked.push(m);
        return confirmAnswer.value;
      },
    },
    confirmAnswer,
    asked,
  };
}

function makeDocsUi(): BeadFieldDocsUi & { conflictChoice: { value: 'overwrite' | 'compare' | 'cancel' }; diffs: { stored: string; edited: string }[]; errors: string[] } {
  const diffs: { stored: string; edited: string }[] = [];
  const errors: string[] = [];
  const conflictChoice: { value: 'overwrite' | 'compare' | 'cancel' } = { value: 'cancel' };
  return {
    conflictChoice,
    diffs,
    errors,
    resolveConflict: async () => conflictChoice.value,
    showDiff: async (_id, _field, stored, edited) => {
      diffs.push({ stored, edited });
    },
    showError: (message) => {
      errors.push(message);
    },
  };
}

/** Replaces a document's full text via a real `WorkspaceEdit`, same path a user's typing takes. */
async function setText(doc: vscode.TextDocument, text: string): Promise<void> {
  const edit = new vscode.WorkspaceEdit();
  edit.replace(doc.uri, new vscode.Range(0, 0, doc.lineCount, 0), text);
  assert.ok(await vscode.workspace.applyEdit(edit));
}

/** A fresh scheme per test: a scheme can only be registered once, and the real extension (also active in this host) already owns `beadweaver-bead`. */
let schemeCounter = 0;
const nextScheme = () => `bw-test-bead-field-${++schemeCounter}`;

suite('beadFieldDocs', () => {
  setup(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));
  teardown(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));

  test('Edit Acceptance Criteria opens one editor whose text equals the stored value; opening it again focuses the same editor', async () => {
    const store: Store = { 'bw-x': issue('bw-x', { acceptanceCriteria: 'Stored criteria.' }) };
    const { backend, docs } = makeBackend(store);
    const actions = new IssueActions({ backend, ui: makeUi().ui, refresh: () => {} });
    const scheme = nextScheme();
    const provider = new BeadFieldDocs(docs, actions, makeDocsUi(), scheme);
    const registration = vscode.workspace.registerFileSystemProvider(scheme, provider);
    try {
      await provider.open('bw-x', 'acceptanceCriteria');
      const uri = beadFieldUri('bw-x', 'acceptanceCriteria', scheme);
      const doc = await vscode.workspace.openTextDocument(uri);
      assert.strictEqual(doc.getText(), 'Stored criteria.');

      const tabCount = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => (t.input as { uri?: vscode.Uri })?.uri?.toString() === uri.toString()).length;
      assert.strictEqual(await settledAt(tabCount, 1), 1);

      await provider.open('bw-x', 'acceptanceCriteria');
      assert.strictEqual(await settledAt(tabCount, 1), 1);
      const doc2 = await vscode.workspace.openTextDocument(uri);
      assert.strictEqual(doc, doc2);
    } finally {
      registration.dispose();
    }
  });

  test('saving edited text calls updateText exactly once and leaves the document clean; a backend error leaves it dirty and shows the error', async () => {
    const store: Store = { 'bw-x': issue('bw-x', { acceptanceCriteria: 'Stored criteria.' }) };
    const { backend, docs, calls } = makeBackend(store);
    const actions = new IssueActions({ backend, ui: makeUi().ui, refresh: () => {} });
    const docsUi = makeDocsUi();
    const scheme = nextScheme();
    const provider = new BeadFieldDocs(docs, actions, docsUi, scheme);
    const registration = vscode.workspace.registerFileSystemProvider(scheme, provider);
    try {
      await provider.open('bw-x', 'acceptanceCriteria');
      const uri = beadFieldUri('bw-x', 'acceptanceCriteria', scheme);
      const doc = await vscode.workspace.openTextDocument(uri);
      await setText(doc, 'Edited criteria.');
      assert.strictEqual(doc.isDirty, true);

      assert.strictEqual(await doc.save(), true);
      assert.strictEqual(doc.isDirty, false);
      assert.strictEqual(calls.filter((c) => c.startsWith('updateText')).length, 1);
      assert.strictEqual(calls[0], 'updateText bw-x acceptanceCriteria Edited criteria.');
      assert.strictEqual(store['bw-x'].acceptanceCriteria, 'Edited criteria.');

      // A second, failing save: the backend throws, the document stays dirty, and the error is reported.
      calls.push('FAIL from here on');
      await setText(doc, 'Edited again.');
      assert.strictEqual(doc.isDirty, true);
      assert.strictEqual(await doc.save(), false);
      assert.strictEqual(doc.isDirty, true);
      assert.ok(docsUi.errors.some((m) => m.includes('bw-x')));
    } finally {
      registration.dispose();
    }
  });

  test('a stale stored value refuses the save and offers Compare and Overwrite; Overwrite writes, Compare opens a diff and writes nothing', async () => {
    const store: Store = { 'bw-x': issue('bw-x', { acceptanceCriteria: 'Stored criteria.' }) };
    const { backend, docs, calls } = makeBackend(store);
    const actions = new IssueActions({ backend, ui: makeUi().ui, refresh: () => {} });
    const docsUi = makeDocsUi();
    const scheme = nextScheme();
    const provider = new BeadFieldDocs(docs, actions, docsUi, scheme);
    const registration = vscode.workspace.registerFileSystemProvider(scheme, provider);
    try {
      await provider.open('bw-x', 'acceptanceCriteria');
      const uri = beadFieldUri('bw-x', 'acceptanceCriteria', scheme);
      const doc = await vscode.workspace.openTextDocument(uri);
      await setText(doc, 'My edit.');

      // Someone else changed the stored value after this document was opened.
      store['bw-x'] = { ...store['bw-x'], acceptanceCriteria: 'Changed elsewhere.' };

      // Compare: refuses the write, opens a diff of stored vs. edited, and the document stays dirty.
      docsUi.conflictChoice.value = 'compare';
      assert.strictEqual(await doc.save(), false);
      assert.strictEqual(doc.isDirty, true);
      assert.strictEqual(calls.filter((c) => c.startsWith('updateText')).length, 0);
      assert.deepStrictEqual(docsUi.diffs, [{ stored: 'Changed elsewhere.', edited: 'My edit.' }]);
      assert.strictEqual(store['bw-x'].acceptanceCriteria, 'Changed elsewhere.');

      // Overwrite: writes the edited text despite the newer stored value.
      docsUi.conflictChoice.value = 'overwrite';
      assert.strictEqual(await doc.save(), true);
      assert.strictEqual(doc.isDirty, false);
      assert.strictEqual(calls.filter((c) => c.startsWith('updateText')).length, 1);
      assert.strictEqual(store['bw-x'].acceptanceCriteria, 'My edit.');
    } finally {
      registration.dispose();
    }
  });

  test('closing a dirty document without saving calls no write', async () => {
    const store: Store = { 'bw-x': issue('bw-x', { acceptanceCriteria: 'Stored criteria.' }) };
    const { backend, docs, calls } = makeBackend(store);
    const actions = new IssueActions({ backend, ui: makeUi().ui, refresh: () => {} });
    const scheme = nextScheme();
    const provider = new BeadFieldDocs(docs, actions, makeDocsUi(), scheme);
    const registration = vscode.workspace.registerFileSystemProvider(scheme, provider);
    try {
      await provider.open('bw-x', 'acceptanceCriteria');
      const uri = beadFieldUri('bw-x', 'acceptanceCriteria', scheme);
      const doc = await vscode.workspace.openTextDocument(uri);
      await setText(doc, 'Never saved.');
      assert.strictEqual(doc.isDirty, true);
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      assert.strictEqual(calls.filter((c) => c.startsWith('updateText')).length, 0);
      assert.strictEqual(store['bw-x'].acceptanceCriteria, 'Stored criteria.');
    } finally {
      registration.dispose();
    }
  });

  test('on a bead claimed by a live session, save asks confirm first; a no writes nothing and leaves the document dirty', async () => {
    const store: Store = {
      'bw-x': issue('bw-x', { acceptanceCriteria: 'Stored criteria.', status: 'in_progress', metadata: { claude_session_id: 'sess-1' } }),
    };
    const { backend, docs, calls } = makeBackend(store);
    const { ui, confirmAnswer, asked } = makeUi();
    const actions = new IssueActions({ backend, ui, refresh: () => {} });
    const scheme = nextScheme();
    const provider = new BeadFieldDocs(docs, actions, makeDocsUi(), scheme);
    const registration = vscode.workspace.registerFileSystemProvider(scheme, provider);
    try {
      await provider.open('bw-x', 'acceptanceCriteria');
      const uri = beadFieldUri('bw-x', 'acceptanceCriteria', scheme);
      const doc = await vscode.workspace.openTextDocument(uri);
      await setText(doc, 'Edited criteria.');

      confirmAnswer.value = false;
      assert.strictEqual(await doc.save(), false);
      assert.strictEqual(doc.isDirty, true);
      assert.strictEqual(calls.filter((c) => c.startsWith('updateText')).length, 0);
      assert.ok(asked.some((m) => m.includes('sess-1')));
      assert.strictEqual(store['bw-x'].acceptanceCriteria, 'Stored criteria.');

      confirmAnswer.value = true;
      assert.strictEqual(await doc.save(), true);
      assert.strictEqual(doc.isDirty, false);
      assert.strictEqual(calls.filter((c) => c.startsWith('updateText')).length, 1);
      assert.strictEqual(store['bw-x'].acceptanceCriteria, 'Edited criteria.');
    } finally {
      registration.dispose();
    }
  });
});
