/**
 * What the user has watched of a bead's before and after recording, and what Merge does about the rest (bw-czcn.7,
 * docs/design/dispatch-views.md "Unwatched recordings"). Kept in VS Code workspace state for the bead and its branch tip,
 * so a new commit on the bead branch clears it. No `vscode` import.
 */

import { Issue } from '../backend/types';
import { readRecording, RecordingChapter } from './demoRecording';

/** `beadweaver.review.unwatchedRecording`. Ask is the default and Wait is opt-in (docs/decisions.md "Unwatched recordings"). */
export type UnwatchedSetting = 'off' | 'ask' | 'wait';

export const unwatchedSettingOf = (value: unknown): UnwatchedSetting => (value === 'off' || value === 'wait' ? value : 'ask');

export type RecordingSide = 'before' | 'after';

/** By criterion number: the recordings its clip has played to the end in. */
export type SeenMap = Readonly<Record<string, { before?: boolean; after?: boolean }>>;

/** The part of `vscode.Memento` this needs. */
export interface Memento {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

export interface WatchState {
  mode: UnwatchedSetting;
  /** The branch tip `seen` belongs to; '' when the bead has no branch to read. */
  tip: string;
  seen: SeenMap;
}

/** The recorded criteria not yet watched to the end in every recording that shows them. */
export function unwatchedCriteria(chapters: readonly RecordingChapter[], seen: SeenMap): number[] {
  return chapters.filter((c) => !seen[c.criterion]?.after || (c.before && !seen[c.criterion]?.before)).map((c) => c.criterion);
}

/** "1 of 2 recorded criteria". */
export const recordedCount = (n: number | string, total: number): string => `${n} of ${total} recorded ${total === 1 ? 'criterion' : 'criteria'}`;

export interface RecordingWatchDeps {
  setting(): UnwatchedSetting;
  memento: Memento;
  /** The tip of a local branch now; undefined when it cannot be read. */
  tip(branch: string): Promise<string | undefined>;
  /** The main checkout, whose `.beads/bw-media/` holds the recording; the bead's worktree stands in without it. */
  repoRoot(): string | undefined;
}

const keyOf = (id: string): string => `beadweaver.watched.${id}`;

export class RecordingWatch {
  constructor(private readonly deps: RecordingWatchDeps) {}

  setting(): UnwatchedSetting {
    return this.deps.setting();
  }

  seen(id: string, tip: string): SeenMap {
    const kept = this.deps.memento.get<{ tip?: string; seen?: SeenMap }>(keyOf(id));
    return kept?.tip === tip ? (kept.seen ?? {}) : {};
  }

  /** A clip of `criterion` played to its end in `which`, on a page drawn for `tip`; dropped when the branch has moved since. */
  async mark(issue: Issue, tip: string, criterion: number, which: RecordingSide): Promise<void> {
    if ((await this.tipOf(issue)) !== tip) {
      return;
    }
    // Read and written with no await between, so two clips ending together both land.
    const seen = this.seen(issue.id, tip);
    await this.deps.memento.update(keyOf(issue.id), { tip, seen: { ...seen, [criterion]: { ...seen[criterion], [which]: true } } });
  }

  private async tipOf(issue: Issue): Promise<string> {
    const branch = issue.metadata?.git_branch;
    return typeof branch === 'string' && branch !== '' ? ((await this.deps.tip(branch).catch(() => undefined)) ?? '') : '';
  }

  async state(issue: Issue): Promise<WatchState> {
    const tip = await this.tipOf(issue);
    return { mode: this.deps.setting(), tip, seen: this.seen(issue.id, tip) };
  }

  /** The chapters of the bead's recording; none when it has none, or one the reader rejects. */
  chapters(issue: Issue): RecordingChapter[] {
    const worktree = issue.metadata?.git_worktree_path;
    const base = this.deps.repoRoot() ?? (typeof worktree === 'string' && worktree.trim() !== '' ? worktree : undefined);
    const read = base === undefined ? undefined : readRecording(base, issue.id, issue.acceptanceCriteria);
    return read?.kind === 'recording' ? read.recording.chapters : [];
  }

  async unwatched(issue: Issue): Promise<number[]> {
    const chapters = this.chapters(issue);
    return chapters.length === 0 ? [] : unwatchedCriteria(chapters, (await this.state(issue)).seen);
  }
}
