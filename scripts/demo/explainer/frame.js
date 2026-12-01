'use strict';

/*
 * The explainer film's frame (bw-vjme): 1920x1080, the top STRIP_HEIGHT the strip, the bottom CAPTION_BAND (about 11 percent
 * of the height) reserved for the burned-in captions, and the picture between them. A screen take is recorded from a VS Code
 * window shaped to exactly that picture (the harness's `shape`, windowSize), so the film shows its pixels at half size and
 * nothing is scaled afterwards; a caption never lands on UI because the band holds none.
 */

const FRAME = { width: 1920, height: 1080 };
/**
 * The explainer film's output: its frame and 60 frames a second (bw-fjvz), the rate of the cold open it opens with, so the film
 * has one frame rate throughout and its camera moves, dissolves and the cold open's pan are all drawn at 60. The Dale film
 * (scripts/demo/dale/assemble.js OUTPUT) stays at 30.
 */
const OUTPUT = { ...FRAME, fps: 60 };
/** The strip along the top of sections 3 to 7 (slides.js draws it). */
const STRIP_HEIGHT = 72;
/** The share of the frame's height reserved for captions below the picture (George, 2026-11-21: about 11 percent). */
const CAPTION_BAND_SHARE = 0.11;
/** The band in film pixels, even: 120 of 1080. */
const CAPTION_BAND = 2 * Math.ceil((FRAME.height * CAPTION_BAND_SHARE) / 2);
/** Everything above the band: 960. */
const PICTURE_HEIGHT = FRAME.height - CAPTION_BAND;
/** What a screen take under the strip fills, in film pixels: 1920x888. */
const TAKE_PICTURE = { width: FRAME.width, height: PICTURE_HEIGHT - STRIP_HEIGHT };

/**
 * The VS Code window the takes record, for a screen `width` pixels wide: the picture's shape (1776 high at 4K), so its
 * recording needs no letterboxing and ends above the caption band.
 */
function windowSize(width) {
  return { width, height: 2 * Math.round((width * TAKE_PICTURE.height) / TAKE_PICTURE.width / 2) };
}

/** The harness's `shape` for a take (promo/harness.js): the window's height as a share of its width. */
const WINDOW_SHAPE = { heightPerWidth: TAKE_PICTURE.height / TAKE_PICTURE.width };

/**
 * The settings every explainer screen take records with: no activity bar down the left edge (the sidebar is closed by the
 * scenario), and (bw-mxgh) no window title, which reads "[Extension Development Host] bw-demo", and no status bar, which
 * carries a "metric alerts" badge: neither is something a non-developer viewer can follow.
 *
 * The title is hidden by where the take is filmed, not by a setting (bw-dwuv): `window.customTitleBarVisibility: never` did
 * nothing on Windows (take 3 showed the title and the File, Edit menu in both screen takes), so the window has a *native*
 * title bar, outside the page, with the menu hidden, and the recorder films only the client area under it (screen-helper.js
 * `fitClientArea`, the harness's `shape`). The native bar is never in a frame; the window is grown by its height so the
 * client area is exactly the picture.
 *
 * The menu is `toggle`, not `hidden` (bw-eudp): Electron draws the menu bar inside the client area, outside the page, and
 * with `hidden` it was there in every frame (a white strip of File, Edit, Selection..., take 19) and took about 40 of the
 * picture's 4K rows from the page (innerHeight 804 css px at 2.16 instead of 822); `toggle` hides it until Alt is pressed,
 * which no take does. menu-strip.js checks the recording for it.
 */
const FRAME_SETTINGS = {
  'workbench.activityBar.location': 'hidden',
  'window.titleBarStyle': 'native',
  'window.menuBarVisibility': 'toggle',
  // A right-click menu is drawn by the page, not by Windows, so the take can read and click it and the film shows it
  // (src/test/demo/contextMenu.ts, bw-ekvv): with the native bar the default is the native menu, outside the picture.
  'window.menuStyle': 'custom',
  // With the custom menu style VS Code also draws its own 43 px title bar in the page (the take's TITLE_BAR_HIDDEN check failed
  // on it); `never` hides it again. Alone, with a custom title bar style, it did nothing on Windows (take 3, bw-dwuv).
  'window.customTitleBarVisibility': 'never',
  'window.commandCenter': false,
  'workbench.layoutControl.enabled': false,
  'workbench.statusBar.visible': false,
};

module.exports = { OUTPUT, FRAME, STRIP_HEIGHT, CAPTION_BAND_SHARE, CAPTION_BAND, PICTURE_HEIGHT, TAKE_PICTURE, windowSize, WINDOW_SHAPE, FRAME_SETTINGS };
