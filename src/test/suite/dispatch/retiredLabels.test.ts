import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

/**
 * bw-eptd.6 AC3: `dispatch-human` and `dispatch-submitted` are retired. The extension only reads them (the model shows
 * them until the reconciler's R10 migrates them) and the kit never writes them: no source file adds either label.
 */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');

function sources(dir: string, skip: (rel: string) => boolean): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (skip(rel)) {
      continue;
    }
    if (entry.isDirectory()) {
      out.push(...sources(rel, skip));
    } else if (/\.(ts|js)$/.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

const RETIRED = ['dispatch-human', 'dispatch-submitted'];
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

suite('retired labels: no source file writes dispatch-human or dispatch-submitted (bw-eptd.6 AC3)', () => {
  const extension = sources('src', (rel) => rel.startsWith('src/test'));
  const kit = [...sources('kit/hooks', () => false), ...sources('scripts/dispatch', (rel) => rel.endsWith('.test.js'))];

  test('the extension spells the labels only in conventions.ts, as read-only LEGACY_ constants', () => {
    const spelled = extension.filter((rel) => RETIRED.some((l) => read(rel).includes(`'${l}'`)));
    assert.deepStrictEqual(spelled, ['src/dispatch/conventions.ts']);
    const conventions = read('src/dispatch/conventions.ts');
    assert.match(conventions, /export const LEGACY_LABEL_HUMAN = 'dispatch-human';/);
    assert.match(conventions, /export const LEGACY_LABEL_SUBMITTED = 'dispatch-submitted';/);
  });

  test('no extension source adds a LEGACY_ label: they are only read, and removed by R10', () => {
    const adds = /(addLabel|markWaiting)\([^)]*LEGACY_LABEL_(HUMAN|SUBMITTED)|relabel\([^,]+,\s*LEGACY_LABEL_(HUMAN|SUBMITTED)|addLabels:\s*\[[^\]]*LEGACY_LABEL_(HUMAN|SUBMITTED)|to:\s*LEGACY_LABEL_(HUMAN|SUBMITTED)/;
    for (const rel of extension) {
      assert.ok(!adds.test(read(rel)), `${rel} writes a retired label`);
    }
    const users = extension.filter((rel) => /LEGACY_LABEL_(HUMAN|SUBMITTED)/.test(read(rel))).sort();
    assert.deepStrictEqual(users, ['src/dispatch/conventions.ts', 'src/dispatch/lifecycle.ts', 'src/dispatch/model/dispatch.ts', 'src/dispatch/reconcile.ts']); // lifecycle.ts lists them as sources a bead may leave, never a destination
  });

  test('the kit hooks and the dispatch scripts never name either label', () => {
    for (const rel of kit) {
      for (const label of RETIRED) {
        assert.ok(!read(rel).includes(`'${label}'`), `${rel} names ${label}`);
      }
    }
  });
});
