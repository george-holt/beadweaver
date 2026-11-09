import * as assert from 'assert';
import { searchBeads, runBeadSearch, type SearchDeps, type SearchModel } from '../../../views/beadSearch';

// bw-fffn: the sidebar search box finds beads by id and title, open, epic and closed alike.

const model: SearchModel = {
  items: [
    { id: 'bw-kdnq', title: 'Fix the merge queue', issueType: 'task' },
    { id: 'bw-abcd', title: 'Sidebar search box', issueType: 'feature' },
  ],
  epics: [{ id: 'bw-epic', title: 'Merge hardening' }],
  closedItems: [{ id: 'bw-done', title: 'Old merge wrapper', issueType: 'task' }],
};

function deps(over: Partial<SearchDeps> = {}) {
  const calls = { shown: [] as string[], told: [] as string[], picked: [] as string[][] };
  const d: SearchDeps = {
    model: () => model,
    show: async (id) => void calls.shown.push(id),
    pick: async (ids) => (calls.picked.push(ids.map((m) => m.id)), ids[1]?.id),
    inform: (m) => void calls.told.push(m),
    ...over,
  };
  return { d, calls };
}

suite('bead search matching (bw-fffn)', () => {
  test('AC3: a bead id matches that bead alone', () => {
    assert.deepStrictEqual(searchBeads(model, 'bw-kdnq').map((m) => m.id), ['bw-kdnq']);
  });

  test('AC3: a title fragment matches case-insensitively, open beads first, then epics, then closed (AC4)', () => {
    assert.deepStrictEqual(searchBeads(model, 'MERGE').map((m) => m.id), ['bw-kdnq', 'bw-epic', 'bw-done']);
  });

  test('AC4: a closed bead is found by its id and by its title', () => {
    assert.deepStrictEqual(searchBeads(model, 'bw-done').map((m) => m.id), ['bw-done']);
    assert.deepStrictEqual(searchBeads(model, 'old merge').map((m) => m.id), ['bw-done']);
  });

  test('AC2: pasted whitespace is trimmed and an empty or blank box matches nothing', () => {
    assert.deepStrictEqual(searchBeads(model, '  bw-abcd \n').map((m) => m.id), ['bw-abcd']);
    assert.deepStrictEqual(searchBeads(model, ''), []);
    assert.deepStrictEqual(searchBeads(model, '   '), []);
  });

  test('every word must appear in the id or title', () => {
    assert.deepStrictEqual(searchBeads(model, 'merge queue').map((m) => m.id), ['bw-kdnq']);
  });
});

suite('bead search action (bw-fffn)', () => {
  test('AC2: an empty box does nothing', async () => {
    const { d, calls } = deps();
    await runBeadSearch('  ', d);
    assert.deepStrictEqual(calls, { shown: [], told: [], picked: [] });
  });

  test('AC3: one match opens that bead through show', async () => {
    const { d, calls } = deps();
    await runBeadSearch('bw-kdnq', d);
    assert.deepStrictEqual(calls.shown, ['bw-kdnq']);
    assert.deepStrictEqual(calls.picked, []);
  });

  test('AC3: several matches show a pick list, and the chosen one opens', async () => {
    const { d, calls } = deps();
    await runBeadSearch('merge', d);
    assert.deepStrictEqual(calls.picked, [['bw-kdnq', 'bw-epic', 'bw-done']]);
    assert.deepStrictEqual(calls.shown, ['bw-epic']);
  });

  test('AC3: a cancelled pick list opens nothing', async () => {
    const { d, calls } = deps({ pick: async () => undefined });
    await runBeadSearch('merge', d);
    assert.deepStrictEqual(calls.shown, []);
  });

  test('AC3: no match says so in one line that names the searched text', async () => {
    const { d, calls } = deps();
    await runBeadSearch('  zzz  ', d);
    assert.deepStrictEqual(calls.told, ['No bead matches "zzz".']);
    assert.deepStrictEqual(calls.shown, []);
  });

  test('before the beads are read it says so rather than "no match"', async () => {
    const { d, calls } = deps({ model: () => undefined });
    await runBeadSearch('bw-kdnq', d);
    assert.strictEqual(calls.told.length, 1);
    assert.match(calls.told[0], /still reading/);
  });
});
