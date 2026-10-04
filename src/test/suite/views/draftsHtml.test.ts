import * as assert from 'assert';
import * as vm from 'vm';
import { renderDrafts } from '../../../views/draftsHtml';
import { DraftItem } from '../../../views/draftsModel';

const d = (id: string, over: Partial<DraftItem> = {}): DraftItem => ({ id, title: `T ${id}`, type: 'task', ...over });

suite('renderDrafts', () => {
  test('each draft gets an Approve button carrying its id', () => {
    const h = renderDrafts([d('bw-a'), d('bw-b')], 'n0nce');
    assert.ok(/<button[^>]*data-approve="bw-a"/.test(h), h);
    assert.ok(/<button[^>]*data-approve="bw-b"/.test(h), h);
  });

  test('no drafts says so and has no button', () => {
    const h = renderDrafts([], 'n');
    assert.ok(h.includes('No drafts'));
    assert.ok(!h.includes('data-approve="'));
  });

  test('CSP allows only the nonce-tagged script, which is valid JavaScript', () => {
    const h = renderDrafts([d('bw-a')], 'abc123');
    assert.ok(h.includes(`script-src 'nonce-abc123'`));
    assert.doesNotThrow(() => new vm.Script(/<script nonce="abc123">([\s\S]*)<\/script>/.exec(h)![1]));
  });

  test('ids and titles from the store are escaped', () => {
    const h = renderDrafts([d('x"><img src=a>', { title: '<b>t</b>' })], 'n');
    assert.ok(!h.includes('<img src=a>') && !h.includes('<b>t</b>'));
  });

  test('without a nonce the page is static: no script, no button', () => {
    assert.ok(!/<script|<button/.test(renderDrafts([d('bw-a')])));
  });
});
