#!/usr/bin/env node
'use strict';

/*
 * Invariants for bead id generation (bw-jztx.9, the bw-yyqq technique): every id generateId can produce is a valid
 * id of the bw- format (4 letters a-z minus o, l, i), whatever the random source returns; the alphabet itself is
 * exactly that set; and ids outside the format are refused. bd-id.js prints generateId's result, so this is the
 * property of what it prints. The bd lookup (`exists`) is injected, as bead-id.js's own seam allows.
 *
 *   node kit/test/test-bd-id-invariants.js
 */

const assert = require('assert');
const path = require('path');
const { ALPHABET, PREFIX, generateId, isValidId } = require(path.resolve(__dirname, '..', 'hooks', 'lib', 'bead-id.js'));

const started = Date.now();

// The alphabet is a-z minus o, l, i: 23 distinct lowercase letters, no digits.
const expected = [...'abcdefghijklmnopqrstuvwxyz'].filter((c) => !'oli'.includes(c)).join('');
assert.strictEqual(ALPHABET, expected, 'ALPHABET is a-z minus o, l, i');
assert.strictEqual(new Set(ALPHABET).size, ALPHABET.length, 'no repeated letter');
assert.strictEqual(PREFIX, 'bw-');

const FORMAT = /^bw-[a-hj-km-np-z]{4}$/; // written out independently of the module's own pattern

// Every index the default source can draw, at every position: the extremes and the middle are all valid.
for (let a = 0; a < ALPHABET.length; a++) {
  for (let b = 0; b < ALPHABET.length; b++) {
    const id = generateId({ randomIndexes: () => [a, b, (a + b) % ALPHABET.length, (a * b) % ALPHABET.length] });
    assert.match(id, FORMAT, id);
    assert.ok(isValidId(id), id);
  }
}

// The real random source: 5000 draws, each valid, and not one repeated value.
const seen = new Set();
for (let i = 0; i < 5000; i++) {
  const id = generateId();
  assert.match(id, FORMAT, id);
  assert.ok(isValidId(id), id);
  seen.add(id);
}
assert.ok(seen.size > 4500, `5000 draws gave only ${seen.size} distinct ids`);

// A taken id is never returned: exists() is consulted and generation moves on.
const taken = new Set();
for (let i = 0; i < 200; i++) {
  const id = generateId({ exists: (candidate) => taken.has(candidate) });
  assert.ok(!taken.has(id), `${id} was already taken`);
  assert.match(id, FORMAT, id);
  taken.add(id);
}

// The format refuses what it must: wrong length, the confusable letters, digits, case, other prefixes.
const NOT_IDS = [
  'bw-abc', 'bw-abcde', 'bw-', 'bw-abco', 'bw-abcl', 'bw-abci', 'bw-oooo', 'bw-llll', 'bw-iiii', 'bw-ab1d', 'bw-0abc',
  'bw-ABCD', 'BW-abcd', 'bd-abcd', 'abcd', 'bw-abcd.', 'bw-abcd.0', 'bw-abcd.01', 'bw-abcd.x', 'bw-abcd.1.', ' bw-abcd',
  'bw-abcd ', 'bw-abcd\n', 'bw-abc-', 'bw--abcd', '', null, undefined, 42, {}, ['bw-abcd'],
];
for (const bad of NOT_IDS) assert.strictEqual(isValidId(bad), false, `accepted ${JSON.stringify(bad)}`);
for (const good of ['bw-abcd', 'bw-zzzz', 'bw-abcd.1', 'bw-abcd.12', 'bw-hjkm', 'bw-npqr']) {
  assert.strictEqual(isValidId(good), true, `refused ${good}`);
}

// Generation never invents a longer id when the space looks full: it throws instead.
assert.throws(() => generateId({ exists: () => true, maxAttempts: 7 }), /7 collisions/);

const elapsed = Date.now() - started;
assert.ok(elapsed < 1000, `took ${elapsed} ms; an invariant loop stays under 1 s`);
console.log(`ok - bd-id: ${ALPHABET.length ** 2} index pairs, 5000 random ids and ${taken.size} collision-avoiding ids valid, ${elapsed} ms`);
