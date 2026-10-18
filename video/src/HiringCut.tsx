import React from 'react';
import { AbsoluteFill } from 'remotion';
import { BeatSequence } from './Core';
import { Music } from './components/Music';
import {
  buildHiringCutBeats,
  CORE_DURATION_FRAMES,
  HIRING_DURATION_FRAMES,
  HiringCutFlags,
} from './timeline';

export { CORE_DURATION_FRAMES, HIRING_DURATION_FRAMES };

export const HiringCut: React.FC<HiringCutFlags> = (flags) => (
  <AbsoluteFill>
    <Music totalDurationFrames={HIRING_DURATION_FRAMES} />
    {buildHiringCutBeats(flags).map((beat) => (
      <BeatSequence key={beat.id} beat={beat} />
    ))}
  </AbsoluteFill>
);
