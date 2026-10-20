/**
 * Per-model $/MTok prices for {@link ../dispatch/costTimeline.ts costTimeline.ts} (bw-uzkw.1). A model absent
 * from {@link PRICE_TABLE} has no entry here on purpose: `priceFor` returns `undefined` rather than a guessed
 * price, so a call on it is flagged "no price" instead of silently costing $0.
 */

export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
  cacheReadPerMTok: number;
  /** A 5-minute ephemeral cache write (`usage.cache_creation.ephemeral_5m_input_tokens`). */
  cacheWrite5mPerMTok: number;
  /** A 1-hour ephemeral cache write (`usage.cache_creation.ephemeral_1h_input_tokens`). */
  cacheWrite1hPerMTok: number;
}

/** Checked against the `claude-api` skill's model catalog (`shared/models.md`, cached there as of the date below). */
export const PRICE_TABLE_CHECKED_AT = '2026-10-20';

/**
 * Where {@link PRICE_TABLE}'s numbers come from, and the one assumption applied uniformly across it: see
 * {@link priced} for the per-field reasoning.
 */
export const PRICE_TABLE_SOURCE =
  "Current-generation Claude model pricing, from the claude-api skill's cached model catalog (shared/models.md, " +
  'itself cached 2026-10-06). That catalog publishes an input/output price for every current model and a ' +
  "model-specific cache-read price for some of them; where it states none, this table falls back to Anthropic's " +
  "standard cache-read discount (0.1x the model's own input price). No model publishes a per-model cache-write " +
  'price, so every model here uses the standard write multipliers instead: 1.25x input for a 5-minute ephemeral ' +
  'write, 2x input for a 1-hour write. Legacy models the catalog lists with no stated price (claude-opus-4-5, ' +
  'claude-opus-4-1, claude-sonnet-4-5) are deliberately left out of this table: a call on one of them is flagged ' +
  '"no price" rather than guessed.';

/** See {@link PRICE_TABLE_SOURCE} for where these numbers come from and the cache-read/write fallback rule. */
function priced(inputPerMTok: number, outputPerMTok: number, cacheReadPerMTok?: number): ModelPrice {
  return {
    inputPerMTok,
    outputPerMTok,
    cacheReadPerMTok: cacheReadPerMTok ?? inputPerMTok * 0.1,
    cacheWrite5mPerMTok: inputPerMTok * 1.25,
    cacheWrite1hPerMTok: inputPerMTok * 2,
  };
}

const PRICE_TABLE: Readonly<Record<string, ModelPrice>> = {
  'claude-fable-5-1': priced(10, 50, 0.25),
  'claude-mythos-5-1': priced(10, 50, 0.25),
  'claude-fable-5': priced(10, 50, 1.0),
  'claude-mythos-5': priced(10, 50, 1.0),
  'claude-opus-5-5': priced(4, 20, 0.2),
  'claude-opus-5': priced(5, 25),
  'claude-opus-4-8': priced(5, 25),
  'claude-opus-4-7': priced(5, 25),
  'claude-opus-4-6': priced(5, 25),
  'claude-sonnet-5-5': priced(2, 10, 0.2),
  'claude-sonnet-5': priced(2, 10),
  'claude-sonnet-4-6': priced(3, 15),
  'claude-haiku-5-5': priced(0.1, 0.5),
  'claude-haiku-4-5': priced(1, 5),
};

/** The price for `model`, or `undefined` when it is not in {@link PRICE_TABLE} (flag "no price", never $0). */
export function priceFor(model: string): ModelPrice | undefined {
  return PRICE_TABLE[model];
}

/** Every model name this table prices, for a completeness test against the fixtures. */
export function pricedModelNames(): readonly string[] {
  return Object.keys(PRICE_TABLE);
}
