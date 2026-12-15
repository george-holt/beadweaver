'use strict';
/**
 * Cropping a screen shot to its subject (bw-myte, treatment B of picture-review/findings.md).
 *
 * A shot's picture view keeps its aspect (viewOf), so a crop is a smaller rectangle of the same shape: the subject's box
 * plus a margin, widened to the view's aspect. It is folded into the camera path (each keyframe zooms in by the crop's
 * share and moves its centre), so the pixels come from the same 2x canvas the camera already reads: sharp, with no extra
 * filter. The box is measured on a rendered frame (subject.js boxOf), in shares of the view as the shot is framed now.
 */
const { zoomCap, keepInside } = require('./camera');

/** Empty share of the view kept around the subject on each side. */
const MARGIN = 0.03;

/**
 * The crop rectangle, `{ u0, v0, u1, v1 }` in shares of the view, for a subject `box` (`[u0, v0, u1, v1]`, shares of the
 * view). Same aspect as the view, so its width share equals its height share; centred on the box, kept inside the view.
 * Only shots without the corner marker are cropped (the marker sits in the view's top right).
 */
function cropRect(box, { margin = MARGIN } = {}) {
  const [u0, v0, u1, v1] = box;
  const side = Math.min(1, Math.max(u1 - u0, v1 - v0) + 2 * margin);
  const cu = Math.max(side / 2, Math.min(1 - side / 2, (u0 + u1) / 2));
  const cv = Math.max(side / 2, Math.min(1 - side / 2, (v0 + v1) / 2));
  return { u0: cu - side / 2, v0: cv - side / 2, u1: cu + side / 2, v1: cv + side / 2 };
}

/** The share of the cropped view's width a subject `box` takes (what acceptance criterion 1 asks to be at least 0.8). */
function fillAfter(box, rect) {
  return (box[2] - box[0]) / (rect.u1 - rect.u0);
}

/**
 * A camera path (camera.js keyframes `{ t, z, cx, cy }`, canvas pixels) tightened to `rect`: each keyframe's zoom divided
 * by the crop's width share, its centre moved to the crop's centre (shares of that keyframe's own view), then kept inside
 * the canvas and within the sharpness cap.
 */
function cropPath(path, rect, canvas) {
  return path.map(({ t, z, cx, cy }) => ({ t, ...cropKey({ z, cx, cy }, rect, canvas) }));
}

/** One camera state `{ z, cx, cy }` tightened to `rect` (cropPath's step): a hand frame's own `crop` is applied to its keyframe with it. */
function cropKey({ z, cx, cy }, rect, canvas) {
  const w = rect.u1 - rect.u0;
  const du = (rect.u0 + rect.u1) / 2 - 0.5;
  const dv = (rect.v0 + rect.v1) / 2 - 0.5;
  const nz = Math.min(zoomCap(canvas), z / w);
  return keepInside(nz, cx + (du * canvas.width) / z, cy + (dv * canvas.height) / z, canvas);
}

module.exports = { MARGIN, cropRect, fillAfter, cropPath, cropKey };
