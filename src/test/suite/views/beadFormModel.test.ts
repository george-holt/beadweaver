import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { BeadFormFields, fieldsOf, inheritedOf, planBeadSave } from '../../../views/beadFormModel';

function issue(overrides: Partial<Issue> = {}): Issue {
  return {
    id: 'bw-aaaa',
    title: 'Title',
    status: 'open',
    priority: 1,
    issueType: 'task',
    dependencies: [],
    ...overrides,
  };
}

suite('beadFormModel', () => {
  suite('fieldsOf', () => {
    test('reads every editable field, defaulting unset optionals to empty', () => {
      const fields = fieldsOf(issue());
      assert.deepStrictEqual(fields, {
        value: '',
        flywheel: '',
        size: '',
        title: 'Title',
        issueType: 'task',
        priority: 1,
        status: 'open',
        assignee: '',
        description: '',
        acceptanceCriteria: '',
        design: '',
        notes: '',
        labels: [],
        parent: '',
        dependencies: [],
      });
    });

    test('carries assignee, parent, labels and dependencies when set', () => {
      const fields = fieldsOf(
        issue({
          assignee: 'george',
          parent: 'bw-epic',
          labels: ['x', 'y'],
          dependencies: [{ dependsOnId: 'bw-bbbb', type: 'blocks' }],
        }),
      );
      assert.strictEqual(fields.assignee, 'george');
      assert.strictEqual(fields.parent, 'bw-epic');
      assert.deepStrictEqual(fields.labels, ['x', 'y']);
      assert.deepStrictEqual(fields.dependencies, [{ dependsOnId: 'bw-bbbb', type: 'blocks' }]);
    });
  });

  suite('planBeadSave', () => {
    const baseline = fieldsOf(issue());

    test('an id no listed bead has is still planned as parent and dependency, for the host and bd to check (bw-vpta)', () => {
      const submitted = { ...baseline, parent: 'bw-none', dependencies: [{ dependsOnId: 'bw-gone', type: 'blocks' }] };
      assert.deepStrictEqual(planBeadSave(baseline, baseline, submitted).writes, [
        { field: 'parent', value: 'bw-none' },
        { field: 'dependencies', add: [{ dependsOnId: 'bw-gone', type: 'blocks' }], remove: [] },
      ]);
    });

    test('no writes when submitted equals baseline', () => {
      const plan = planBeadSave(baseline, baseline, baseline);
      assert.deepStrictEqual(plan.writes, []);
      assert.deepStrictEqual(plan.conflicts, []);
    });

    test('a single changed single-value field becomes one write', () => {
      const submitted: BeadFormFields = { ...baseline, title: 'New title' };
      const plan = planBeadSave(baseline, baseline, submitted);
      assert.deepStrictEqual(plan.writes, [{ field: 'title', value: 'New title' }]);
      assert.deepStrictEqual(plan.conflicts, []);
    });

    test('several changed single-value fields each become their own write', () => {
      const submitted: BeadFormFields = { ...baseline, priority: 0, status: 'blocked', assignee: 'george' };
      const plan = planBeadSave(baseline, baseline, submitted);
      assert.deepStrictEqual(
        plan.writes.sort((a, b) => a.field.localeCompare(b.field)),
        [
          { field: 'assignee', value: 'george' },
          { field: 'priority', value: 0 },
          { field: 'status', value: 'blocked' },
        ].sort((a, b) => a.field.localeCompare(b.field)),
      );
    });

    test('a free-text field changed by the user, unchanged in the store, is written', () => {
      const submitted: BeadFormFields = { ...baseline, description: 'Written in the form' };
      const plan = planBeadSave(baseline, baseline, submitted);
      assert.deepStrictEqual(plan.writes, [{ field: 'description', value: 'Written in the form' }]);
    });

    test('a field changed by the user AND changed in the store since the form opened is a conflict, not a write', () => {
      const fresh: BeadFormFields = { ...baseline, description: 'Changed elsewhere' };
      const submitted: BeadFormFields = { ...baseline, description: 'Changed in the form' };
      const plan = planBeadSave(baseline, fresh, submitted);
      assert.deepStrictEqual(plan.writes, []);
      assert.strictEqual(plan.conflicts.length, 1);
      assert.strictEqual(plan.conflicts[0].field, 'description');
    });

    test('a field changed in the store but NOT touched by the user is not a conflict and is not written', () => {
      const fresh: BeadFormFields = { ...baseline, notes: 'Changed elsewhere' };
      const plan = planBeadSave(baseline, fresh, baseline);
      assert.deepStrictEqual(plan.writes, []);
      assert.deepStrictEqual(plan.conflicts, []);
    });

    test('one conflicting field does not block an unrelated field the user also changed', () => {
      const fresh: BeadFormFields = { ...baseline, description: 'Changed elsewhere' };
      const submitted: BeadFormFields = { ...baseline, description: 'Changed in the form', title: 'New title' };
      const plan = planBeadSave(baseline, fresh, submitted);
      assert.deepStrictEqual(plan.writes, [{ field: 'title', value: 'New title' }]);
      assert.strictEqual(plan.conflicts.length, 1);
      assert.strictEqual(plan.conflicts[0].field, 'description');
    });

    test('labels are diffed against the fresh read, not the baseline, since the write itself is idempotent', () => {
      const baselineWithLabel: BeadFormFields = { ...baseline, labels: ['a'] };
      const fresh: BeadFormFields = { ...baselineWithLabel, labels: ['a', 'added-elsewhere'] };
      const submitted: BeadFormFields = { ...baselineWithLabel, labels: ['a', 'added-elsewhere', 'added-in-form'] };
      const plan = planBeadSave(baselineWithLabel, fresh, submitted);
      assert.deepStrictEqual(plan.writes, [{ field: 'labels', value: ['a', 'added-elsewhere', 'added-in-form'] }]);
    });

    test('no label write when the submitted set already matches the fresh read', () => {
      const submitted: BeadFormFields = { ...baseline, labels: ['a'] };
      const fresh: BeadFormFields = { ...baseline, labels: ['a'] };
      const plan = planBeadSave(baseline, fresh, submitted);
      assert.deepStrictEqual(plan.writes, []);
    });

    test('dependencies are diffed against the fresh read into one add/remove write', () => {
      const withDep: BeadFormFields = { ...baseline, dependencies: [{ dependsOnId: 'bw-bbbb', type: 'blocks' }] };
      const submitted: BeadFormFields = { ...baseline, dependencies: [{ dependsOnId: 'bw-cccc', type: 'tracks' }] };
      const plan = planBeadSave(withDep, withDep, submitted);
      assert.deepStrictEqual(plan.writes, [
        { field: 'dependencies', add: [{ dependsOnId: 'bw-cccc', type: 'tracks' }], remove: [{ dependsOnId: 'bw-bbbb' }] },
      ]);
    });

    test('no dependency write when submitted matches the fresh read', () => {
      const withDep: BeadFormFields = { ...baseline, dependencies: [{ dependsOnId: 'bw-bbbb', type: 'blocks' }] };
      const plan = planBeadSave(withDep, withDep, withDep);
      assert.deepStrictEqual(plan.writes, []);
    });

    test('assignee cleared to empty writes undefined', () => {
      const withAssignee: BeadFormFields = { ...baseline, assignee: 'george' };
      const submitted: BeadFormFields = { ...withAssignee, assignee: '' };
      const plan = planBeadSave(withAssignee, withAssignee, submitted);
      assert.deepStrictEqual(plan.writes, [{ field: 'assignee', value: undefined }]);
    });

    test('parent cleared to empty writes undefined', () => {
      const withParent: BeadFormFields = { ...baseline, parent: 'bw-epic' };
      const submitted: BeadFormFields = { ...withParent, parent: '' };
      const plan = planBeadSave(withParent, withParent, submitted);
      assert.deepStrictEqual(plan.writes, [{ field: 'parent', value: undefined }]);
    });
  });

  suite('judgment fields: value, flywheel, size (bw-1wr.16)', () => {
    const judged = issue({ metadata: { rank_value: '4', rank_flywheel: 2, rank_size: 'x' } });
    const baseline = fieldsOf(judged);

    test('fieldsOf reads the own values; an invalid stored value reads as none', () => {
      assert.deepStrictEqual([baseline.value, baseline.flywheel, baseline.size], ['4', '2', '']);
    });

    test('a changed judgment is one write with the number; clearing it writes undefined', () => {
      const plan = planBeadSave(baseline, baseline, { ...baseline, value: '5', flywheel: '' });
      assert.deepStrictEqual(plan.writes, [
        { field: 'value', value: 5 },
        { field: 'flywheel', value: undefined },
      ]);
      assert.deepStrictEqual(plan.conflicts, []);
    });

    test('a judgment the store moved on since the form opened is a conflict, not a write; others still save', () => {
      const fresh: BeadFormFields = { ...baseline, value: '1' };
      const plan = planBeadSave(baseline, fresh, { ...baseline, value: '5', size: '3' });
      assert.deepStrictEqual(plan.conflicts.map((c) => c.field), ['value']);
      assert.deepStrictEqual(plan.writes, [{ field: 'size', value: 3 }]);
    });

    test('an untouched judgment is never written, even if the store moved on', () => {
      const plan = planBeadSave(baseline, { ...baseline, size: '5' }, baseline);
      assert.deepStrictEqual(plan.writes, []);
      assert.deepStrictEqual(plan.conflicts, []);
    });

    test('values outside 1-5 are refused and not written', () => {
      for (const bad of ['0', '6', '2.5', '-1', 'abc', '10']) {
        const plan = planBeadSave(baseline, baseline, { ...baseline, value: bad });
        assert.deepStrictEqual(plan.writes, [], bad);
        assert.deepStrictEqual(plan.refused.map((r) => r.field), ['value'], bad);
      }
    });

    test('a bead with no own judgment shows its epic\'s as inherited, and the form fields stay empty', () => {
      const bead = issue({ parent: 'bw-epic', metadata: { rank_flywheel: '5' } });
      const epic = issue({ id: 'bw-epic', issueType: 'epic', metadata: { rank_value: '4', rank_flywheel: '1', rank_size: '2' } });
      assert.deepStrictEqual(inheritedOf(bead, epic), { value: 4, size: 2 });
      assert.deepStrictEqual([fieldsOf(bead).value, fieldsOf(bead).flywheel, fieldsOf(bead).size], ['', '5', '']);
      assert.deepStrictEqual(inheritedOf(bead, undefined), {});
    });

    test('saving without touching inherited judgments writes nothing', () => {
      const bead = fieldsOf(issue({ parent: 'bw-epic' }));
      const plan = planBeadSave(bead, bead, bead);
      assert.deepStrictEqual(plan.writes, []);
      assert.deepStrictEqual(plan.refused, []);
    });
  });
});
