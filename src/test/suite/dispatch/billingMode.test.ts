import * as assert from 'assert';
import { apiBillingCause, billingMismatch, billingModeFromReading, classifyBilling, hasApiKeyHelper } from '../../../dispatch/billingMode';
import { CapacityReading, toCapacityReading } from '../../../dispatch/capacity';

/** A reading built through the real parser, from a usage response fixture. */
function reading(extra: { is_enabled: boolean; monthly_limit?: number | null; used_credits?: number | null; utilization?: number | null; currency?: string | null } | null | undefined): CapacityReading {
  const r = toCapacityReading(
    {
      rate_limits_available: true,
      rate_limits: { five_hour: { utilization: 4, resets_at: 'x' }, seven_day: { utilization: 50, resets_at: 'y' }, ...(extra === undefined ? {} : { extra_usage: extra }) },
    },
    '2026-10-31T00:00:00.000Z',
    'probe',
  );
  assert.ok(r);
  return r;
}

const EXTRA_OFF = reading({ is_enabled: false, monthly_limit: null, used_credits: null, utilization: null });
const EXTRA_ON = reading({ is_enabled: true, monthly_limit: 5000, used_credits: 1250, utilization: 25, currency: 'USD' });

suite('billingMode: classifyBilling (bw-stxq.1 AC1)', () => {
  test('extra usage off: plan', () => {
    assert.strictEqual(classifyBilling({ env: {}, reading: EXTRA_OFF }), 'plan');
  });

  test('extra usage on: plan+extra', () => {
    assert.strictEqual(classifyBilling({ env: {}, reading: EXTRA_ON }), 'plan+extra');
  });

  test('a response with no extra_usage at all is plan, not unknown', () => {
    assert.strictEqual(classifyBilling({ env: {}, reading: reading(undefined) }), 'plan');
  });

  test('ANTHROPIC_API_KEY set: api, even with a plan reading that has extra usage on', () => {
    assert.strictEqual(classifyBilling({ env: { ANTHROPIC_API_KEY: 'sk-ant-x' }, reading: EXTRA_ON }), 'api');
    assert.strictEqual(apiBillingCause({ ANTHROPIC_API_KEY: 'sk-ant-x' }), 'ANTHROPIC_API_KEY is set');
  });

  test('an empty ANTHROPIC_API_KEY does not move a session off the plan', () => {
    assert.strictEqual(classifyBilling({ env: { ANTHROPIC_API_KEY: '  ' }, reading: EXTRA_OFF }), 'plan');
  });

  test('Bedrock env: api', () => {
    assert.strictEqual(classifyBilling({ env: { CLAUDE_CODE_USE_BEDROCK: '1' }, reading: EXTRA_OFF }), 'api');
  });

  test('Vertex env: api', () => {
    assert.strictEqual(classifyBilling({ env: { CLAUDE_CODE_USE_VERTEX: 'true' } }), 'api');
  });

  test('a provider switch set to 0 or false is off', () => {
    assert.strictEqual(classifyBilling({ env: { CLAUDE_CODE_USE_BEDROCK: '0', CLAUDE_CODE_USE_VERTEX: 'false' }, reading: EXTRA_OFF }), 'plan');
  });

  test('apiKeyHelper configured: api', () => {
    assert.strictEqual(classifyBilling({ env: {}, apiKeyHelper: true, reading: EXTRA_OFF }), 'api');
  });

  test('nothing in the environment and no reading: unknown (undefined), not a guess', () => {
    assert.strictEqual(classifyBilling({ env: {} }), undefined);
    assert.strictEqual(billingModeFromReading(undefined), undefined);
  });

  test('hasApiKeyHelper reads a settings.json text and is false for anything unparsable', () => {
    assert.strictEqual(hasApiKeyHelper('{"apiKeyHelper":"~/bin/key.sh"}'), true);
    assert.strictEqual(hasApiKeyHelper('{"apiKeyHelper":""}'), false);
    assert.strictEqual(hasApiKeyHelper('{}'), false);
    assert.strictEqual(hasApiKeyHelper('not json'), false);
  });
});

suite('billingMode: billingMismatch (bw-stxq.1 AC4)', () => {
  test('agreeing, unknown or unrecorded modes are no mismatch', () => {
    assert.strictEqual(billingMismatch('plan', EXTRA_OFF), undefined);
    assert.strictEqual(billingMismatch('plan+extra', EXTRA_ON), undefined);
    assert.strictEqual(billingMismatch(undefined, EXTRA_ON), undefined);
    assert.strictEqual(billingMismatch('api', undefined), undefined);
    assert.strictEqual(billingMismatch('nonsense', EXTRA_ON), undefined);
  });

  test('an API session on an account with a plan names the API as the cause', () => {
    const m = billingMismatch('api', EXTRA_OFF);
    assert.strictEqual(m?.recorded, 'api');
    assert.strictEqual(m?.probe, 'plan');
    assert.match(m?.cause ?? '', /API billing/);
  });

  test('extra usage switched on or off since launch names that', () => {
    assert.match(billingMismatch('plan', EXTRA_ON)?.cause ?? '', /switched on/);
    assert.match(billingMismatch('plan+extra', EXTRA_OFF)?.cause ?? '', /switched off/);
  });
});
