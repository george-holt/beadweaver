/**
 * The recording in a bead's media folder (docs/design/conventions.md "A bead's recording (bw-czcn.2)"): a before and
 * after pair with one chapter per criterion. Pure reads, no `vscode` import.
 */

import * as fs from 'fs';
import * as path from 'path';
import { demoDirOf } from './demoMedia';
import { criteriaOf } from './verify';

export interface RecordingChapter {
  /** The 1-based number of the acceptance criterion, as `criteriaOf` counts them. */
  criterion: number;
  /** Seconds into the recording. */
  start: number;
  end: number;
  /** Whether the before recording shows this criterion. */
  before: boolean;
}

export interface Recording {
  width: number;
  height: number;
  /** Relative to the bead's demo folder, forward-slashed, as `demoMediaOf` returns them. */
  after: string;
  /** Absent for an after-only recording. */
  before?: string;
  chapters: RecordingChapter[];
}

export type RecordingRead =
  | { kind: 'none' }
  | { kind: 'recording'; recording: Recording }
  | { kind: 'invalid'; problems: string[] };

/** The recording's files, relative to the bead's demo folder. */
export const RECORDING_AFTER = 'recording/after.mp4';
export const RECORDING_BEFORE = 'recording/before.mp4';
export const RECORDING_CHAPTERS = 'recording/chapters.json';

function isFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isWholeFrom1 = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1;
const isSeconds = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** One entry of the list, or what is wrong with its shape. `position` is 1-based, for the message. */
function chapterOf(entry: unknown, position: number, problems: string[]): RecordingChapter | undefined {
  const where = `chapter ${position}`;
  if (!isObject(entry)) {
    problems.push(`${where} is not an object`);
    return undefined;
  }
  const { criterion, start, end, before } = entry;
  const wrong = [
    ...(isWholeFrom1(criterion) ? [] : ['criterion must be a criterion number']),
    ...(isSeconds(start) ? [] : ['start must be a number of seconds, 0 or more']),
    ...(isSeconds(end) ? [] : ['end must be a number of seconds, 0 or more']),
    ...(typeof before === 'boolean' ? [] : ['before must be true or false']),
  ];
  if (wrong.length > 0) {
    problems.push(...wrong.map((w) => `${where}: ${w}`));
    return undefined;
  }
  return { criterion, start, end, before } as RecordingChapter;
}

/** What is wrong with the chapters against each other and against the bead. */
function checkChapters(chapters: readonly RecordingChapter[], criteria: number, problems: string[]): void {
  let previous: RecordingChapter | undefined;
  for (const c of chapters) {
    const name = `criterion ${c.criterion}`;
    if (c.criterion > criteria) {
      problems.push(`a chapter names ${name}, but the bead has ${criteria}`);
    }
    if (c.end <= c.start) {
      problems.push(`${name} ends at ${c.end}s, not after its start at ${c.start}s`);
    }
    if (previous?.criterion === c.criterion) {
      problems.push(`${name} has more than one chapter`);
    } else if (previous && previous.criterion > c.criterion) {
      problems.push(`${name} is listed after criterion ${previous.criterion}: chapters go in criterion order`);
    }
    if (previous && c.start < previous.end) {
      problems.push(`${name} starts at ${c.start}s, before criterion ${previous.criterion} ends at ${previous.end}s`);
    }
    previous = c;
  }
}

/**
 * The recording of bead `id`, from the shared media folder of the checkout `dir` is (or is inside). `none` when the
 * bead has no `recording/` files at all; `invalid` says everything that is wrong, and the files stay plain demo media
 * (`demoMediaOf` lists them either way). `acceptanceCriteria` is the bead's criteria field.
 */
export function readRecording(dir: string, id: string, acceptanceCriteria: string | undefined): RecordingRead {
  const folder = demoDirOf(dir, id);
  const has = (rel: string): boolean => isFile(path.join(folder, rel));
  const hasAfter = has(RECORDING_AFTER);
  const hasBefore = has(RECORDING_BEFORE);
  const hasList = has(RECORDING_CHAPTERS);
  if (!hasAfter && !hasBefore && !hasList) {
    return { kind: 'none' };
  }
  const problems: string[] = hasAfter ? [] : ['after.mp4 is missing'];
  const invalid = (problem: string): RecordingRead => ({ kind: 'invalid', problems: [...problems, problem] });
  if (!hasList) {
    return invalid('chapters.json is missing');
  }
  let list: unknown;
  try {
    list = JSON.parse(fs.readFileSync(path.join(folder, RECORDING_CHAPTERS), 'utf8'));
  } catch {
    return invalid('chapters.json is not valid JSON');
  }
  if (!isObject(list)) {
    return invalid('chapters.json must hold an object with width, height and chapters');
  }
  const { width, height } = list;
  if (!isWholeFrom1(width)) {
    problems.push('width must be a positive whole number of pixels');
  }
  if (!isWholeFrom1(height)) {
    problems.push('height must be a positive whole number of pixels');
  }
  if (!Array.isArray(list.chapters) || list.chapters.length === 0) {
    return invalid('chapters.json has no chapters');
  }
  const chapters = list.chapters.flatMap((entry, i) => chapterOf(entry, i + 1, problems) ?? []);
  checkChapters(chapters, criteriaOf(acceptanceCriteria).length, problems);
  if (!hasBefore) {
    problems.push(
      ...chapters.filter((c) => c.before).map((c) => `criterion ${c.criterion} says it has a before, but before.mp4 is missing`),
    );
  }
  if (problems.length > 0) {
    return { kind: 'invalid', problems };
  }
  return {
    kind: 'recording',
    recording: {
      width: width as number,
      height: height as number,
      after: RECORDING_AFTER,
      ...(hasBefore ? { before: RECORDING_BEFORE } : {}),
      chapters,
    },
  };
}
