import React from 'react';
import { AbsoluteFill } from 'remotion';
import { BeatSequence } from './Core';
import { Music } from './components/Music';
import {
  buildProductCutBeats,
  CORE_DURATION_FRAMES,
  PRODUCT_DURATION_FRAMES,
  ProductCutFlags,
} from './timeline';

export { CORE_DURATION_FRAMES, PRODUCT_DURATION_FRAMES };

export const ProductCut: React.FC<ProductCutFlags> = (flags) => (
  <AbsoluteFill>
    <Music totalDurationFrames={PRODUCT_DURATION_FRAMES} />
    {buildProductCutBeats(flags).map((beat) => (
      <BeatSequence key={beat.id} beat={beat} />
    ))}
  </AbsoluteFill>
);
