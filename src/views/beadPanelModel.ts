import { Issue } from '../backend/types';
import { HANDOFF_KEYS, META_FOOTPRINT, isDispatchLabel } from '../dispatch/conventions';
import { globsOverlap, parseFootprint } from '../dispatch/footprint';

export interface AcEvidence {
  criterion: number;
  met: boolean;
  evidence: string;
}

export interface TestTouched {
  test: string;
  reason: string;
}

export interface Handoff {
  outcome?: string;
  summary?: string;
  question?: string;
  handoff?: string;
  testsTouched: TestTouched[];
  acEvidence: AcEvidence[];
  /** Things in the stored metadata that did not parse; shown, never thrown. */
  problems: string[];
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);

/** `tests_touched` / `ac_evidence` are stored as JSON strings; an already-decoded array is accepted too. */
function readArray<T>(meta: Record<string, unknown>, key: string, valid: (e: unknown) => e is T, problems: string[]): T[] {
  const raw = meta[key];
  if (raw === undefined || raw === '') {
    return [];
  }
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      problems.push(`${key} is not valid JSON`);
      return [];
    }
  }
  if (!Array.isArray(value) || !value.every(valid)) {
    problems.push(`${key} is not an array of well-formed entries`);
    return [];
  }
  return value;
}

const isTestTouched = (e: unknown): e is TestTouched => {
  const t = e as TestTouched | null;
  return !!t && typeof t.test === 'string' && typeof t.reason === 'string';
};
const isAcEvidence = (e: unknown): e is AcEvidence => {
  const a = e as AcEvidence | null;
  return !!a && typeof a.criterion === 'number' && typeof a.met === 'boolean' && typeof a.evidence === 'string';
};

/** The handoff the session's last step wrote (docs/design/conventions.md#handoff-metadata), or undefined if none was. */
export function readHandoff(issue: Issue): Handoff | undefined {
  const meta = issue.metadata;
  if (!meta || !HANDOFF_KEYS.some((k) => meta[k] !== undefined)) {
    return undefined;
  }
  const problems: string[] = [];
  return {
    outcome: text(meta.outcome),
    summary: text(meta.summary),
    question: text(meta.question),
    handoff: text(meta.handoff),
    testsTouched: readArray(meta, 'tests_touched', isTestTouched, problems),
    acEvidence: readArray(meta, 'ac_evidence', isAcEvidence, problems),
    problems,
  };
}

export type FootprintStatus =
  | { kind: 'none' }
  | { kind: 'invalid'; reason: string }
  | { kind: 'declared'; globs: string[]; changed: { inside: string[]; outside: string[] } | undefined };

/** The declared footprint, and, when the changed files are known, which of them fall inside it. */
export function footprintStatus(issue: Issue, changedFiles: readonly string[] | undefined): FootprintStatus {
  const raw = issue.metadata?.[META_FOOTPRINT];
  if (raw === undefined || raw === '') {
    return { kind: 'none' };
  }
  const parsed = parseFootprint(raw);
  if (!parsed.ok) {
    return { kind: 'invalid', reason: parsed.reason };
  }
  if (!changedFiles) {
    return { kind: 'declared', globs: parsed.globs, changed: undefined };
  }
  const inside: string[] = [];
  const outside: string[] = [];
  for (const file of changedFiles) {
    (parsed.globs.some((g) => globsOverlap(g, file)) ? inside : outside).push(file);
  }
  return { kind: 'declared', globs: parsed.globs, changed: { inside, outside } };
}

export function dispatchLabelOf(issue: Issue): string | undefined {
  return issue.labels?.find(isDispatchLabel);
}
