import React from 'react';
import { AbsoluteFill, AnyZodObject, Composition, staticFile } from 'remotion';
import { FPS, HEIGHT, WIDTH } from './config';
import { Gallery, GALLERY_DURATION_FRAMES } from './Gallery';
import { ProductCut, PRODUCT_DURATION_FRAMES } from './ProductCut';
import { HiringCut, HIRING_DURATION_FRAMES } from './HiringCut';
import { Music } from './components/Music';
import { CounterPreview, COUNTER_PREVIEW_SLOT_SEC } from './components/CounterPreview';
import { Footage, FootageProps } from './components/Footage';
import { shotSample } from './shots/shot-sample';

const FOOTAGE_PREVIEW_DURATION_SEC = 8;

// Default props show the missing-file fallback; override `src` via --props
// (e.g. to staticFile('test-3840x2100.mp4')) to preview the real-video path.
const FOOTAGE_PREVIEW_DEFAULT_PROPS: FootageProps & Record<string, unknown> = {
  src: staticFile('does-not-exist.mp4'),
  sourceWidth: shotSample.sourceWidth,
  sourceHeight: shotSample.sourceHeight,
  cropOffsetX: shotSample.cropOffsetX,
  cropOffsetY: shotSample.cropOffsetY,
  startOffsetSec: shotSample.startOffsetSec,
  speedRanges: shotSample.speedRanges,
  zooms: [{ atSec: 2, durationSec: 2, rect: { x: 1000, y: 500, w: 1280, h: 720 } }],
};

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
    <Composition
      id="Gallery"
      component={Gallery}
      durationInFrames={GALLERY_DURATION_FRAMES}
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
    {/* Test harness for bw-vzhd.4 AC4: `npx remotion still` Footage with and without the file present. */}
    <Composition<AnyZodObject, FootageProps & Record<string, unknown>>
      id="FootagePreview"
      component={Footage}
      durationInFrames={FOOTAGE_PREVIEW_DURATION_SEC * FPS}
      fps={FPS}
      width={WIDTH}
      height={HEIGHT}
      defaultProps={FOOTAGE_PREVIEW_DEFAULT_PROPS}
    />
  </>
);
