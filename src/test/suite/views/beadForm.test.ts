import * as assert from 'assert';
import { fieldsOf } from '../../../views/beadFormModel';
import { renderBeadForm } from '../../../views/beadForm';
import { Issue } from '../../../backend/types';

function issue(over: Partial<Issue> = {}): Issue {
  return { id: 'bw-1', title: 'Title', status: 'open', priority: 1, issueType: 'task', dependencies: [], ...over };
}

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
