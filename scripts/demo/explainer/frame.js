'use strict';

/*
 * The explainer film's frame (bw-vjme, bw-gtru): 1920x1080, the top STRIP_HEIGHT the strip (sections 3 to 7), and the picture
 * below it down to the frame's bottom: no band is kept for captions, which are a soft track. A screen take is recorded from a
 * VS Code window shaped to exactly that picture (the harness's `shape`, windowSize), so the film shows its pixels at half size
 * and nothing is scaled afterwards, cropped or letterboxed.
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
/** The whole frame's height: captions are a soft track (bw-fjvz), so no band is kept below the picture (bw-gtru retired bw-vjme's 11 percent). */
const PICTURE_HEIGHT = FRAME.height;
/** What a screen take under the strip fills, in film pixels: 1920x1008. */
const TAKE_PICTURE = { width: FRAME.width, height: PICTURE_HEIGHT - STRIP_HEIGHT };

/**
 * The VS Code window the takes record, for a screen `width` pixels wide: the picture's shape (2016 high at 4K), so its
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
  // The whole film is VS Code's Dark Modern, the default dark theme, from the first frame (bw-zdrm): set explicitly so a take is
  // never recorded in whatever theme the recording machine happens to use. A lighter theme was tried and rejected ("it just
  // doesn't look like VS Code when it's too light"); the slides are drawn from THEME below so they belong to the same product.
  'workbench.colorTheme': 'Default Dark Modern',
  // The OS colour scheme is not followed either (bw-cajp), so a take on a light-mode machine films the same.
  'window.autoDetectColorScheme': false,
  'window.autoDetectHighContrast': false,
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
  // The editor's minimap is a second, tiny copy of the file down the right edge that nothing in the film points at (bw-gtru).
  'editor.minimap.enabled': false,
};

/**
 * VS Code Dark Modern's own palette (the theme's editor.background, sideBar/panel background, input and border colours and
 * focus blue), as 0xrrggbb for ffmpeg: what the slides, the strip and the in-between frame of a scene change are drawn from
 * (bw-zdrm), so they read as part of the same product as the takes, not flat black.
 */
const THEME = {
  name: 'Default Dark Modern',
  /** editor.background: the slides' background. */
  background: '0x1f1f1f',
  /** sideBar.background / panel.background: the lighter-or-darker surface the sparse slides sit on. */
  panel: '0x181818',
  /** The raised surface (input.background, the title bar's grey): the strip and a panel's border. */
  raised: '0x2b2b2b',
  border: '0x3c3c3c',
  /** focusBorder / button.background blue, and its lighter text form. */
  accent: '0x0078d4',
  accentText: '0x4daafc',
  text: '0xcccccc',
  textBright: '0xffffff',
  muted: '0x9d9d9d',
  dim: '0x5a5a5a',
};

module.exports = { THEME, OUTPUT, FRAME, STRIP_HEIGHT, PICTURE_HEIGHT, TAKE_PICTURE, windowSize, WINDOW_SHAPE, FRAME_SETTINGS };
