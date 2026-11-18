import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { HANDOFF_KEYS } from '../../../dispatch/conventions';
import { DATA_HOMES, EVENT_PLACEMENT, METADATA_PLACEMENT, STATE_TO_BEAD } from '../../../dispatch/dataPlacement';
import { EVENT_KINDS } from '../../../dispatch/events';
import { isLocalEvent } from '../../../backend/localEvents';

/**
 * Data placement (bw-turs, docs/design/data-placement.md): every bead metadata key and event kind has a home. A key or
 * kind added without a row in src/dispatch/dataPlacement.ts fails here, so the choice is made when it is added.
 */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const SRC = path.join(ROOT, 'src');
const PAGE = path.join(ROOT, 'docs', 'design', 'data-placement.md');

function tsFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== 'test') { tsFiles(p, out); }
    } else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) {
      out.push(p);
    }
  }
  return out;
}

/** The value of every `export const META_X = '...'` in the non-test source under `srcDir`, with the file that declares it. */
export function metaKeysDeclared(srcDir: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const file of tsFiles(srcDir)) {
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/export const META_[A-Z0-9_]+\s*=\s*'([^']+)'/g)) {
      found.set(m[1], path.relative(srcDir, file).split(path.sep).join('/'));
    }
  }
  return found;
}

/** Keys and kinds with no row in the tables. */
export function unassigned(keys: Iterable<string>, kinds: Iterable<string>): string[] {
  return [
    ...[...keys].filter((k) => !Object.prototype.hasOwnProperty.call(METADATA_PLACEMENT, k)).map((k) => `metadata key ${k}`),
    ...[...kinds].filter((k) => !Object.prototype.hasOwnProperty.call(EVENT_PLACEMENT, k)).map((k) => `event kind ${k}`),
  ];
}

suite('data placement (bw-turs)', () => {
  test('every META_ constant, handoff key and event kind has a home', () => {
    const keys = [...metaKeysDeclared(SRC).keys(), ...HANDOFF_KEYS];
    assert.ok(keys.length > 50, `expected to find the META_ constants, found ${keys.length}`);
    assert.deepStrictEqual(unassigned(keys, EVENT_KINDS), []);
  });

  test('an unassigned key or kind is reported', () => {
    assert.deepStrictEqual(unassigned(['merged_commit', 'brand_new_key'], ['verify', 'brand-new-kind']), ['metadata key brand_new_key', 'event kind brand-new-kind']);
  });

  test('every row names a real home and a reason, and no row is for a key that does not exist', () => {
    const known = new Set<string>([...metaKeysDeclared(SRC).keys(), ...HANDOFF_KEYS]);
    // Written by the kit hooks and the pack, not declared as a META_ constant in src/.
    const external = ['decision', 'handoff_at', 'git_branch', 'git_worktree_path', 'git_repo_root', 'git_workspaces', 'git_declared_repos', 'gc.claimed_at', 'gc.session_id'];
    // No longer a bead key at all (bw-akqa): held in <beads dir>/bw-coord/, src/dispatch/verifyClaimFile.ts. The row says where it went.
    external.push('verify_claim');
    for (const [key, p] of [...Object.entries(METADATA_PLACEMENT), ...Object.entries(EVENT_PLACEMENT)]) {
      assert.ok(DATA_HOMES.includes(p.home), `${key}: unknown home ${p.home}`);
      assert.ok(p.why.trim() !== '', `${key}: no reason`);
    }
    for (const key of Object.keys(METADATA_PLACEMENT)) {
      assert.ok(known.has(key) || external.includes(key), `${key} is in the table but nothing declares it`);
    }
  });

  test('the pack and the handoff keys stay on the bead', () => {
    for (const key of ['git_branch', 'git_worktree_path', ...HANDOFF_KEYS]) {
      assert.strictEqual(METADATA_PLACEMENT[key].home, 'bead', key);
    }
  });

  test('an event kind\'s home agrees with where isLocalEvent routes it', () => {
    for (const kind of EVENT_KINDS) {
      const text = `bw-event ${JSON.stringify({ v: 1, at: '2026-11-17T00:00:00Z', kind, to: 'running' })}`;
      assert.strictEqual(isLocalEvent(text), EVENT_PLACEMENT[kind].home === 'journal', `${kind}`);
    }
    for (const to of ['queued', 'running', 'verifying', ...STATE_TO_BEAD]) {
      const text = `bw-event ${JSON.stringify({ v: 1, at: '2026-11-17T00:00:00Z', kind: 'state', to })}`;
      assert.strictEqual(isLocalEvent(text), !STATE_TO_BEAD.includes(to), `state to ${to}`);
    }
  });

  test('the spec page lists every key and event kind with its home', () => {
    const page = fs.readFileSync(PAGE, 'utf8');
    for (const [key, p] of [...Object.entries(METADATA_PLACEMENT), ...Object.entries(EVENT_PLACEMENT)]) {
      assert.ok(page.includes(`\`${key}\``), `${key} is missing from data-placement.md`);
      void p;
    }
    for (const home of DATA_HOMES) {
      assert.ok(page.includes(home), `home ${home} is not on the page`);
    }
  });
});
