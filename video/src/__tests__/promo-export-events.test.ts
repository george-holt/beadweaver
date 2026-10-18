import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { parseEventLog } from '../lib/events';

// bw-vzhd.12 AC3: the promo capture exporter's output must validate against this project's own events.json
// loader. Loaded with `require` (not a static import) so this test file's own typecheck does not need the
// exporter (a plain CommonJS script outside this project, scripts/demo/promo/export-events.js) to be a TS module.
const require = createRequire(import.meta.url);
const { buildEventLog } = require('../../../scripts/demo/promo/export-events.js') as {
  buildEventLog(beadComments: Array<[string, string[]]>, recordingStart: string): unknown[];
};

const START = '2026-10-18T08:00:00.000Z';

function ev(kind: string, at: string, over: Record<string, unknown> = {}): string {
  return `bw-event ${JSON.stringify({ v: 1, at, kind, ...over })}`;
}

describe('export-events.js output validates against the events.json loader (bw-vzhd.5)', () => {
  it('loads an exported log with parseEventLog, in the kinds and order the exporter produced', () => {
    const beadComments: Array<[string, string[]]> = [
      [
        'bw-aqzt',
        [
          ev('sling', START),
          ev('state', '2026-10-18T08:05:00.000Z', { to: 'needs-input' }),
          ev('verify', '2026-10-18T08:06:00.000Z', { attempt: 1, passed: false, failed: ['npm test'] }),
          ev('conflict', '2026-10-18T08:07:00.000Z', { files: ['a.ts'] }),
          ev('conflict-resolved', '2026-10-18T08:08:00.000Z', { files: ['a.ts'] }),
          ev('verify', '2026-10-18T08:09:00.000Z', { attempt: 2, passed: true, failed: [] }),
          ev('state', '2026-10-18T08:10:00.000Z', { to: 'merged' }),
        ],
      ],
    ];

    const exported = buildEventLog(beadComments, START);
    const loaded = parseEventLog(exported);

    expect(loaded.map((e) => e.kind)).toEqual([
      'dispatched',
      'running',
      'needs-input',
      'verify-fail',
      'conflict',
      'conflict-resolved',
      'verify-pass',
      'merged',
    ]);
    expect(loaded.every((e) => e.beadId === 'bw-aqzt')).toBe(true);
    expect(loaded.every((e) => e.t >= 0)).toBe(true);
  });
});
