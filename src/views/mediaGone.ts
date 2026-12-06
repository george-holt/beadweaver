/**
 * The one indicator for demo media that is part of a bead's evidence but no longer on this machine (bw-vbsy.2). Demo
 * media is kept only on the machine that made it and pruned by age (bw-vbsy.1), so an old bead, or a bead from before
 * that cut on a machine that never had its media, names files that are not there. Every screen that shows media
 * renders such a reference through {@link mediaGoneHtml}: plain words, no error, no broken image. No `vscode` import.
 */

import { esc } from './html';

/** The words a missing media reference shows. */
export const MEDIA_GONE_TEXT = 'media no longer kept';

/** A missing media reference: its path, then the words. Quiet text; never a broken `<img>`, never logged. */
export const mediaGoneHtml = (rel: string): string => `<span class="muted media-gone">${esc(rel)} (${MEDIA_GONE_TEXT})</span>`;

/** The media paths (image or video) a piece of free text names. */
export const mediaPathsIn = (text: string): string[] => text.match(/[\w./\\-]+\.(?:png|gif|mp4|svg)\b/gi) ?? [];
