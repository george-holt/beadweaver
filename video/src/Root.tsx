import React from 'react';
import { AbsoluteFill, Composition } from 'remotion';
import { FPS, HEIGHT, WIDTH } from './config';
import { ProductCut, PRODUCT_DURATION_FRAMES } from './ProductCut';
import { HiringCut, HIRING_DURATION_FRAMES } from './HiringCut';
import { Music } from './components/Music';
import { CounterPreview, COUNTER_PREVIEW_SLOT_SEC } from './components/CounterPreview';

const MUSIC_SMOKE_TEST_DURATION_FRAMES = PRODUCT_DURATION_FRAMES;

// Standalone composition so Music.tsx (cue point, fade-out, missing-track
// warning) can be rendered and checked before bw-vzhd.7 wires it into the
// real cuts.
const MusicSmokeTest: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: 'black' }}>
    <Music totalDurationFrames={MUSIC_SMOKE_TEST_DURATION_FRAMES} />
  </AbsoluteFill>
);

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
    <Composition
      id="MusicSmokeTest"
      component={MusicSmokeTest}
      durationInFrames={MUSIC_SMOKE_TEST_DURATION_FRAMES}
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
