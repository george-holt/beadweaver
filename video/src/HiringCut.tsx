import React from 'react';
import { AbsoluteFill, Sequence } from 'remotion';
import { CORE_DURATION_FRAMES, FPS } from './config';
import { Core } from './Core';

export const HIRING_ENDING_DURATION_SEC = 31; // 0:58-1:29, Ending B
export const HIRING_ENDING_DURATION_FRAMES = HIRING_ENDING_DURATION_SEC * FPS;
export const HIRING_DURATION_FRAMES = CORE_DURATION_FRAMES + HIRING_ENDING_DURATION_FRAMES;

const HiringEnding: React.FC = () => <AbsoluteFill style={{ backgroundColor: 'black' }} />;

export const HiringCut: React.FC = () => (
  <AbsoluteFill>
    <Sequence from={0} durationInFrames={CORE_DURATION_FRAMES}>
      <Core />
    </Sequence>
    <Sequence from={CORE_DURATION_FRAMES} durationInFrames={HIRING_ENDING_DURATION_FRAMES}>
      <HiringEnding />
    </Sequence>
  </AbsoluteFill>
);
