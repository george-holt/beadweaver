import * as assert from 'assert';
import { preflightFinding, preflightMessage } from '../../../dispatch/preflight';

const ok = { missing: [] as const, signedIn: true, verifyCommands: ['npm test'] };

suite('preflight (bw-thax.1)', () => {
  test('all present: no message and no finding', () => {
    assert.strictEqual(preflightMessage(ok), '');
    assert.strictEqual(preflightFinding(ok), undefined);
  });

  test('git missing is named with its fix', () => {
    const m = preflightMessage({ ...ok, missing: ['git'] });
    assert.ok(m.includes('git is not installed') && m.includes('reload the window'), m);
  });

  test('bd missing is named with its fix', () => {
    const m = preflightMessage({ ...ok, missing: ['bd'] });
    assert.ok(m.includes('bd (Beads) is not installed') && m.includes('reload the window'), m);
  });

  test('claude missing is named with its fix', () => {
    const m = preflightMessage({ ...ok, missing: ['claude'] });
    assert.ok(m.includes('Claude Code is not installed') && m.includes('reload the window'), m);
  });

  test('signed out is named with its fix; unknown sign-in says nothing', () => {
    const m = preflightMessage({ ...ok, signedIn: false });
    assert.ok(m.includes('Claude Code is not signed in') && m.includes('/login'), m);
    assert.strictEqual(preflightMessage({ ...ok, signedIn: undefined }), '');
  });

  test('no verify commands is named with its fix', () => {
    const m = preflightMessage({ ...ok, verifyCommands: [] });
    assert.ok(m.includes('No verify commands are set') && m.includes('Beadweaver: Open Project Settings'), m);
  });

  test('everything missing is one message naming each, with no URL', () => {
    const m = preflightMessage({ missing: ['git', 'bd', 'claude'], signedIn: false, verifyCommands: [] });
    for (const s of ['git is not installed', 'bd (Beads) is not installed', 'Claude Code is not installed', 'not signed in', 'No verify commands']) {
      assert.ok(m.includes(s), `${s} in: ${m}`);
    }
    assert.ok(!/https?:\/\//.test(m), m);
    assert.strictEqual(m.split('\n').length, 1, 'one message, one line');
  });

  test('the finding blocks and carries the same message', () => {
    const f = preflightFinding({ ...ok, missing: ['git'] });
    assert.strictEqual(f?.severity, 'blocks');
    assert.strictEqual(f?.code, 'preflight');
    assert.strictEqual(f?.message, preflightMessage({ ...ok, missing: ['git'] }));
  });
});
