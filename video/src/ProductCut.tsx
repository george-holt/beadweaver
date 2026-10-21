import React from 'react';
import { AbsoluteFill } from 'remotion';
import { BeatSequence } from './Core';
import { Music } from './components/Music';
import { buildProductCutBeats, CORE_DURATION_FRAMES, PRODUCT_DURATION_FRAMES } from './timeline';

export { CORE_DURATION_FRAMES, PRODUCT_DURATION_FRAMES };

export const ProductCut: React.FC = () => (
  <AbsoluteFill>
    <Music totalDurationFrames={PRODUCT_DURATION_FRAMES} />
    {buildProductCutBeats().map((beat) => (
      <BeatSequence key={beat.id} beat={beat} />
    ))}
  </AbsoluteFill>
);
