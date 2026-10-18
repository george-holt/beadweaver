import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { CARD_DURATION_FRAMES, fadeOpacity } from '../lib/cardAnimation';
import { TEXT_SAFE_BOX } from '../lib/safeZone';

export { CARD_DURATION_FRAMES };
export const TITLE_CARD_BOX = TEXT_SAFE_BOX;

export interface TitleCardProps {
  text: string;
  durationInFrames?: number;
}

/** Pure presentational layer: no hooks, safe to render outside a composition. */
export const TitleCardLayout: React.FC<TitleCardProps & { opacity: number }> = ({
  text,
  opacity,
}) => (
  <AbsoluteFill style={{ backgroundColor: 'black' }}>
    <div
      style={{
        position: 'absolute',
        left: TEXT_SAFE_BOX.x,
        top: TEXT_SAFE_BOX.y,
        width: TEXT_SAFE_BOX.width,
        height: TEXT_SAFE_BOX.height,
        opacity,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <span
        style={{
          color: 'white',
          fontFamily: 'sans-serif',
          fontSize: 72,
          fontWeight: 700,
          textAlign: 'center',
        }}
      >
        {text}
      </span>
    </div>
  </AbsoluteFill>
);

export const TitleCard: React.FC<TitleCardProps> = ({
  text,
  durationInFrames = CARD_DURATION_FRAMES,
}) => {
  const frame = useCurrentFrame();
  return <TitleCardLayout text={text} opacity={fadeOpacity(frame, durationInFrames)} />;
};
