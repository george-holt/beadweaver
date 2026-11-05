import * as assert from 'assert';
import { fieldsOf } from '../../../views/beadFormModel';
import { BEAD_FORM_STYLE, TEXTAREA_HEIGHTS, renderBeadForm } from '../../../views/beadForm';
import { Issue } from '../../../backend/types';

function issue(over: Partial<Issue> = {}): Issue {
  return { id: 'bw-1', title: 'Title', status: 'open', priority: 1, issueType: 'task', dependencies: [], ...over };
}

suite('renderBeadForm labels (bw-mxvu)', () => {
  test('the Labels field holds user labels only; a system label is neither shown nor submitted', () => {
    const fields = fieldsOf(issue({ labels: ['design-review', 'dispatch-running', 'hold', 'ui'] }));
    assert.deepStrictEqual(fields.labels, ['design-review', 'ui']);
    const html = renderBeadForm(fields, { kind: 'edit', id: 'bw-1' });
    assert.ok(html.includes('id="bf-labels" value="design-review, ui"'));
    assert.ok(!html.includes('dispatch-running" '), 'the dispatcher\'s label is not an input value');
  });

  test('existing labels not yet on the bead are offered as add buttons; ones it has are not', () => {
    const html = renderBeadForm(fieldsOf(issue({ labels: ['ui'] })), { kind: 'edit', id: 'bw-1' }, ['bug', 'ui']);
    assert.ok(html.includes('data-add-label="bug"'));
    assert.ok(!html.includes('data-add-label="ui"'));
  });

  test('no known labels, no suggestion row; a hostile name is escaped', () => {
    assert.ok(!renderBeadForm(fieldsOf(issue()), { kind: 'create' }).includes('label-suggest'));
    const html = renderBeadForm(fieldsOf(issue()), { kind: 'create' }, ['"><img src=x>']);
    assert.ok(!html.includes('<img src=x>'));
  });
});

suite('renderBeadForm judgments (bw-1wr.16)', () => {
  test('edit mode has value, flywheel and size selects offering 1-5 with the own value selected', () => {
    const html = renderBeadForm(fieldsOf(issue({ metadata: { rank_value: '4' } })), { kind: 'edit', id: 'bw-1' });
    for (const id of ['bf-value', 'bf-flywheel', 'bf-size']) {
      assert.ok(html.includes(`id="${id}"`), id);
    }
    assert.match(html, /id="bf-value"[^>]*><option value=""[^>]*>not set<\/option>.*<option value="4" selected>4<\/option>/);
    assert.ok(!html.includes('data-inherited'));
  });

  test('a key with no own value but an epic value is marked inherited, with the epic\'s number in the blank option', () => {
    const html = renderBeadForm(fieldsOf(issue({ metadata: { rank_flywheel: '2' } })), { kind: 'edit', id: 'bw-1' }, [], { value: 4, flywheel: 5 });
    assert.match(html, /id="bf-value"[^>]*data-inherited="true"[^>]*><option value="" selected>inherited 4<\/option>/);
    assert.ok(!/id="bf-flywheel"[^>]*data-inherited/.test(html), 'an own value is not marked inherited');
    assert.ok(!/id="bf-size"[^>]*data-inherited/.test(html), 'nothing to inherit for size');
  });

  test('create mode has no judgment fields', () => {
    assert.ok(!renderBeadForm(fieldsOf(issue()), { kind: 'create' }).includes('bf-value'));
  });
});

suite('renderBeadForm', () => {
  test('every editable field is present as an input, select or textarea (bw-yzwf.11 AC1)', () => {
    const html = renderBeadForm(
      fieldsOf(issue({ assignee: 'Ann', description: 'D', acceptanceCriteria: 'AC', design: 'DE', notes: 'N', labels: ['a'], parent: 'bw-epic' })),
      { kind: 'edit', id: 'bw-1' },
    );
    for (const id of ['bf-title', 'bf-type', 'bf-priority', 'bf-status', 'bf-assignee', 'bf-description', 'bf-acceptanceCriteria', 'bf-design', 'bf-notes', 'bf-labels', 'bf-parent']) {
      assert.ok(html.includes(`id="${id}"`), id);
    }
    assert.ok(html.includes('id="bf-dependencies"'));
    assert.ok(html.includes('id="bf-save"'));
    assert.ok(html.includes('id="bf-delete"'), 'edit mode offers Delete');
  });

  test('each long-text field gets its own starting height, not one shared height (bw-yzwf.13 AC1)', () => {
    const ids = ['bf-description', 'bf-acceptanceCriteria', 'bf-design', 'bf-notes'];
    for (const id of ids) {
      const rule = new RegExp(`#${id} \\{ min-height: ${TEXTAREA_HEIGHTS[id].replace('.', '\\.')}; \\}`);
      assert.match(BEAD_FORM_STYLE, rule, id);
    }
    assert.strictEqual(new Set(ids.map((id) => TEXTAREA_HEIGHTS[id])).size, ids.length, 'no two long-text fields share a height');
    const em = (id: string) => parseFloat(TEXTAREA_HEIGHTS[id]);
    assert.ok(em('bf-description') > em('bf-acceptanceCriteria') && em('bf-acceptanceCriteria') > em('bf-design') && em('bf-design') > em('bf-notes'),
      'description, the longest typical field, starts tallest; notes shortest');
    assert.ok(em('bf-notes') >= 5, 'even the shortest shows several lines');
  });

  test('single-line inputs, selects and labels are comfortably sized (bw-yzwf.13 AC2)', () => {
    assert.match(BEAD_FORM_STYLE, /\.bead-form input\[type="text"\], \.bead-form select \{ min-height: 28px;/);
    assert.match(BEAD_FORM_STYLE, /\.bead-form label \{[^}]*font-size: var\(--fs-body\)/, 'labels at body size, not the smaller meta size');
    assert.match(BEAD_FORM_STYLE, /\.bead-form table\.dep-rows select \{ min-width: 150px; \}/, 'the dependency type select is wide enough for its longest type');
  });

  test('a status/type outside the known list is kept selected, not silently coerced to the first option', () => {
    const html = renderBeadForm(fieldsOf(issue({ status: 'custom-status', issueType: 'custom-type' })), { kind: 'edit', id: 'bw-1' });
    assert.match(html, /<option value="custom-status" selected>custom-status<\/option>/);
    assert.match(html, /<option value="custom-type" selected>custom-type<\/option>/);
  });

  test('a dependency type outside the known list is kept as the selected option, not coerced', () => {
    const html = renderBeadForm(fieldsOf(issue({ dependencies: [{ dependsOnId: 'bw-2', type: 'custom-rel' }] })), { kind: 'edit', id: 'bw-1' });
    assert.match(html, /<option value="custom-rel" selected>custom-rel<\/option>/);
  });

  test('create mode has no Delete button and uses Create as the submit label', () => {
    const html = renderBeadForm(fieldsOf(issue({ title: '' })), { kind: 'create' });
    assert.ok(!html.includes('id="bf-delete"'));
    assert.ok(!html.includes('id="bf-reload"'));
    assert.ok(/id="bf-save">Create</.test(html));
  });

  test("New Child Bead…'s locked parent is shown, disabled, and not editable", () => {
    const html = renderBeadForm(fieldsOf(issue({ title: '' })), { kind: 'create', parent: 'bw-epic', parentLocked: true });
    assert.match(html, /id="bf-parent" value="bw-epic" disabled/);
  });

  test('every field value is HTML-escaped', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const html = renderBeadForm(fieldsOf(issue({ title: evil, description: evil, labels: [evil] })), { kind: 'edit', id: 'bw-1' });
    assert.ok(!html.includes('<img'));
  });
});
