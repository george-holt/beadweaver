/**
 * Close-out gatherers (bw-msxj.6): for each acceptance criterion the script bundle (evidence.ts) leaves without
 * evidence, one Sonnet agent looks for what the scripts cannot see -- tests, code, commits, spec text -- and its
 * findings are written back into that criterion as `gathered`, tagged with the agent that produced them. A failed
 * agent never reads as evidence: its criterion is marked `gather failed`, the bundle stays valid, and the rest of
 * the gaps still run. Gathering only adds a field; nothing the scripts found is changed or removed.
 *
 * A gap is a criterion none of whose children carries evidence: no verification sentence, no `met` ac_evidence,
 * no demo media (a criterion with no children at all is a gap too).
 */

import { AgentRunner, GATHER_MODEL } from './agentRunner';
import { ChildEvidence, CloseoutBundle, CriterionEntry, validateBundle } from './evidence';

export const GATHER_FAILED = 'gather failed';

/** One finding, with where it can be checked (a `path:line`, a commit, a bead id). */
export interface GatheredItem {
  text: string;
  ref?: string;
}

export interface GatheredEvidence {
  /** Provenance: which agent produced this, e.g. `agent:gatherer:claude-sonnet-5-5`. */
  source: string;
  status: 'gathered' | typeof GATHER_FAILED;
  items: GatheredItem[];
  /** Why the gather failed (only with `gather failed`). */
  error?: string;
}

export type GatheredCriterion = CriterionEntry & { gathered?: GatheredEvidence };
export type GatheredBundle = Omit<CloseoutBundle, 'criteria'> & { criteria: GatheredCriterion[] };

export const gathererSource = (model: string): string => `agent:gatherer:${model}`;

/** A child's `ac_evidence` numbers its own criteria, not the epic's, so any `met` entry counts. */
const childHasEvidence = (child: ChildEvidence): boolean => child.verification.length > 0 || child.demoMedia.length > 0 || child.acEvidence.some((e) => e.met);

/** Whether any child of the criterion carries script evidence. */
export const criterionHasScriptEvidence = (c: CriterionEntry): boolean => c.children.some(childHasEvidence);

/** The criteria the scripts found no evidence for. */
export function evidenceGaps(bundle: CloseoutBundle): CriterionEntry[] {
  return bundle.criteria.filter((c) => !criterionHasScriptEvidence(c));
}

export function gathererPrompt(bundle: CloseoutBundle, criterion: CriterionEntry): string {
  const label = criterion.n === null ? 'the epic as a whole (it records no acceptance criteria)' : `acceptance criterion ${criterion.n}: "${criterion.text}"`;
  const children = criterion.children.map((c) => `- ${c.id} (${c.status}): ${c.title}${c.closeReason ? ` -- close reason: ${c.closeReason}` : ''}`);
  return [
    `The agent is gathering evidence for the close-out review of epic ${bundle.epic.id} ("${bundle.epic.title}").`,
    `The scripts found no evidence for ${label}.`,
    children.length > 0 ? `Child beads serving it:\n${children.join('\n')}` : 'No child bead names this criterion.',
    'The agent looks in this checkout (tests, source, docs/design, docs/demos, git log) and the bead store (bd show) for evidence that the criterion is, or is not, met.',
    'The agent reports facts only, each with where it can be checked (path:line, a commit sha or a bead id). It does not judge whether the epic should close. It does not change any file.',
    'The agent replies with only a JSON object: {"evidence": [{"text": "...", "ref": "..."}]} -- an empty list if it found nothing.',
  ].join('\n\n');
}

/** The items in an agent's reply, or undefined when the reply is not the asked-for JSON. */
export function parseGathererReply(text: string): GatheredItem[] | undefined {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) {
    return undefined;
  }
  let reply: unknown;
  try {
    reply = JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
  const list = (reply as { evidence?: unknown } | null)?.evidence;
  if (!Array.isArray(list)) {
    return undefined;
  }
  return list
    .filter((e): e is { text: string; ref?: unknown } => !!e && typeof e === 'object' && typeof (e as { text?: unknown }).text === 'string')
    .map((e) => ({ text: e.text, ...(typeof e.ref === 'string' && e.ref !== '' ? { ref: e.ref } : {}) }));
}

export interface GatherAgentsOptions {
  /** The checkout the agents read. */
  repoRoot: string;
  model?: string;
}

/** Runs one gatherer per evidence gap (in criterion order) and returns a new bundle with their results merged in. */
export async function gatherWithAgents(bundle: CloseoutBundle, runner: AgentRunner, options: GatherAgentsOptions): Promise<GatheredBundle> {
  const model = options.model ?? GATHER_MODEL;
  const source = gathererSource(model);
  const gaps = new Set(evidenceGaps(bundle));
  const criteria: GatheredCriterion[] = [];
  for (const c of bundle.criteria) {
    if (!gaps.has(c)) {
      criteria.push(c);
      continue;
    }
    const label = `gather ${c.n === null ? 'unspecified' : `AC${c.n}`}`;
    let gathered: GatheredEvidence;
    try {
      const result = await runner.run({ model, prompt: gathererPrompt(bundle, c), cwd: options.repoRoot, label });
      const items = result.ok ? parseGathererReply(result.text) : undefined;
      gathered = items
        ? { source, status: 'gathered', items }
        : { source, status: GATHER_FAILED, items: [], error: result.ok ? `${label}: the reply was not the asked-for JSON` : result.error };
    } catch (err) {
      gathered = { source, status: GATHER_FAILED, items: [], error: `${label}: ${err instanceof Error ? err.message : String(err)}` };
    }
    criteria.push({ ...c, gathered });
  }
  return { ...bundle, criteria };
}

/** `validateBundle`, plus the shape of every `gathered` field. */
export function validateGatheredBundle(value: unknown): string[] {
  const errors = validateBundle(value);
  const criteria = (value as { criteria?: unknown } | null)?.criteria;
  if (!Array.isArray(criteria)) {
    return errors;
  }
  criteria.forEach((c, i) => {
    const g = (c as { gathered?: unknown } | null)?.gathered as Record<string, unknown> | undefined;
    if (g === undefined) {
      return;
    }
    const at = `bundle.criteria[${i}].gathered`;
    if (!g || typeof g !== 'object') {
      errors.push(`${at}: expected an object`);
      return;
    }
    if (typeof g.source !== 'string' || g.source === '') {
      errors.push(`${at}.source: expected a non-empty string`);
    }
    if (g.status !== 'gathered' && g.status !== GATHER_FAILED) {
      errors.push(`${at}.status: expected 'gathered' or '${GATHER_FAILED}'`);
    }
    if (!Array.isArray(g.items) || g.items.some((it) => !it || typeof (it as { text?: unknown }).text !== 'string')) {
      errors.push(`${at}.items: expected an array of {text, ref?}`);
    }
    if (g.status === GATHER_FAILED && typeof g.error !== 'string') {
      errors.push(`${at}.error: expected a string when the gather failed`);
    }
  });
  return errors;
}
