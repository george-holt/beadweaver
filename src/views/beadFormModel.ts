/**
 * The bead form's pure logic (bw-yzwf.11): what the form submits, and how a submission is turned
 * into the set of `IssueActions` writes to run. No `vscode` import, so the diff/plan logic is
 * unit-testable without a webview. See docs/decisions.md "The bead panel is a single editable
 * form and posts messages" for the trust boundary this implements: a field is written only if the
 * value stored right now still matches the value the form was opened against (`baseline`); a
 * field the stored value moved on since then, that the user also touched, is a conflict and is
 * never written, independently of every other field in the same save.
 */

import { Dependency, Issue } from '../backend/types';
import { JUDGMENT_KEYS, JudgmentKey, judgmentNumber, readJudgment, userLabels } from '../dispatch/conventions';

export interface BeadFormFields {
  /** The bead's OWN judgment (bw-1wr.16): '1'-'5', or '' for none. An epic's value shown as inherited is never in here. */
  value: string;
  flywheel: string;
  size: string;
  title: string;
  issueType: string;
  priority: number;
  status: string;
  /** '' means unassigned. */
  assignee: string;
  description: string;
  acceptanceCriteria: string;
  design: string;
  notes: string;
  labels: string[];
  /** '' means no parent. */
  parent: string;
  dependencies: Dependency[];
}

/** The form's baseline, read straight off an `Issue` (bw-yzwf.11 AC1/AC2). */
export function fieldsOf(issue: Issue): BeadFormFields {
  const own = readJudgment(issue);
  return {
    value: own.value.source === 'own' ? String(own.value.value) : '',
    flywheel: own.flywheel.source === 'own' ? String(own.flywheel.value) : '',
    size: own.size.source === 'own' ? String(own.size.value) : '',
    title: issue.title,
    issueType: issue.issueType,
    priority: issue.priority,
    status: issue.status,
    assignee: issue.assignee ?? '',
    description: issue.description ?? '',
    acceptanceCriteria: issue.acceptanceCriteria ?? '',
    design: issue.design ?? '',
    notes: issue.notes ?? '',
    labels: userLabels(issue.labels), // system labels are not the form's to show or edit (bw-mxvu)
    parent: issue.parent ?? '',
    // The epic is the Parent field, not also a dependency row (bw-sjkr); both sides of the save's diff leave it out.
    dependencies: issue.dependencies.filter((d) => !(d.type === 'parent-child' && d.dependsOnId === issue.parent)).map((d) => ({ ...d })),
  };
}

/**
 * What the form shows as inherited (bw-1wr.16): per judgment key, the epic's value when the bead has
 * none of its own. Display only: never part of `BeadFormFields`, so saving without touching a field
 * can never write the epic's value onto the bead.
 */
export function inheritedOf(issue: Issue, epic: Issue | undefined): Partial<Record<JudgmentKey, number>> {
  const read = readJudgment(issue, epic);
  const out: Partial<Record<JudgmentKey, number>> = {};
  for (const k of JUDGMENT_KEYS) {
    const r = read[k];
    if (r.source === 'inherited') {
      out[k] = r.value;
    }
  }
  return out;
}

type SingleValueField = 'value' | 'flywheel' | 'size' | 'title' | 'issueType' | 'priority' | 'status' | 'assignee' | 'description' | 'acceptanceCriteria' | 'design' | 'notes' | 'parent';

const SINGLE_VALUE_FIELDS: readonly SingleValueField[] = [
  'value',
  'flywheel',
  'size',
  'title',
  'issueType',
  'priority',
  'status',
  'assignee',
  'description',
  'acceptanceCriteria',
  'design',
  'notes',
  'parent',
];

export type PlannedWrite =
  | { field: 'title' | 'issueType' | 'status' | 'description' | 'acceptanceCriteria' | 'design' | 'notes'; value: string }
  | { field: 'priority'; value: number }
  /** undefined clears the bead's own judgment, so it reads as its epic's again. */
  | { field: JudgmentKey; value: number | undefined }
  | { field: 'assignee' | 'parent'; value: string | undefined }
  | { field: 'labels'; value: string[] }
  | { field: 'dependencies'; add: Dependency[]; remove: { dependsOnId: string }[] };

export interface SaveConflict {
  field: SingleValueField;
  /** Human-readable, for the form's conflict banner; the caller decides what `stored` means for its type. */
  message: string;
}

export interface BeadSavePlan {
  writes: PlannedWrite[];
  conflicts: SaveConflict[];
  /** Touched fields whose submitted value is not allowed (a judgment outside 1-5); never written (bw-1wr.16). */
  refused: SaveConflict[];
}

const isJudgmentField = (field: SingleValueField): field is JudgmentKey => (JUDGMENT_KEYS as readonly string[]).includes(field);

const isUndefinable = (field: SingleValueField): field is 'assignee' | 'parent' => field === 'assignee' || field === 'parent';

function dependencyKey(d: { dependsOnId: string; type: string }): string {
  return `${d.type}\u0000${d.dependsOnId}`;
}

/**
 * Builds the write plan for one save (bw-yzwf.11 AC2). Single-value fields are diffed against
 * `baseline` (what the form was opened with) to decide whether the user touched them, and against
 * `fresh` (a read taken right before applying the plan) to decide whether that touch is still
 * safe: unchanged-by-user fields are left alone even if `fresh` moved on (another session's edit
 * simply wins silently, same as it would for a tree-view command run after that edit); a field
 * both touched and moved on is a conflict, not a write. Labels and dependencies are diffed
 * against `fresh` directly: both writes are already idempotent diffs (`IssueActions.setLabels`,
 * add/removeDependency), so there is nothing a baseline comparison would catch that the diff
 * itself doesn't already handle correctly.
 */
export function planBeadSave(baseline: BeadFormFields, fresh: BeadFormFields, submitted: BeadFormFields): BeadSavePlan {
  const writes: PlannedWrite[] = [];
  const conflicts: SaveConflict[] = [];
  const refused: SaveConflict[] = [];

  for (const field of SINGLE_VALUE_FIELDS) {
    const baseValue = baseline[field];
    const submittedValue = submitted[field];
    if (submittedValue === baseValue) {
      continue;
    }
    if (isJudgmentField(field)) {
      const raw = String(submittedValue ?? '').trim();
      const n = judgmentNumber(raw);
      if (raw !== '' && n === undefined) {
        refused.push({ field, message: `${field} must be a whole number from 1 to 5; not saved` });
        continue;
      }
      if (fresh[field] !== baseValue) {
        conflicts.push({ field, message: `${field} changed since the form was opened; not saved` });
        continue;
      }
      writes.push({ field, value: n });
      continue;
    }
    if (fresh[field] !== baseValue) {
      conflicts.push({ field, message: `${field} changed since the form was opened; not saved` });
      continue;
    }
    if (field === 'priority') {
      writes.push({ field: 'priority', value: submittedValue as number });
    } else if (isUndefinable(field)) {
      const value = submittedValue as string;
      writes.push({ field, value: value === '' ? undefined : value });
    } else {
      writes.push({ field, value: submittedValue as string });
    }
  }

  const freshLabels = new Set(fresh.labels);
  const submittedLabels = new Set(submitted.labels);
  const labelsDiffer = freshLabels.size !== submittedLabels.size || [...freshLabels].some((l) => !submittedLabels.has(l));
  if (labelsDiffer) {
    writes.push({ field: 'labels', value: [...submitted.labels] });
  }

  const freshDeps = new Map(fresh.dependencies.map((d) => [dependencyKey(d), d]));
  const submittedDeps = new Map(submitted.dependencies.map((d) => [dependencyKey(d), d]));
  const add = [...submittedDeps.entries()].filter(([k]) => !freshDeps.has(k)).map(([, d]) => d);
  const remove = [...freshDeps.entries()].filter(([k]) => !submittedDeps.has(k)).map(([, d]) => ({ dependsOnId: d.dependsOnId }));
  if (add.length > 0 || remove.length > 0) {
    writes.push({ field: 'dependencies', add, remove });
  }

  return { writes, conflicts, refused };
}
