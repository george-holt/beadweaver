import React from 'react';
import { AbsoluteFill, Sequence } from 'remotion';
import { Beat, CORE_BEATS, CORE_DURATION_FRAMES, secToFrames } from './timeline';
import { ContactCard } from './components/ContactCard';
import { ConvictionCard } from './components/ConvictionCard';
import { Counter } from './components/Counter';
import { LowerThird } from './components/LowerThird';
import { Subtitle } from './components/Subtitle';
import { TitleCard } from './components/TitleCard';
import { TimelapseEvent } from './lib/events';
import { SpeedRange } from './lib/timelapse';

// One colour per shot, Shots 1-8 (7 and 8 added by beat sheet rev 2).
const SLATE_COLORS = ['#1d4ed8', '#047857', '#b45309', '#be123c', '#6d28d9', '#0e7490', '#4d7c0f', '#a21caf'];

export const slateColor = (label: string): string => {
  const shotNumber = Number(label.replace('Shot ', ''));
  return SLATE_COLORS[(shotNumber - 1) % SLATE_COLORS.length];
};

const Slate: React.FC<{ label: string }> = ({ label }) => (
  <AbsoluteFill
    style={{
      backgroundColor: slateColor(label),
      alignItems: 'center',
      justifyContent: 'center',
    }}
  >
    <span style={{ color: 'white', fontSize: 80, fontFamily: 'sans-serif' }}>{label}</span>
  </AbsoluteFill>
);

// No real event log is wired in yet: the footage swap (bw-vzhd.10) checks the
// counter against each real events.json. Until then the timelapse beat shows
// a resting state over the placeholder slate.
const PLACEHOLDER_TIMELAPSE_EVENTS: TimelapseEvent[] = [];
const PLACEHOLDER_TIMELAPSE_SPEED_RANGES: SpeedRange[] = [{ fromSec: 0, toSec: 8, rate: 1 }];

/** Maps one beat to the components that render it. */
export const renderBeat = (beat: Beat): React.ReactNode => {
  switch (beat.kind) {
    case 'caption':
      return (
        <>
          <Slate label={beat.shotLabel} />
          <Subtitle lines={[beat.line.text]} />
        </>
      );
    case 'title':
      return <TitleCard text={beat.line.text} />;
    case 'conviction':
      return <ConvictionCard text={beat.line.text} />;
    case 'timelapse':
      return (
        <>
          <Slate label={beat.shotLabel} />
          <Counter
            events={PLACEHOLDER_TIMELAPSE_EVENTS}
            speedRanges={PLACEHOLDER_TIMELAPSE_SPEED_RANGES}
          />
          <LowerThird
            text={beat.lowerThird.text}
            durationInFrames={secToFrames(beat.endSec) - secToFrames(beat.startSec)}
          />
        </>
      );
    case 'contact':
      return <ContactCard name={beat.name.text} line="" url={beat.url} />;
  }
};

/** One Sequence per beat, at its frame range. */
export const BeatSequence: React.FC<{ beat: Beat }> = ({ beat }) => {
  const from = secToFrames(beat.startSec);
  const durationInFrames = secToFrames(beat.endSec) - from;
  return (
    <Sequence from={from} durationInFrames={durationInFrames}>
      {renderBeat(beat)}
    </Sequence>
  );
};

export const Core: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: 'black' }}>
    {CORE_BEATS.map((beat) => (
      <BeatSequence key={beat.id} beat={beat} />
    ))}
  </AbsoluteFill>
);

export { CORE_DURATION_FRAMES };
