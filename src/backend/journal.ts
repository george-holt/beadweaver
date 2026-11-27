/**
 * The extension's face of the local journal (bw-kszn events, bw-puau measurements). The file layout, the writer and the
 * reader are the kit's two modules, `kit/hooks/lib/local-events.js` (writer) and `kit/hooks/lib/journal-reader.js`
 * (reader), which the kit hooks and the metrics scripts use too; this file only types them for the extension (esbuild
 * bundles them into dist/extension.js). Nothing here knows a path or a line format.
 */

import { METADATA_PLACEMENT } from './dataPlacement';

interface JournalWriter {
  beadsDirOf(root: string): string;
  eventFile(beadsDir: string, id: string): string;
  journalDir(beadsDir: string): string;
  appendEvent(beadsDir: string, id: string, text: string): void;
  MEASUREMENTS_SUFFIX: string;
  recordMeasurement(beadsDir: string, id: string, key: string, value: string | null, at?: string): void;
}

interface JournalReader {
  eventTexts(beadsDir: string, id: string): string[];
  measurementsOf(beadsDir: string, id: string): Record<string, string | null>;
  measuredIds(beadsDir: string): Set<string>;
  overlayMetadata(metadata: Record<string, unknown> | undefined, measurements: Record<string, string | null>): Record<string, unknown> | undefined;
}

// A literal path so esbuild bundles it; the same depth from src/ and from out/ (compile:tests), so it resolves in both.
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const writer: JournalWriter = require('../../kit/hooks/lib/local-events');
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const reader: JournalReader = require('../../kit/hooks/lib/journal-reader');

/** Whether the data placement table (src/dispatch/dataPlacement.ts) sends metadata `key` to the journal rather than the bead. */
export function isJournalKey(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(METADATA_PLACEMENT, key) && METADATA_PLACEMENT[key].home === 'journal';
}
