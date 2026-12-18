'use strict';

/*
 * The explainer film's follow camera (bw-edyw): the viewport follows the pointer, pushing in on each target it logged
 * (clicks.json, one entry per visible action, bw-ccnp), gliding to the next when it is soon, easing out to the whole
 * screen when it is far off. Pure: a path is `[{ t, z, cx, cy }]` keyframes in a take's own time -- `z` how many times
 * the canvas is magnified, `cx`,`cy` the view's centre in canvas pixels -- eased (exponential ease-out, easeOutExpo) between neighbours, `z` in
 * log space (so a push-in looks even). `canvas` is the take at its recorded size on its 16:9 canvas (assemble.js
 * canvasOf), the pointer already drawn into it: the camera crops the composite, so the pointer zooms with the interface.
 *
 * The zoom is capped at canvas.width / OUTPUT.width: past it the 4K recording has fewer than one recorded pixel per film
 * pixel and the picture softens.
 */

const { OUTPUT } = require('./frame');

const CAMERA = {
  /** Recorded pixels kept clear around a target. */
  margin: 160,
  /** Seconds the camera stays on a target after the pointer lands. */
  hold: 1.5,
  /** Seconds the camera rests on a target before gliding to a near next one. */
  settle: 0.6,
  /** Seconds the camera is settled before the pointer lands, so the viewer sees it arrive. */
  arrive: 0.3,
  /**
   * Seconds a glide from one target to the next takes, and a push-in from the whole screen, and an ease out. Slow enough to
   * read what the camera is moving over (bw-zdrm: the graph view's moves were "too fast"); the exponential ease puts most of
   * the travel in the first part of each, so a longer move is what keeps its start from jarring.
   */
  glide: 1.5,
  push: 1.8,
  out: 1.4,
  /** Targets this many seconds apart or more are far apart: ease out between them. */
  far: 4,
  /** A framing tighter than this is worth a crop; looser, the camera shows the whole screen. */
  minZoom: 1.15,
};

/**
 * The motion blur of a camera move (bw-dsgg), set here and nowhere else. A stretch where the camera moves is drawn
 * `samples` times per film frame, at instants spread over `shutter` of a frame centred on the frame's time (0.5 is a
 * 180 degree shutter, as mcut's), and the samples are averaged into the frame. A stretch where the camera rests is drawn
 * once, so the interface at rest is exactly as sharp as without the blur. The cost is `samples` times the zoompan's work
 * on a moving segment (docs/demos/explainer/README.md).
 */
const BLUR = { samples: 8, shutter: 0.5 };

/**
 * The shutter every camera move in the film is drawn through (bw-tfpx: the follow camera, the terminals' zoom-out, the
 * push-in and the cold open's pan), at `fps` film frames a second. A filter draws `samples` sub-frames per film frame at
 * `fps * samples`, places each at `at(frame, sub)` (an ffmpeg expression for its instant in seconds: `frame` the film
 * frame's number, `sub` a count of sub-frames), and appends `average`, which averages each film frame's sub-frames and
 * keeps one frame per film frame at `fps`.
 */
function shutter(fps, n = BLUR.samples) {
  return {
    samples: n,
    at: (frame, sub) => `(${frame}/${fps}+(mod(${sub},${n})/${n}-0.5)*${Math.round(BLUR.shutter * 1000) / 1000}/${fps})`,
    // The kept sub-frame ends its window: its time moves back so film frame k is at k / fps, not a frame late.
    average: `,tmix=frames=${n},select='eq(mod(n,${n}),${n - 1})',setpts='PTS-${Math.round(((n - 1) / (n * fps)) * 1000) / 1000}/TB',fps=${fps}`,
  };
}

/** The most the camera may zoom in a canvas: one recorded pixel per film pixel. */
const zoomCap = (canvas) => Math.max(1, canvas.width / OUTPUT.width);

/** The view's centre kept inside the canvas at zoom `z`. */
function keepInside(z, cx, cy, canvas) {
  const hw = canvas.width / z / 2;
  const hh = canvas.height / z / 2;
  return { z, cx: Math.max(hw, Math.min(canvas.width - hw, cx)), cy: Math.max(hh, Math.min(canvas.height - hh, cy)) };
}

const wholeScreen = (canvas) => ({ z: 1, cx: canvas.width / 2, cy: canvas.height / 2 });

/** The framing for a target `rect` (recording pixels, before the canvas's offsets). */
function framing(rect, canvas) {
  const m = CAMERA.margin;
  const raw = Math.min(canvas.width / (rect.width + 2 * m), canvas.height / (rect.height + 2 * m));
  const z = Math.min(zoomCap(canvas), raw);
  const cx = (canvas.left ?? 0) + rect.x + rect.width / 2;
  const cy = (canvas.top ?? 0) + rect.y + rect.height / 2;
  return z < CAMERA.minZoom ? wholeScreen(canvas) : keepInside(z, cx, cy, canvas);
}

/** The camera path over a take's pointer log. `clicks`: clicks.json's entries `{ t, rect }` in recording pixels, in time order. */
function followPath({ clicks, canvas }) {
  const kf = [{ t: 0, ...wholeScreen(canvas) }];
  const put = (t, s) => {
    const last = kf.at(-1);
    kf.push({ t: Math.max(last.t, t), z: s.z, cx: s.cx, cy: s.cy });
  };
  let prev = null;
  for (const c of clicks) {
    const goal = framing(c.rect, canvas);
    const arrive = c.t - CAMERA.arrive;
    if (prev && c.t - prev.t < CAMERA.far) {
      // Soon after the last one: stay in and glide.
      put(Math.max(prev.t + CAMERA.settle, arrive - CAMERA.glide), prev.state);
    } else {
      if (prev) {
        put(prev.t + CAMERA.hold, prev.state);
        put(prev.t + CAMERA.hold + CAMERA.out, wholeScreen(canvas));
      }
      put(arrive - CAMERA.push, wholeScreen(canvas));
    }
    put(arrive, goal);
    prev = { t: c.t, state: goal };
  }
  if (prev) {
    put(prev.t + CAMERA.hold, prev.state);
    put(prev.t + CAMERA.hold + CAMERA.out, wholeScreen(canvas));
  }
  return kf;
}

/**
 * The one ease every camera move uses (bw-qqtg): exponential ease-out, mcut's default zoom curve -- a fast departure and a
 * long settle into the end. `1 - 2^(-10u)` stops a hair short of 1 at u = 1 (by 2^-10), so it is rescaled to land exactly;
 * `EASE_SCALE` is that rescale, shared with the ffmpeg term so the two cannot drift.
 */
const EASE_SCALE = 1 / (1 - 2 ** -10);
const easeOutExpo = (x) => {
  const u = Math.max(0, Math.min(1, x));
  return (1 - 2 ** (-10 * u)) * EASE_SCALE;
};
const easeLinear = (x) => Math.max(0, Math.min(1, x));
/**
 * A move's ease, by the name its arriving keyframe carries (`ease`, bw-zdrm): `expo` is the default and the rule for any camera
 * move that is not meant to be linear; `linear` is for a pan that is explicitly meant to run at a steady pace.
 */
const EASES = { expo: easeOutExpo, linear: easeLinear };
const easeOf = (key = 'expo') => {
  const ease = EASES[key];
  if (!ease) throw new Error(`no camera ease "${key}"; the eases are ${Object.keys(EASES).join(', ')}`);
  return ease;
};

/** The camera's framing at time `t` of `path`. */
function stateAt(path, t) {
  if (t <= path[0].t) return { z: path[0].z, cx: path[0].cx, cy: path[0].cy };
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    if (t < b.t) {
      const k = easeOf(b.ease)((t - a.t) / (b.t - a.t));
      return { z: Math.exp(Math.log(a.z) + (Math.log(b.z) - Math.log(a.z)) * k), cx: a.cx + (b.cx - a.cx) * k, cy: a.cy + (b.cy - a.cy) * k };
    }
  }
  const last = path.at(-1);
  return { z: last.z, cx: last.cx, cy: last.cy };
}

/**
 * The stretch of `path` from `from` to `to` seconds, in a segment's own time (0 to `to - from`). It keeps the keyframes
 * either side of the stretch (so a move under way at its edge keeps its easing); those outside have times below 0 or past
 * its end.
 */
function slicePath(path, from, to) {
  const first = Math.max(0, path.findLastIndex((k) => k.t <= from));
  const after = path.findIndex((k) => k.t >= to);
  const last = after < 0 ? path.length - 1 : after;
  return path.slice(first, last + 1).map((k) => ({ ...k, t: k.t - from }));
}

const num = (v) => String(Math.round(v * 1000) / 1000);

/** One eased move as an ffmpeg expression term: 0 before `t0`, `d` after `t1`, `easeOutExpo` between (`linear`: steady); `now` is the expression for the time in seconds. */
function term(d, t0, t1, now, ease = 'expo') {
  easeOf(ease);
  const u = `clip((${now}-${num(t0)})/${num(t1 - t0)},0,1)`;
  return ease === 'linear' ? `(${num(d)})*${u}` : `(${num(d)})*(1-pow(2,-10*${u}))*${EASE_SCALE}`;
}

/** Whether the camera moves anywhere in `path` (its keyframes differ in framing between two times). */
function moves(path) {
  return path.some((k, i) => i > 0 && k.t > path[i - 1].t && ['z', 'cx', 'cy'].some((key) => Math.abs(k[key] - path[i - 1][key]) > 1e-9));
}

/**
 * The ffmpeg zoompan that plays `path` over `duration` seconds of the canvas-sized input, to the film's frame. Frames are
 * counted from the input's first, so the path's time 0 is the segment's first frame.
 */
function cameraFilter(path, { canvas, duration, size = OUTPUT, supersample = 1 }) {
  const { width: W, height: H } = size;
  // zoompan places its crop on whole input pixels, so a slow stretch of a move (the long settle of an ease-out) advances in
  // one-pixel steps that read as stutter: with `supersample` the input is enlarged first and the path's coordinates scale with it,
  // so each step is a fraction of a recorded pixel (bw-zdrm: the Mona Lisa's push-in was "not smooth").
  const k = supersample;
  const { fps } = OUTPUT;
  // A moving path is drawn BLUR.samples times per film frame (zoompan d=N, `on` the sub-frame), each at its own instant
  // within the shutter, then averaged down by tmix and one sub-frame in N kept; a held one is drawn once.
  const n = moves(path) ? BLUR.samples : 1;
  const sh = shutter(fps, n);
  const now = n > 1 ? sh.at('in', 'on') : `in/${fps}`;
  const sum = (key, f = (v) => v) => {
    const terms = [];
    for (let i = 1; i < path.length; i++) {
      const d = f(path[i][key]) - f(path[i - 1][key]);
      if (Math.abs(d) > 1e-9 && path[i].t > path[i - 1].t) terms.push(term(d, path[i - 1].t, path[i].t, now, path[i].ease));
    }
    return `${num(f(path[0][key]))}${terms.map((x) => `+${x}`).join('')}`;
  };
  const lz = sum('z', Math.log);
  const cx = sum('cx', (v) => v * k);
  const cy = sum('cy', (v) => v * k);
  const x = `max(0,min(iw-iw/zoom,(${cx})-iw/zoom/2))`;
  const y = `max(0,min(ih-ih/zoom,(${cy})-ih/zoom/2))`;
  const blur = n > 1 ? sh.average : '';
  const enlarge = k > 1 ? `scale=iw*${k}:ih*${k}:flags=bicubic,` : '';
  return `${enlarge}zoompan=z='exp(${lz})':x='${x}':y='${y}':d=${n}:s=${W}x${H}:fps=${fps * n}${blur},setsar=1`;
}

/** Whether gray `frame` is closer (mean absolute difference) to `expected` than to `other`. */
function closerTo(frame, expected, other) {
  const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
  return diff(frame, expected) < diff(frame, other);
}

module.exports = { CAMERA, BLUR, shutter,EASE_SCALE, EASES, easeOf, easeOutExpo, easeLinear, zoomCap, keepInside, framing, wholeScreen, followPath, stateAt, slicePath, cameraFilter, closerTo };
