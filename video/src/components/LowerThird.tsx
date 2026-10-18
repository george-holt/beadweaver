import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { HEIGHT } from '../config';
import { fadeOpacity } from '../lib/cardAnimation';
import { SAFE_MARGIN, TEXT_SAFE_BOX } from '../lib/safeZone';

// No fixed ~2.5s default like TitleCard/ConvictionCard: a lower third
// normally spans the whole Sequence it is dropped into, so callers pass
// durationInFrames to match. This default only covers standalone use.
export const LOWER_THIRD_DEFAULT_DURATION_FRAMES = 90;
export const LOWER_THIRD_HEIGHT = 56;
export const LOWER_THIRD_WIDTH = 640;

export const LOWER_THIRD_BOX = {
  x: TEXT_SAFE_BOX.x,
  y: HEIGHT - SAFE_MARGIN - LOWER_THIRD_HEIGHT,
  width: LOWER_THIRD_WIDTH,
  height: LOWER_THIRD_HEIGHT,
};

export interface LowerThirdProps {
  text: string;
  durationInFrames?: number;
}

/** Pure presentational layer: no hooks, safe to render outside a composition. */
export const LowerThirdLayout: React.FC<LowerThirdProps & { opacity: number }> = ({
  text,
  opacity,
}) => (
  <AbsoluteFill>
    <div
      style={{
        position: 'absolute',
        left: LOWER_THIRD_BOX.x,
        top: LOWER_THIRD_BOX.y,
        width: LOWER_THIRD_BOX.width,
        height: LOWER_THIRD_BOX.height,
        opacity,
        display: 'flex',
        alignItems: 'center',
        paddingLeft: 20,
        backgroundColor: 'rgba(0,0,0,0.6)',
        borderRadius: 8,
        boxSizing: 'border-box',
      }}
    >
      <span
        style={{
          color: 'white',
          fontFamily: 'sans-serif',
          fontSize: 28,
          fontWeight: 500,
        }}
      >
        {text}
      </span>
    </div>
  </AbsoluteFill>
);

export const LowerThird: React.FC<LowerThirdProps> = ({
  text,
  durationInFrames = LOWER_THIRD_DEFAULT_DURATION_FRAMES,
}) => {
  const frame = useCurrentFrame();
  return <LowerThirdLayout text={text} opacity={fadeOpacity(frame, durationInFrames)} />;
};
