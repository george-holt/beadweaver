import * as assert from 'assert';
import {
  SlingRecord,
  approvedReviewCriteria,
  decodeSling,
  encodeSling,
  poolFromWaitReason,
  poolHolderFromWaitReason,
  unapprovedReviewCriteria,
  waitReasonPool,
  WAIT_REASON_BLOCKED,
  WAIT_REASON_SESSIONS,
} from '../../../dispatch/conventions';
import { reviewCriteriaOf } from '../../../dispatch/verify';

/**
 * Round-trip and partition invariants for the encodings a merge decision rests on (bw-jztx.9, the bw-yyqq technique:
 * a loop over generated inputs rather than a hand-picked example). Inputs come from a seeded generator, so a failure
 * names the same input on every run.
 */

/** mulberry32: a small seeded PRNG, so the generated inputs are the same on every run. */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const int = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const word = (r: () => number, alphabet: string, min: number, max: number) =>
  Array.from({ length: int(r, min, max) }, () => alphabet[Math.floor(r() * alphabet.length)]).join('');

const NAME_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_';
const AWKWARD = [0, 1, -1, 0.5, 0.1 + 0.2, 1e21, 1e-7, 123456789.123456789, Number.MAX_SAFE_INTEGER, Number.MIN_VALUE, -2.5e-10];

function slingRecord(r: () => number): SlingRecord {
  const at = new Date(Date.UTC(2020, 0, 1) + Math.floor(r() * 3e11)).toISOString();
  const rec: SlingRecord = { at: r() < 0.3 ? at.replace(/\.\d+Z$/, 'Z') : at };
  if (r() < 0.7) {
    rec.rank = int(r, 1, 500);
  }
  const n = r() < 0.4 ? 0 : int(r, 1, 6);
  if (n > 0) {
    rec.score = {};
    for (let i = 0; i < n; i++) {
      rec.score[word(r, NAME_CHARS, 1, 12)] = r() < 0.5 ? pick(r, AWKWARD) : (r() - 0.5) * 10 ** int(r, -8, 15);
    }
  }
  return rec;
}

suite('sling record round trip (bw-jztx.9)', () => {
  test('decodeSling(encodeSling(x)) equals x for 500 generated records', () => {
    const r = rng(1);
    for (let i = 0; i < 500; i++) {
      const rec = slingRecord(r);
      const text = encodeSling(rec);
      assert.deepStrictEqual(decodeSling(text), rec, `record ${JSON.stringify(rec)} encoded as ${text}`);
    }
  });

  test('every encoding stays inside the character set bd accepts for metadata values', () => {
    const r = rng(2);
    for (let i = 0; i < 500; i++) {
      const text = encodeSling(slingRecord(r));
      assert.match(text, /^[A-Za-z0-9._:/@+-]+$/, text);
    }
  });

  test('re-encoding a decoded record gives the same text', () => {
    const r = rng(3);
    for (let i = 0; i < 300; i++) {
      const text = encodeSling(slingRecord(r));
      assert.strictEqual(encodeSling(decodeSling(text)!), text);
    }
  });
});

suite('pool wait reason round trip (bw-jztx.9)', () => {
  test('poolFromWaitReason(waitReasonPool(name, holder)) is the name, and the holder reads back', () => {
    const r = rng(4);
    for (let i = 0; i < 300; i++) {
      const name = word(r, 'abcdefghijklmnopqrstuvwxyz0123456789-_.', 1, 20);
      const holder = r() < 0.5 ? undefined : { id: `bw-${word(r, 'abcdefghjkmnpqrstuvwxyz', 4, 4)}`, state: pick(r, ['failed', 'running', 'waiting', 'needs-merge']) };
      assert.strictEqual(poolFromWaitReason(waitReasonPool(name)), name);
      assert.strictEqual(poolHolderFromWaitReason(waitReasonPool(name)), undefined);
      // A value in the legacy format (never written now) still reads back.
      const reason = holder ? `${waitReasonPool(name)} held by ${holder.id} (${holder.state})` : waitReasonPool(name);
      assert.strictEqual(poolFromWaitReason(reason), name, reason);
      assert.strictEqual(poolHolderFromWaitReason(reason), holder ? `${holder.id} (${holder.state})` : undefined, reason);
    }
  });

  test('a reason that is not a pool names no pool and no holder', () => {
    for (const reason of [undefined, '', WAIT_REASON_SESSIONS, WAIT_REASON_BLOCKED, 'window:2026-10-10T00:00:00Z', 'week:2026-10-10T00:00:00Z']) {
      assert.strictEqual(poolFromWaitReason(reason), undefined, String(reason));
      assert.strictEqual(poolHolderFromWaitReason(reason), undefined, String(reason));
    }
  });
});

suite('review criteria approval partition (bw-jztx.9)', () => {
  /** Acceptance-criteria text with a random mix of [review] and ordinary criteria, in every list style the parser strips. */
  function criteriaText(r: () => number): string {
    const lines: string[] = [];
    for (let i = 0, n = int(r, 0, 12); i < n; i++) {
      const body = r() < 0.4 ? `[review] judge ${i}` : `does thing ${i}`;
      lines.push(pick(r, [`${i + 1}. `, '- ', '* ', `${i + 1}) `, '']) + body);
      if (r() < 0.2) {
        lines.push('');
      }
    }
    return lines.join(r() < 0.5 ? '\n' : '\r\n');
  }

  function approvals(r: () => number, max: number): unknown {
    const criteria = Array.from({ length: int(r, 0, 8) }, () => int(r, 1, max + 2));
    const form = int(r, 0, 5);
    if (form === 0) return JSON.stringify({ criteria, by: 'h', at: '2026-10-10T00:00:00Z' });
    if (form === 1) return { criteria };
    if (form === 2) return 'not json {';
    if (form === 3) return undefined;
    if (form === 4) return JSON.stringify({ criteria: [...criteria, 'x', 1.5, null] });
    return JSON.stringify(criteria);
  }

  test('unapproved and approved are disjoint, and together cover every [review] criterion', () => {
    const r = rng(5);
    for (let i = 0; i < 500; i++) {
      const text = criteriaText(r);
      const required = reviewCriteriaOf(text);
      const raw = approvals(r, required.length === 0 ? 3 : Math.max(...required));
      const approved = new Set(approvedReviewCriteria(raw));
      const unapproved = unapprovedReviewCriteria(required, raw);
      const ctx = `required ${JSON.stringify(required)}, raw ${JSON.stringify(raw)}`;
      assert.ok(unapproved.every((n) => !approved.has(n)), `overlap: ${ctx}`);
      assert.ok(unapproved.every((n) => required.includes(n)), `unapproved outside required: ${ctx}`);
      for (const n of required) {
        assert.ok(approved.has(n) !== unapproved.includes(n), `${n} is neither approved nor unapproved, or both: ${ctx}`);
      }
      assert.strictEqual(unapproved.length + required.filter((n) => approved.has(n)).length, required.length, ctx);
    }
  });

  test('nothing readable approves nothing: every required criterion is unapproved', () => {
    const r = rng(6);
    for (let i = 0; i < 100; i++) {
      const required = reviewCriteriaOf(criteriaText(r));
      for (const raw of [undefined, null, '', 'garbage', '{', 42, '[]', '{"criteria":"1"}']) {
        assert.deepStrictEqual(unapprovedReviewCriteria(required, raw), required, JSON.stringify(raw));
      }
    }
  });
});
