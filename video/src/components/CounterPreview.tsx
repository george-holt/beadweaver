import React from 'react';
import { AbsoluteFill, OffthreadVideo } from 'remotion';
import { parseEventLog } from '../lib/events';
import { pickTimelapseSpeed, SpeedRange } from '../lib/timelapse';
import { Counter } from './Counter';
import sampleEvents from '../../fixtures/shot-sample/events.json';
// eslint-disable-next-line @typescript-eslint/no-var-requires
import testVideo from '../../fixtures/test-3840x2100.mp4';

const events = parseEventLog(sampleEvents);
const lastEventSec = events[events.length - 1].t;
const SLOT_SEC = 10;
const speedRanges: SpeedRange[] = [
  { fromSec: 0, toSec: lastEventSec, rate: pickTimelapseSpeed(lastEventSec, SLOT_SEC) },
];

/**
 * Test harness for AC6 of bw-vzhd.5: a still-renderable frame combining
 * placeholder footage with the Counter overlay over the sample fixtures, so
 * `npx remotion still` can be used to visually check the counter's text.
 * Not the real Footage component (bw-vzhd.4, not yet built) -- just a plain
 * video background standing in for it.
 */
export const CounterPreview: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: 'black' }}>
    <OffthreadVideo src={testVideo} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
    <Counter events={events} speedRanges={speedRanges} />
  </AbsoluteFill>
);

export const COUNTER_PREVIEW_SLOT_SEC = SLOT_SEC;
export const COUNTER_PREVIEW_SPEED_RANGES = speedRanges;
export const COUNTER_PREVIEW_EVENTS = events;
