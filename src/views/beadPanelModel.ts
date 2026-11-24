import { BeadComment, Issue } from '../backend/types';
import { HANDOFF_KEYS, isDispatchLabel } from '../dispatch/conventions';
import { eventsFromComments } from '../dispatch/events';
import { TestRunRecord, TimelineEntry, timelineOf } from '../dispatch/model/timeline';

export interface AcEvidence {
  criterion: number;
  met: boolean;
  evidence: string;
  /** [review] criteria only (bw-svkc): what the human should judge and where the evidence is on the branch. */
  review?: string;
  /** [after-merge] criteria only (contract 7, bw-jjmt): the step a human does once it has merged and what they should see. */
  after_merge?: string;
  /** The command that backs a met criterion and its exit (contract 4, bw-phxb.9). */
  check?: { command: string; exit: number };
  /** The evidence as bullets for the decision screen's card (bw-msxj.14); `evidence` is shown when absent. */
  points?: string[];
  /** Branch-relative image/video paths the decision screen shows under the criterion (bw-msxj.14). */
  media?: string[];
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

const strings = (v: unknown): string[] | undefined => (Array.isArray(v) && v.every((s) => typeof s === 'string') ? v : undefined);

/** The entry's optional fields kept only when well-formed: they are agent-written, and the views trust their types. */
function acEvidenceOf(a: AcEvidence): AcEvidence {
  const c = a.check as { command?: unknown; exit?: unknown } | undefined;
  const check = c && typeof c.command === 'string' && typeof c.exit === 'number' ? { command: c.command, exit: c.exit } : undefined;
  const points = strings(a.points);
  const media = strings(a.media);
  return {
    criterion: a.criterion,
    met: a.met,
    evidence: a.evidence,
    ...(typeof a.review === 'string' ? { review: a.review } : {}),
    ...(typeof a.after_merge === 'string' ? { after_merge: a.after_merge } : {}),
    ...(check ? { check } : {}),
    ...(points ? { points } : {}),
    ...(media ? { media } : {}),
  };
}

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
    acEvidence: readArray(meta, 'ac_evidence', isAcEvidence, problems).map(acEvidenceOf),
    problems,
  };
}

export function dispatchLabelOf(issue: Issue): string | undefined {
  return issue.labels?.find(isDispatchLabel);
}

/**
 * The bead's progress timeline (docs/design/progress.md), built from its `phase`/`step` events
 * (`bw-event` comments) and, when given, its joined test runs (bw-ajwn.4's `testRunsFor`; nothing
 * wires that in yet outside this view, so it defaults to none).
 */
export function timelineEntriesOf(comments: BeadComment[], testRuns: TestRunRecord[] = []): TimelineEntry[] {
  return timelineOf(eventsFromComments(comments), testRuns).entries;
}

/** Second-granularity duration for the timeline (docs/design/progress.md): phases and steps can
 * run a few seconds, where `formatDuration`'s minute granularity (src/views/dispatchGraphModel.ts)
 * would read as "0m" for all of them. Under a second it reads in tenths, at least "0.1s" (bw-ntmj):
 * a check that ran in 250 ms is a run, and "0s" beside its passing count read as nothing having run. */
export function formatTimelineDuration(ms: number): string {
  if (ms > 0 && ms < 950) {
    return `${Math.max(0.1, Math.round(ms / 100) / 10).toFixed(1)}s`;
  }
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const totalMinutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (totalMinutes < 60) {
    return `${totalMinutes}m ${seconds}s`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours < 24) {
    return `${hours}h ${minutes}m`;
  }
  return `${Math.floor(hours / 24)}d`;
}
