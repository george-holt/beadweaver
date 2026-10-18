import React from 'react';
import { AbsoluteFill, Sequence } from 'remotion';
import { CORE_DURATION_FRAMES, FPS } from './config';
import { Core } from './Core';

export const PRODUCT_ENDING_DURATION_SEC = 10; // 0:58-1:08, Ending A
export const PRODUCT_ENDING_DURATION_FRAMES = PRODUCT_ENDING_DURATION_SEC * FPS;
export const PRODUCT_DURATION_FRAMES = CORE_DURATION_FRAMES + PRODUCT_ENDING_DURATION_FRAMES;

const ProductEnding: React.FC = () => <AbsoluteFill style={{ backgroundColor: 'black' }} />;

export const ProductCut: React.FC = () => (
  <AbsoluteFill>
    <Sequence from={0} durationInFrames={CORE_DURATION_FRAMES}>
      <Core />
    </Sequence>
    <Sequence from={CORE_DURATION_FRAMES} durationInFrames={PRODUCT_ENDING_DURATION_FRAMES}>
      <ProductEnding />
    </Sequence>
  </AbsoluteFill>
);
