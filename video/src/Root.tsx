import React from 'react';
import { Composition } from 'remotion';
import { FPS, HEIGHT, WIDTH } from './config';
import { ProductCut, PRODUCT_DURATION_FRAMES } from './ProductCut';
import { HiringCut, HIRING_DURATION_FRAMES } from './HiringCut';
import { CounterPreview, COUNTER_PREVIEW_SLOT_SEC } from './components/CounterPreview';

export const RemotionRoot: React.FC = () => (
  <>
    <Composition
      id="ProductCut"
      component={ProductCut}
      durationInFrames={PRODUCT_DURATION_FRAMES}
      fps={FPS}
      width={WIDTH}
      height={HEIGHT}
    />
    <Composition
      id="HiringCut"
      component={HiringCut}
      durationInFrames={HIRING_DURATION_FRAMES}
      fps={FPS}
      width={WIDTH}
      height={HEIGHT}
    />
    {/* Test harness for bw-vzhd.5 AC6: `npx remotion still` the Counter overlay over the sample fixtures. */}
    <Composition
      id="CounterPreview"
      component={CounterPreview}
      durationInFrames={COUNTER_PREVIEW_SLOT_SEC * FPS}
      fps={FPS}
      width={WIDTH}
      height={HEIGHT}
    />
  </>
);
