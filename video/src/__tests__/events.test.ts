import { describe, expect, it } from 'vitest';
import { parseEventLog, parseRecordingMeta } from '../lib/events';
import sampleEvents from '../../fixtures/shot-sample/events.json';
import sampleRecordingMeta from '../../fixtures/shot-sample/recording-meta.json';

describe('parseEventLog', () => {
  it('rejects an event with an unknown kind', () => {
    expect(() => parseEventLog([{ t: 0, kind: 'dispatched', beadId: 'bw-aqzt' }, { t: 1, kind: 'bogus', beadId: 'bw-bdrk' }])).toThrow(
      /event 1/,
    );
  });

  it('rejects an event with a negative t', () => {
    expect(() => parseEventLog([{ t: -1, kind: 'dispatched', beadId: 'bw-aqzt' }])).toThrow(/event 0/);
  });

  it('rejects an event missing beadId', () => {
    expect(() => parseEventLog([{ t: 0, kind: 'dispatched' }])).toThrow(/event 0/);
  });

  it('accepts the sample fixture', () => {
    const events = parseEventLog(sampleEvents);
    expect(events.length).toBe(sampleEvents.length);
    expect(events.every((e) => typeof e.beadId === 'string')).toBe(true);
  });

  it('sorts events by t', () => {
    const events = parseEventLog([
      { t: 300, kind: 'merged', beadId: 'bw-aqzt' },
      { t: 0, kind: 'dispatched', beadId: 'bw-aqzt' },
      { t: 150, kind: 'running', beadId: 'bw-aqzt' },
    ]);
    expect(events.map((e) => e.t)).toEqual([0, 150, 300]);
  });
});

describe('parseRecordingMeta', () => {
  it('accepts the sample fixture', () => {
    const meta = parseRecordingMeta(sampleRecordingMeta);
    expect(Number.isNaN(Date.parse(meta.recordingStart))).toBe(false);
  });

  it('rejects a missing recordingStart', () => {
    expect(() => parseRecordingMeta({})).toThrow(/recordingStart/);
  });

  it("accepts the rig's recording-meta.json shape (startedAt, not recordingStart)", () => {
    const rigMeta = { startedAt: '2026-10-15T13:00:00.000Z', width: 3840, height: 2100, fps: 30, source: { kind: 'region', x: 0, y: 0 } };
    const meta = parseRecordingMeta(rigMeta);
    expect(meta.recordingStart).toBe('2026-10-15T13:00:00.000Z');
  });
});
