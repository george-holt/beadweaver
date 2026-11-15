/**
 * Close-out reasoners (bw-msxj.7): two Opus agents read the same evidence bundle, one arguing the case to close and
 * one the case not to close, and a third Opus agent reconciles them per acceptance criterion into a verdict
 * (met / not met / unclear) with reasoning and cited evidence.
 *
 * Independence is enforced by the signatures: `caseFor` and `caseAgainst` take the bundle and a runner and nothing
 * else, so neither can be handed the other's output; only `synthesize` takes both cases. `reasonAboutCloseout` runs
 * the two reasoners concurrently, then the synthesizer.
 *
 * The synthesizer's reply is a claim, not a result: a verdict is held to the bundle afterwards. `met` needs at least
 * one cited evidence item and the criterion needs evidence in the bundle (script evidence or gathered items) -- else
 * the verdict is `unclear` and says why. A missing or unrecognised row is `unclear`, never `met`, and a failed agent
 * never reads as a verdict. No `vscode` import; tests stub the `AgentRunner`.
 */

import { AgentRunner, REASON_MODEL } from './agentRunner';
import { CloseoutBundle, CriterionEntry } from './evidence';
import { criterionHasScriptEvidence, GatheredBundle, GatheredCriterion, GatheredItem } from './gatherAgents';

export type Verdict = 'met' | 'not met' | 'unclear';
const VERDICTS: readonly string[] = ['met', 'not met', 'unclear'];

/** One argued point, with where it can be checked. */
export type CasePoint = GatheredItem;

export interface CriterionCase {
  /** The criterion number; 0 for the epic's single `unspecified` entry. */
  n: number;
  points: CasePoint[];
}

export type CaseResult = { ok: true; source: string; cases: CriterionCase[] } | { ok: false; error: string };

export interface CriterionVerdict {
  n: number | null;
  verdict: Verdict;
  reasoning: string;
  evidence: CasePoint[];
}

export interface CloseoutReasoning {
  for: CaseResult;
  against: CaseResult;
  /** One per criterion of the bundle, in order. */
  verdicts: CriterionVerdict[];
  /** Why the synthesizer produced nothing, when it did not. */
  synthError?: string;
}

export interface ReasonOptions {
  /** The checkout the agents read. */
  repoRoot: string;
  model?: string;
}

const key = (c: CriterionEntry): number => c.n ?? 0;
export const reasonerSource = (side: 'for' | 'against', model: string): string => `agent:reasoner-${side}:${model}`;

/** Whether the bundle holds any evidence for the criterion: from the scripts, or gathered by an agent. */
export function criterionHasEvidence(c: GatheredCriterion): boolean {
  return criterionHasScriptEvidence(c) || (c.gathered?.status === 'gathered' && c.gathered.items.length > 0);
}

/** The bundle as the prompts show it: per criterion, its text and everything known for it. */
function bundleText(bundle: CloseoutBundle): string {
  const criteria = (bundle as GatheredBundle).criteria.map((c) => {
    const lines = [`Criterion ${key(c)}${c.n === null ? ' (the epic records no criteria)' : `: ${c.text}`}`];
    for (const ch of c.children) {
      lines.push(`  - child ${ch.id} (${ch.status}): ${ch.title}`);
      if (ch.closeReason) lines.push(`    close reason: ${ch.closeReason}`);
      for (const v of ch.verification) lines.push(`    verification: ${v}`);
      for (const e of ch.acEvidence) lines.push(`    ac_evidence ${e.criterion} (${e.met ? 'met' : 'not met'}): ${e.evidence}`);
      for (const d of ch.demoMedia) lines.push(`    demo: ${d}`);
      if (ch.mergedCommit) lines.push(`    merged commit: ${ch.mergedCommit}`);
    }
    if (c.children.length === 0) lines.push('  (no child bead names this criterion)');
    for (const f of c.deferredFollowUps) lines.push(`  - deferred: ${f.id} (${f.status ?? 'unknown'}) from ${f.fromBead}`);
    if (c.gathered) {
      lines.push(`  gathered by ${c.gathered.source} (${c.gathered.status}):`);
      for (const it of c.gathered.items) lines.push(`    - ${it.text}${it.ref ? ` [${it.ref}]` : ''}`);
    }
    return lines.join('\n');
  });
  const extra = [
    ...bundle.unmapped.map((u) => `Unmapped child ${u.id} (${u.status}): ${u.title}`),
    ...bundle.openFollowUps.map((f) => `Open follow-up ${f.id} from ${f.fromBead}: ${f.title ?? ''}`),
    ...bundle.notBuilt.map((m) => `Spec marker ${m.page}:${m.line}: ${m.text}`),
  ];
  return [`Epic ${bundle.epic.id} ("${bundle.epic.title}", ${bundle.epic.status})`, ...criteria, ...(extra.length ? ['Also:', ...extra] : [])].join('\n\n');
}

const CASE_FORMAT =
  'Reply with only a JSON object: {"criteria": [{"n": <criterion number>, "points": [{"text": "...", "ref": "path:line, commit sha or bead id"}]}]} -- one entry per criterion, every point citing where it can be checked.';

function casePrompt(side: 'for' | 'against', bundle: CloseoutBundle): string {
  const stance =
    side === 'for'
      ? 'Argue the strongest honest case FOR closing this epic: per criterion, what shows it is met.'
      : 'Argue the strongest honest case AGAINST closing this epic: per criterion, what is missing, weak, contradicted, deferred or still marked "(not built)".';
  return [
    'The agent is one of two independent reviewers in the close-out review of an epic. The agent works alone and judges only from the bundle and this checkout.',
    stance,
    'The agent uses only facts it can cite. It checks claims against the code (Read, Grep, git log, bd show); it does not change any file.',
    bundleText(bundle),
    CASE_FORMAT,
  ].join('\n\n');
}

function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) {
    return undefined;
  }
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function pointsOf(list: unknown): CasePoint[] {
  return (Array.isArray(list) ? list : [])
    .filter((e): e is { text: string; ref?: unknown } => isObj(e) && typeof e.text === 'string' && e.text !== '')
    .map((e) => ({ text: e.text, ...(typeof e.ref === 'string' && e.ref !== '' ? { ref: e.ref } : {}) }));
}

/** The per-criterion cases in a reasoner's reply, or undefined when the reply is not the asked-for JSON. */
export function parseCaseReply(text: string): CriterionCase[] | undefined {
  const list = (extractJson(text) as { criteria?: unknown } | undefined)?.criteria;
  if (!Array.isArray(list)) {
    return undefined;
  }
  return list.filter((c): c is Record<string, unknown> => isObj(c) && Number.isInteger(c.n)).map((c) => ({ n: c.n as number, points: pointsOf(c.points) }));
}

async function reason(side: 'for' | 'against', bundle: CloseoutBundle, runner: AgentRunner, options: ReasonOptions): Promise<CaseResult> {
  const model = options.model ?? REASON_MODEL;
  const label = `case ${side}`;
  try {
    const result = await runner.run({ model, prompt: casePrompt(side, bundle), cwd: options.repoRoot, label });
    if (!result.ok) {
      return { ok: false, error: result.error };
    }
    const cases = parseCaseReply(result.text);
    return cases ? { ok: true, source: reasonerSource(side, model), cases } : { ok: false, error: `${label}: the reply was not the asked-for JSON` };
  } catch (err) {
    return { ok: false, error: `${label}: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** The case for closing. Takes only the bundle: it cannot be given the case against. */
export const caseFor = (bundle: CloseoutBundle, runner: AgentRunner, options: ReasonOptions): Promise<CaseResult> => reason('for', bundle, runner, options);

/** The case against closing. Takes only the bundle: it cannot be given the case for. */
export const caseAgainst = (bundle: CloseoutBundle, runner: AgentRunner, options: ReasonOptions): Promise<CaseResult> => reason('against', bundle, runner, options);

function caseText(title: string, result: CaseResult): string {
  if (!result.ok) {
    return `${title}: unavailable (${result.error}). Judge from the bundle alone.`;
  }
  const rows = result.cases.map((c) => `Criterion ${c.n}:\n${c.points.map((p) => `  - ${p.text}${p.ref ? ` [${p.ref}]` : ''}`).join('\n') || '  (nothing argued)'}`);
  return `${title} (${result.source}):\n${rows.join('\n') || '(nothing argued)'}`;
}

const SYNTH_FORMAT =
  'Reply with only a JSON object: {"verdicts": [{"n": <criterion number>, "verdict": "met" | "not met" | "unclear", "reasoning": "...", "evidence": [{"text": "...", "ref": "..."}]}]} -- exactly one verdict per criterion. "met" needs at least one cited evidence item; with no evidence for a criterion, it cannot be met.';

function synthPrompt(bundle: CloseoutBundle, forCase: CaseResult, againstCase: CaseResult): string {
  return [
    'The agent is the synthesizer in the close-out review of an epic. Two independent reviewers, who never saw each other, argued for and against closing it.',
    'The agent reconciles them per acceptance criterion into a verdict. It weighs cited, checkable facts over assertion; where they conflict, it checks the code itself (Read, Grep, git log, bd show). It does not change any file.',
    bundleText(bundle),
    caseText('The case for closing', forCase),
    caseText('The case against closing', againstCase),
    SYNTH_FORMAT,
  ].join('\n\n');
}

interface RawVerdict {
  n: number;
  verdict: unknown;
  reasoning: string;
  evidence: CasePoint[];
}

/** The verdict rows in the synthesizer's reply, or undefined when the reply is not the asked-for JSON. */
export function parseSynthReply(text: string): RawVerdict[] | undefined {
  const list = (extractJson(text) as { verdicts?: unknown } | undefined)?.verdicts;
  if (!Array.isArray(list)) {
    return undefined;
  }
  return list
    .filter((v): v is Record<string, unknown> => isObj(v) && Number.isInteger(v.n))
    .map((v) => ({ n: v.n as number, verdict: v.verdict, reasoning: typeof v.reasoning === 'string' ? v.reasoning : '', evidence: pointsOf(v.evidence) }));
}

const unclear = (c: CriterionEntry, reasoning: string): CriterionVerdict => ({ n: c.n, verdict: 'unclear', reasoning, evidence: [] });

/** One verdict per criterion of `bundle`, with the rules the reply is held to applied. */
function settle(bundle: GatheredBundle, rows: RawVerdict[]): CriterionVerdict[] {
  return bundle.criteria.map((c) => {
    const row = rows.find((r) => r.n === key(c));
    if (!row) {
      return unclear(c, 'The synthesizer gave no verdict for this criterion.');
    }
    if (typeof row.verdict !== 'string' || !VERDICTS.includes(row.verdict)) {
      return unclear(c, `The synthesizer's verdict was not met, not met or unclear. ${row.reasoning}`.trim());
    }
    const verdict = row.verdict as Verdict;
    const notes: string[] = [];
    if (verdict === 'met' && row.evidence.length === 0) {
      notes.push('Held to unclear: the verdict was met with no cited evidence.');
    }
    if (verdict === 'met' && !criterionHasEvidence(c)) {
      notes.push('Held to unclear: there is no evidence in the bundle for this criterion.');
    }
    return { n: c.n, verdict: notes.length > 0 ? 'unclear' : verdict, reasoning: [row.reasoning, ...notes].filter(Boolean).join(' '), evidence: row.evidence };
  });
}

/** Reconciles the two cases, per criterion. Never throws: a failed synthesizer is `unclear` for every criterion. */
export async function synthesize(
  bundle: CloseoutBundle,
  forCase: CaseResult,
  againstCase: CaseResult,
  runner: AgentRunner,
  options: ReasonOptions,
): Promise<{ verdicts: CriterionVerdict[]; error?: string }> {
  const gathered = bundle as GatheredBundle;
  const fail = (error: string): { verdicts: CriterionVerdict[]; error: string } => ({
    verdicts: gathered.criteria.map((c) => unclear(c, `No verdict: ${error}`)),
    error,
  });
  try {
    const result = await runner.run({ model: options.model ?? REASON_MODEL, prompt: synthPrompt(bundle, forCase, againstCase), cwd: options.repoRoot, label: 'synthesize' });
    if (!result.ok) {
      return fail(result.error);
    }
    const rows = parseSynthReply(result.text);
    return rows ? { verdicts: settle(gathered, rows) } : fail('synthesize: the reply was not the asked-for JSON');
  } catch (err) {
    return fail(`synthesize: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Both reasoners, concurrently and blind to each other, then the synthesizer. */
export async function reasonAboutCloseout(bundle: CloseoutBundle, runner: AgentRunner, options: ReasonOptions): Promise<CloseoutReasoning> {
  const [forCase, againstCase] = await Promise.all([caseFor(bundle, runner, options), caseAgainst(bundle, runner, options)]);
  const { verdicts, error } = await synthesize(bundle, forCase, againstCase, runner, options);
  return { for: forCase, against: againstCase, verdicts, ...(error !== undefined ? { synthError: error } : {}) };
}
