import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { TimelapseEvent } from '../lib/events';
import { SpeedRange, computeCounterState } from '../lib/timelapse';

export interface CounterProps {
  events: TimelapseEvent[];
  speedRanges: SpeedRange[];
}

/**
 * Time-lapse overlay for Shot 3: beads merged, interventions and the
 * accelerated elapsed clock, all derived from the shot's event log and its
 * speed ranges so the numbers stay correct when the footage is sped up.
 * Never mounted for Shot 1 or Shot 6, which have no event log.
 */
export const Counter: React.FC<CounterProps> = ({ events, speedRanges }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { merged, interventions, elapsed } = computeCounterState(events, speedRanges, frame / fps);

  return (
    <AbsoluteFill style={{ justifyContent: 'flex-start', alignItems: 'flex-end' }}>
      <div
        style={{
          margin: 24,
          padding: '12px 20px',
          borderRadius: 8,
          backgroundColor: 'rgba(0, 0, 0, 0.55)',
          color: 'white',
          fontFamily: 'sans-serif',
          fontSize: 28,
          textAlign: 'right',
          lineHeight: 1.4,
        }}
      >
        <div>{merged} beads merged</div>
        <div>{interventions} interventions</div>
        <div>{elapsed} elapsed</div>
      </div>
    </AbsoluteFill>
  );
};
