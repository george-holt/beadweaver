import React from 'react';
import { AbsoluteFill } from 'remotion';
import { HEIGHT } from '../config';
import { SAFE_MARGIN, TEXT_SAFE_BOX } from '../lib/safeZone';

// >=48px floor at 1080p height and >=7:1 contrast against the plate are
// asserted against these two constants in cards.test.tsx.
export const SUBTITLE_FONT_SIZE = 56;
export const SUBTITLE_TEXT_COLOR = '#FFFFFF';
export const SUBTITLE_PLATE_COLOR = '#121212';
export const SUBTITLE_BLOCK_HEIGHT = 180;

export const SUBTITLE_BOX = {
  x: TEXT_SAFE_BOX.x,
  y: HEIGHT - SAFE_MARGIN - SUBTITLE_BLOCK_HEIGHT,
  width: TEXT_SAFE_BOX.width,
  height: SUBTITLE_BLOCK_HEIGHT,
};

export interface SubtitleProps {
  /** Burned-in caption text, at most two lines. */
  lines: [string] | [string, string];
}

/** Pure presentational layer: no hooks, safe to render outside a composition. */
export const SubtitleLayout: React.FC<SubtitleProps> = ({ lines }) => (
  <AbsoluteFill>
    <div
      style={{
        position: 'absolute',
        left: SUBTITLE_BOX.x,
        top: SUBTITLE_BOX.y,
        width: SUBTITLE_BOX.width,
        height: SUBTITLE_BOX.height,
        backgroundColor: SUBTITLE_PLATE_COLOR,
        borderRadius: 20,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
      }}
    >
      {lines.map((line, index) => (
        <span
          key={index}
          style={{
            color: SUBTITLE_TEXT_COLOR,
            fontFamily: 'sans-serif',
            fontSize: SUBTITLE_FONT_SIZE,
            fontWeight: 600,
            textAlign: 'center',
          }}
        >
          {line}
        </span>
      ))}
    </div>
  </AbsoluteFill>
);

// Subtitle has no fade of its own: it is shown or hidden by the caller's
// Sequence window, so it never needs useCurrentFrame.
export const Subtitle: React.FC<SubtitleProps> = (props) => <SubtitleLayout {...props} />;
