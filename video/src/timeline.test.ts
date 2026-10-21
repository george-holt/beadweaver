import { describe, expect, it } from 'vitest';
import { FPS } from './config';
import { copy, CopyLine } from './copy';
import {
  Beat,
  buildHiringCutBeats,
  buildProductCutBeats,
  CORE_BEATS,
  CORE_DURATION_FRAMES,
  CORE_DURATION_SEC,
  HIRING_DURATION_SEC,
  PRODUCT_DURATION_SEC,
  secToFrames,
} from './timeline';

/** Every beat in the epic's beat sheet (rev 2), independent of timeline.ts, as the ground truth. */
const BEAT_SHEET: Record<string, { startSec: number; endSec: number }> = {
  chaos: { startSec: 0, endSec: 6 },
  buriedQuestion: { startSec: 6, endSec: 10 },
  notACoder: { startSec: 10, endSec: 13 },
  title: { startSec: 13, endSec: 16 },
  graphReveal: { startSec: 16, endSec: 22 },
  dispatch: { startSec: 22, endSec: 28 },
  comesForward: { startSec: 28, endSec: 32 },
  timelapse: { startSec: 32, endSec: 40 },
  oneClick: { startSec: 40, endSec: 44 },
  policy: { startSec: 44, endSec: 48 },
  conflict: { startSec: 48, endSec: 52 },
  dogfood: { startSec: 52, endSec: 58 },
  runsInVsCode: { startSec: 58, endSec: 62 },
  cta: { startSec: 62, endSec: 65 },
  everyFeature: { startSec: 58, endSec: 61 },
  montage0: { startSec: 61, endSec: 63.4 },
  montage1: { startSec: 63.4, endSec: 65.8 },
  montage2: { startSec: 65.8, endSec: 68.2 },
  montage3: { startSec: 68.2, endSec: 70.6 },
  montage4: { startSec: 70.6, endSec: 73 },
  bio: { startSec: 73, endSec: 80 },
  onCamera: { startSec: 80, endSec: 85 },
  finalContact: { startSec: 85, endSec: 89 },
};

function assertContiguous(beats: Beat[]) {
  for (let i = 1; i < beats.length; i++) {
    expect(beats[i].startSec).toBe(beats[i - 1].endSec);
  }
}

describe('Core beats', () => {
  it('are contiguous with no gaps/overlaps', () => {
    assertContiguous(CORE_BEATS);
  });

  it('ends at 58s (1740 frames)', () => {
    expect(FPS).toBe(30);
    expect(CORE_DURATION_SEC).toBe(58);
    expect(CORE_DURATION_FRAMES).toBe(1740);
  });

  it('follows rev 2 order, with each shot on its own slate', () => {
    expect(CORE_BEATS.map((beat) => beat.id)).toEqual([
      'chaos',
      'buriedQuestion',
      'notACoder',
      'title',
      'graphReveal',
      'dispatch',
      'comesForward',
      'timelapse',
      'oneClick',
      'policy',
      'conflict',
      'dogfood',
    ]);
    const shotLabels = Object.fromEntries(
      CORE_BEATS.filter((beat) => 'shotLabel' in beat).map((beat) => [beat.id, (beat as { shotLabel: string }).shotLabel]),
    );
    expect(shotLabels).toEqual({
      chaos: 'Shot 1',
      buriedQuestion: 'Shot 1',
      graphReveal: 'Shot 2',
      dispatch: 'Shot 2',
      comesForward: 'Shot 4',
      timelapse: 'Shot 3',
      oneClick: 'Shot 7',
      policy: 'Shot 8',
      conflict: 'Shot 5',
      dogfood: 'Shot 6',
    });
  });

  it('every Core beat matches the epic beat sheet exactly once', () => {
    for (const beat of CORE_BEATS) {
      expect(BEAT_SHEET[beat.id]).toEqual({ startSec: beat.startSec, endSec: beat.endSec });
    }
    expect(CORE_BEATS.map((beat) => beat.id).sort()).toEqual(
      Object.keys(BEAT_SHEET)
        .filter((id) => CORE_BEATS.some((beat) => beat.id === id))
        .sort(),
    );
  });
});

describe('ProductCut beats', () => {
  const beats = buildProductCutBeats();

  it('are contiguous with no gaps/overlaps', () => {
    assertContiguous(beats);
  });

  it('ends at 1:05 with no roadmap beat (rev 2: ~3s shorter than rev 1)', () => {
    expect(beats.some((beat) => beat.id === 'roadmap')).toBe(false);
    expect(PRODUCT_DURATION_SEC).toBe(65);
  });

  it('every ending beat matches the epic beat sheet exactly once', () => {
    for (const beat of beats) {
      expect(BEAT_SHEET[beat.id]).toEqual({ startSec: beat.startSec, endSec: beat.endSec });
    }
  });
});

describe('HiringCut beats (on-camera slot included)', () => {
  const beats = buildHiringCutBeats();

  it('are contiguous with no gaps/overlaps', () => {
    assertContiguous(beats);
  });

  it('ends at 1:29', () => {
    expect(HIRING_DURATION_SEC).toBe(89);
  });

  it('every ending beat matches the epic beat sheet exactly once', () => {
    for (const beat of beats) {
      expect(BEAT_SHEET[beat.id]).toEqual({ startSec: beat.startSec, endSec: beat.endSec });
    }
  });
});

describe('dropping the optional beat', () => {
  it('keeps HiringCut within 88-92s with no black gap when the on-camera slot is off', () => {
    const beats = buildHiringCutBeats({ includeOnCamera: false });
    assertContiguous(beats);
    expect(beats.some((beat) => beat.id === 'onCamera')).toBe(false);
    const totalSec = beats[beats.length - 1].endSec;
    expect(totalSec).toBeGreaterThanOrEqual(88);
    expect(totalSec).toBeLessThanOrEqual(92);
    expect(totalSec).toBe(HIRING_DURATION_SEC);
  });
});

/** Recursively collects every CopyLine object (by reference) and raw string leaf in `copy`. */
function collectCopyValues(node: unknown, lines: Set<CopyLine>, strings: Set<string>) {
  if (typeof node === 'string') {
    strings.add(node);
  } else if (Array.isArray(node)) {
    node.forEach((item) => collectCopyValues(item, lines, strings));
  } else if (node && typeof node === 'object') {
    if ('text' in node && typeof (node as CopyLine).text === 'string') {
      lines.add(node as CopyLine);
      strings.add((node as CopyLine).text);
    } else {
      Object.values(node).forEach((value) => collectCopyValues(value, lines, strings));
    }
  }
}

describe('on-screen text comes from copy.ts', () => {
  const copyLines = new Set<CopyLine>();
  const copyStrings = new Set<string>();
  collectCopyValues(copy, copyLines, copyStrings);

  const allBeats = [...buildProductCutBeats(), ...buildHiringCutBeats()];

  it('every beat with a `line` references a copy.ts CopyLine object, not a literal', () => {
    for (const beat of allBeats) {
      if ('line' in beat) {
        expect(copyLines.has(beat.line)).toBe(true);
      }
    }
  });

  it('the timelapse beat\'s LowerThird references a copy.ts CopyLine object', () => {
    const timelapseBeat = CORE_BEATS.find((beat) => beat.kind === 'timelapse');
    expect(timelapseBeat).toBeDefined();
    if (timelapseBeat && timelapseBeat.kind === 'timelapse') {
      expect(copyLines.has(timelapseBeat.lowerThird)).toBe(true);
    }
  });

  it('every contact beat\'s name and url reference copy.ts values, not literals', () => {
    const contactBeats = allBeats.filter((beat) => beat.kind === 'contact');
    expect(contactBeats.length).toBeGreaterThan(0);
    for (const beat of contactBeats) {
      if (beat.kind === 'contact') {
        expect(copyLines.has(beat.name)).toBe(true);
        expect(copyStrings.has(beat.url)).toBe(true);
      }
    }
  });
});

describe('secToFrames', () => {
  it('converts seconds to frames at the composition fps', () => {
    expect(secToFrames(1)).toBe(FPS);
    expect(secToFrames(2.4)).toBe(72);
  });
});
