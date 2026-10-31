import * as assert from 'assert';
import { knownLabelNames, labelCounts, labelPickItems } from '../../../views/labelsModel';

suite('labelsModel (bw-mxvu)', () => {
  const issues = [
    { labels: ['design-review', 'ui', 'dispatch-running'] },
    { labels: ['design-review', 'hold', 'pool:local-model'] },
    { labels: ['design-review', 'design-review', 'bug'] },
    { labels: undefined },
    {},
  ];

  test('labelCounts counts beads per user label, most-used first, ties alphabetical, system labels out', () => {
    assert.deepStrictEqual(labelCounts(issues), [
      { label: 'design-review', count: 3 },
      { label: 'bug', count: 1 },
      { label: 'ui', count: 1 },
    ]);
  });

  test('a label repeated on one bead counts once', () => {
    assert.deepStrictEqual(labelCounts([{ labels: ['a', 'a'] }]), [{ label: 'a', count: 1 }]);
  });

  test('no beads, or none with user labels, gives none', () => {
    assert.deepStrictEqual(labelCounts([]), []);
    assert.deepStrictEqual(labelCounts([{ labels: ['draft'] }]), []);
  });

  test('labelPickItems pairs each label with its bead count', () => {
    assert.deepStrictEqual(labelPickItems(issues), [
      { label: 'design-review', description: '3 beads' },
      { label: 'bug', description: '1 bead' },
      { label: 'ui', description: '1 bead' },
    ]);
  });

  test('knownLabelNames is the same set, alphabetical', () => {
    assert.deepStrictEqual(knownLabelNames(issues), ['bug', 'design-review', 'ui']);
  });
});
