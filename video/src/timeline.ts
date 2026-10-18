/**
 * The one typed table of beat timings for Core and both endings, in seconds
 * from the top of Core (0:00). Retiming any beat is one edit here.
 * Source: epic bw-vzhd description, "Beat sheet (authoritative)".
 *
 * Every on-screen string is a reference into copy.ts (never a literal here),
 * so timeline.test.ts can confirm the table draws its text from one place.
 */
import { FPS } from './config';
import { copy, CopyLine } from './copy';

export const secToFrames = (sec: number): number => Math.round(sec * FPS);

export type BeatKind = 'caption' | 'title' | 'conviction' | 'timelapse' | 'contact';

interface BeatBase {
  id: string;
  startSec: number;
  endSec: number;
  /** Dropped from the composition when its ending's flag is off. */
  optional?: true;
}

/** Footage slate with a single-line caption, e.g. the shot beats in Core. */
export interface CaptionBeat extends BeatBase {
  kind: 'caption';
  shotLabel: string;
  line: CopyLine;
}

/** Standalone full-screen TitleCard. */
export interface TitleBeat extends BeatBase {
  kind: 'title';
  line: CopyLine;
}

/** Standalone full-screen ConvictionCard. */
export interface ConvictionBeat extends BeatBase {
  kind: 'conviction';
  line: CopyLine;
}

/** Footage slate with the Counter overlay and a LowerThird caption (Shot 3). */
export interface TimelapseBeat extends BeatBase {
  kind: 'timelapse';
  shotLabel: string;
  lowerThird: CopyLine;
}

/** Standalone ContactCard: a headline, an optional blank middle line, and a URL. */
export interface ContactBeat extends BeatBase {
  kind: 'contact';
  name: CopyLine;
  url: string;
}

export type Beat = CaptionBeat | TitleBeat | ConvictionBeat | TimelapseBeat | ContactBeat;

/**
 * The 12 beats of the shared Core sequence (0:00-0:58), in order. The 8
 * footage/caption beats and the 4 standalone cards together fill Core
 * contiguously; Shot 1 and Shot 2 each hold two beats.
 */
export const CORE_BEATS: Beat[] = [
  { id: 'chaos', kind: 'caption', shotLabel: 'Shot 1', startSec: 0, endSec: 6, line: copy.core.chaos },
  { id: 'buriedQuestion', kind: 'caption', shotLabel: 'Shot 1', startSec: 6, endSec: 10, line: copy.core.buriedQuestion },
  { id: 'notACoder', kind: 'conviction', startSec: 10, endSec: 13, line: copy.core.notACoder },
  { id: 'title', kind: 'title', startSec: 13, endSec: 16, line: copy.core.title },
  { id: 'graphReveal', kind: 'caption', shotLabel: 'Shot 2', startSec: 16, endSec: 22, line: copy.core.graphReveal },
  { id: 'dispatch', kind: 'caption', shotLabel: 'Shot 2', startSec: 22, endSec: 28, line: copy.core.dispatch },
  { id: 'noLanes', kind: 'conviction', startSec: 28, endSec: 30, line: copy.core.noLanes },
  { id: 'timelapse', kind: 'timelapse', shotLabel: 'Shot 3', startSec: 30, endSec: 40, lowerThird: copy.core.lowerThird },
  { id: 'needsHelp', kind: 'caption', shotLabel: 'Shot 4', startSec: 40, endSec: 44, line: copy.core.needsHelp },
  { id: 'collide', kind: 'conviction', startSec: 44, endSec: 46, line: copy.core.collide },
  { id: 'conflict', kind: 'caption', shotLabel: 'Shot 5', startSec: 46, endSec: 52, line: copy.core.conflict },
  { id: 'dogfood', kind: 'caption', shotLabel: 'Shot 6', startSec: 52, endSec: 58, line: copy.core.dogfood },
];

/** Ending A (ProductCut), 0:58-1:08. `roadmap` is the optional Gas City beat. */
const PRODUCT_ENDING_BEATS: Beat[] = [
  { id: 'runsInVsCode', kind: 'conviction', startSec: 58, endSec: 62, line: copy.endingA.runsInVsCode },
  { id: 'roadmap', kind: 'conviction', startSec: 62, endSec: 65, line: copy.endingA.roadmap, optional: true },
  { id: 'cta', kind: 'contact', startSec: 65, endSec: 68, name: copy.endingA.cta, url: copy.endingA.link },
];

// (1:13 - 1:01) / 5 montage lines = 2.4s (72 frames) each at 30fps. Spelled
// out rather than computed by repeated addition, to keep these exact in
// floating point.
const MONTAGE_BREAKPOINTS_SEC = [61, 63.4, 65.8, 68.2, 70.6, 73];
const montageBeat = (index: number): Beat => ({
  id: `montage${index}`,
  kind: 'conviction',
  startSec: MONTAGE_BREAKPOINTS_SEC[index],
  endSec: MONTAGE_BREAKPOINTS_SEC[index + 1],
  line: copy.endingB.montage[index],
});

/** Ending B (HiringCut), 0:58-1:29. `onCamera` is the optional on-camera beat. */
const HIRING_ENDING_BEATS: Beat[] = [
  { id: 'everyFeature', kind: 'conviction', startSec: 58, endSec: 61, line: copy.endingB.everyFeature },
  ...copy.endingB.montage.map((_, index) => montageBeat(index)),
  { id: 'bio', kind: 'conviction', startSec: 73, endSec: 80, line: copy.endingB.bio },
  { id: 'onCamera', kind: 'conviction', startSec: 80, endSec: 85, line: copy.endingB.onCamera, optional: true },
  { id: 'finalContact', kind: 'contact', startSec: 85, endSec: 89, name: copy.endingB.tagline, url: copy.endingB.site.text },
];

/**
 * Drops `optionalId` from `beats` and pads its duration onto the beat right
 * before it, so total length and every other beat's timing are unaffected
 * and no gap opens where the dropped beat used to be.
 */
function dropOptional(beats: Beat[], optionalId: string): Beat[] {
  const index = beats.findIndex((beat) => beat.id === optionalId);
  if (index <= 0) {
    throw new Error(`dropOptional: "${optionalId}" not found, or has no preceding beat to pad`);
  }
  const dropped = beats[index];
  const previous = beats[index - 1];
  const padded: Beat = { ...previous, endSec: previous.endSec + (dropped.endSec - dropped.startSec) };
  return [...beats.slice(0, index - 1), padded, ...beats.slice(index + 1)];
}

export interface ProductCutFlags {
  includeGasCityRoadmap?: boolean;
}

export const buildProductCutBeats = ({ includeGasCityRoadmap = true }: ProductCutFlags = {}): Beat[] => {
  const beats = [...CORE_BEATS, ...PRODUCT_ENDING_BEATS];
  return includeGasCityRoadmap ? beats : dropOptional(beats, 'roadmap');
};

export interface HiringCutFlags {
  includeOnCamera?: boolean;
}

export const buildHiringCutBeats = ({ includeOnCamera = true }: HiringCutFlags = {}): Beat[] => {
  const beats = [...CORE_BEATS, ...HIRING_ENDING_BEATS];
  return includeOnCamera ? beats : dropOptional(beats, 'onCamera');
};

const totalDurationSec = (beats: Beat[]): number => beats[beats.length - 1].endSec;

export const CORE_DURATION_SEC = totalDurationSec(CORE_BEATS);
export const CORE_DURATION_FRAMES = secToFrames(CORE_DURATION_SEC);

export const PRODUCT_DURATION_SEC = totalDurationSec(buildProductCutBeats());
export const PRODUCT_DURATION_FRAMES = secToFrames(PRODUCT_DURATION_SEC);

export const HIRING_DURATION_SEC = totalDurationSec(buildHiringCutBeats());
export const HIRING_DURATION_FRAMES = secToFrames(HIRING_DURATION_SEC);
