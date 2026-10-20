import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { PRICE_TABLE_CHECKED_AT, PRICE_TABLE_SOURCE, priceFor, pricedModelNames } from '../../../dispatch/costPrices';

// Compiled to out/test/suite/dispatch; the fixture files stay under src/ (tsc does not copy them).
const FIXTURES_DIR = path.resolve(__dirname, '../../../../src/test/fixtures/transcripts');

/** Models the `costTimeline` fixtures deliberately use to exercise the "no price" path (bw-uzkw.1 AC2). */
const EXPECTED_UNPRICED_MODELS = ['claude-opus-4-1'];

function modelNamesInFixtures(): Set<string> {
  const names = new Set<string>();
  for (const file of fs.readdirSync(FIXTURES_DIR)) {
    const text = fs.readFileSync(path.join(FIXTURES_DIR, file), 'utf8');
    for (const match of text.matchAll(/"model":"([^"]+)"/g)) {
      names.add(match[1]);
    }
  }
  return names;
}

suite('cost prices (bw-uzkw.1)', () => {
  test('every model name in the fixtures is priced or flagged as deliberately unpriced', () => {
    const found = modelNamesInFixtures();
    assert.ok(found.size > 0, 'expected at least one model name in the fixtures');
    for (const model of found) {
      const isPriced = priceFor(model) !== undefined;
      const isDeliberatelyUnpriced = EXPECTED_UNPRICED_MODELS.includes(model);
      assert.ok(isPriced || isDeliberatelyUnpriced, `${model} is neither priced nor a recognised "no price" fixture model`);
    }
    // The unpriced path itself must actually be exercised somewhere in the fixtures, not just allow-listed.
    for (const model of EXPECTED_UNPRICED_MODELS) {
      assert.ok(found.has(model), `expected fixture model ${model} to actually appear in a fixture`);
      assert.strictEqual(priceFor(model), undefined, `${model} was expected to have no price table entry`);
    }
  });

  test('pricedModelNames lists exactly the table-backed models priceFor resolves', () => {
    for (const model of pricedModelNames()) {
      assert.ok(priceFor(model) !== undefined, `${model} listed by pricedModelNames but priceFor returned undefined`);
    }
  });

  test('documents its source and check date', () => {
    assert.ok(PRICE_TABLE_SOURCE.length > 20, 'expected a non-trivial source description');
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(PRICE_TABLE_CHECKED_AT), 'expected an ISO date for the check date');
  });

  test('a priced model has every price field as a positive number', () => {
    for (const model of pricedModelNames()) {
      const price = priceFor(model);
      assert.ok(price !== undefined);
      for (const [field, value] of Object.entries(price)) {
        assert.ok(typeof value === 'number' && value > 0, `${model}.${field} should be a positive number, got ${value}`);
      }
    }
  });
});
