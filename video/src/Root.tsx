import React from 'react';
import { Composition } from 'remotion';
import { FPS, HEIGHT, WIDTH } from './config';
import { ProductCut, PRODUCT_DURATION_FRAMES } from './ProductCut';
import { HiringCut, HIRING_DURATION_FRAMES } from './HiringCut';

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
  </>
);
