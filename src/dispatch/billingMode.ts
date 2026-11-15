/**
 * How a session is billed (bw-stxq.1): `plan` (the subscription's capacity only), `plan+extra` (the plan, with extra
 * usage switched on so it can bill beyond the capacity) or `api` (an API key or a cloud provider: per token, no plan).
 * Classified from two things, because neither alone is enough: the environment a session is launched into
 * (`apiKeySource` is not written to transcripts, checked 2026-10-31, so it cannot be read back afterwards) and the
 * capacity probe's `extra_usage`. Pure, no `vscode` import.
 */

import type { CapacityReading } from './capacity';

export type BillingMode = 'plan' | 'plan+extra' | 'api';

/** Environment variables that move a session off the plan. A key must be non-empty; a provider switch must be truthy ('0'/'false' is off). */
const PROVIDER_SWITCHES: readonly { name: string; cause: string }[] = [
  { name: 'CLAUDE_CODE_USE_BEDROCK', cause: 'CLAUDE_CODE_USE_BEDROCK is set (Amazon Bedrock bills per token)' },
  { name: 'CLAUDE_CODE_USE_VERTEX', cause: 'CLAUDE_CODE_USE_VERTEX is set (Google Vertex bills per token)' },
  { name: 'CLAUDE_CODE_USE_FOUNDRY', cause: 'CLAUDE_CODE_USE_FOUNDRY is set (Microsoft Foundry bills per token)' },
];

const truthy = (v: string | undefined): boolean => v !== undefined && v.trim() !== '' && !/^(0|false|no|off)$/i.test(v.trim());

/** What in the launch environment puts a session on API billing, in words; undefined when nothing does. `apiKeyHelper`: the `apiKeyHelper` setting is configured. */
export function apiBillingCause(env: Readonly<Record<string, string | undefined>>, apiKeyHelper = false): string | undefined {
  if ((env.ANTHROPIC_API_KEY ?? '').trim() !== '') {
    return 'ANTHROPIC_API_KEY is set';
  }
  if (apiKeyHelper) {
    return 'apiKeyHelper is configured';
  }
  return PROVIDER_SWITCHES.find((p) => truthy(env[p.name]))?.cause;
}

/** Whether a Claude Code `settings.json` text configures `apiKeyHelper` (a script that supplies an API key); false for unparsable text. */
export function hasApiKeyHelper(settingsText: string): boolean {
  try {
    const v = (JSON.parse(settingsText) as { apiKeyHelper?: unknown } | null)?.apiKeyHelper;
    return typeof v === 'string' && v.trim() !== '';
  } catch {
    return false;
  }
}

/** What the capacity probe alone says: a reading means a plan; its `extra_usage.is_enabled` says whether it is `plan+extra`. Undefined with no reading (no plan, or the probe failed). */
export function billingModeFromReading(reading: CapacityReading | undefined): 'plan' | 'plan+extra' | undefined {
  if (!reading) {
    return undefined;
  }
  return reading.extraUsage?.isEnabled === true ? 'plan+extra' : 'plan';
}

export interface BillingInput {
  /** The environment the session is launched into. */
  env: Readonly<Record<string, string | undefined>>;
  /** The `apiKeyHelper` setting is configured. */
  apiKeyHelper?: boolean;
  /** The latest capacity reading, when there is one. */
  reading?: CapacityReading;
}

/** The mode a session launched now would be billed under; undefined when the environment names no API route and there is no reading. The environment wins: a key overrides the plan. */
export function classifyBilling(input: BillingInput): BillingMode | undefined {
  if (apiBillingCause(input.env, input.apiKeyHelper) !== undefined) {
    return 'api';
  }
  return billingModeFromReading(input.reading);
}

export function isBillingMode(v: unknown): v is BillingMode {
  return v === 'plan' || v === 'plan+extra' || v === 'api';
}

export interface BillingMismatch {
  recorded: BillingMode;
  probe: BillingMode;
  /** One sentence naming the cause, for the Needs You row. */
  cause: string;
}

/**
 * A session whose recorded mode differs from what the probe says now; undefined when they agree or either is unknown.
 * The probe never reports `api` (no plan reading means no plan), so the cases are an API-billed session on an account
 * that has a plan, and extra usage switched on or off since launch.
 */
export function billingMismatch(recorded: unknown, reading: CapacityReading | undefined): BillingMismatch | undefined {
  const probe = billingModeFromReading(reading);
  if (!isBillingMode(recorded) || probe === undefined || recorded === probe) {
    return undefined;
  }
  const cause =
    recorded === 'api'
      ? 'Launched on API billing (an API key or cloud provider in its environment) although the user’s plan is available: it is charged per token, not against the plan'
      : recorded === 'plan'
        ? 'Extra usage was switched on after it launched: it can now bill beyond the plan'
        : 'Extra usage was switched off after it launched: it can no longer bill beyond the plan';
  return { recorded, probe, cause };
}
