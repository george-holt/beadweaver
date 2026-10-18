import React from 'react';
import { AbsoluteFill, Sequence } from 'remotion';
import { CORE_DURATION_FRAMES, FPS, SHOT_SLOTS } from './config';

const SLATE_COLORS = ['#1d4ed8', '#047857', '#b45309', '#be123c', '#6d28d9', '#0e7490'];

const colorForLabel = (label: string): string => {
  const shotNumber = Number(label.replace('Shot ', ''));
  return SLATE_COLORS[(shotNumber - 1) % SLATE_COLORS.length];
};

const Slate: React.FC<{ label: string }> = ({ label }) => (
  <AbsoluteFill
    style={{
      backgroundColor: colorForLabel(label),
      alignItems: 'center',
      justifyContent: 'center',
    }}
  >
    <span style={{ color: 'white', fontSize: 80, fontFamily: 'sans-serif' }}>{label}</span>
  </AbsoluteFill>
);

export const Core: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: 'black' }}>
    {SHOT_SLOTS.map((slot, index) => (
      <Sequence
        key={`${slot.label}-${index}`}
        from={slot.startSec * FPS}
        durationInFrames={slot.durationSec * FPS}
      >
        <Slate label={slot.label} />
      </Sequence>
    ))}
  </AbsoluteFill>
);

export { CORE_DURATION_FRAMES };
