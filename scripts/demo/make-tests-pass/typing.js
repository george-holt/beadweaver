'use strict';

/*
 * How the human in the "make the tests pass" film types (bw-vqgf): when each key of a line lands, in seconds from
 * the first. Intervals are log-normal around a very fast ~200 wpm (the human's call: it keeps the film short),
 * a little longer at word and sentence boundaries, with a beat before Enter. A shouted line (mostly capitals) is
 * typed faster still and every capital is struck hard (`loud`), which keyboard.js voices louder.
 */

/** mulberry32, as keyboard.js. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A standard normal draw (Box-Muller). */
const normal = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

const isShouted = (text) => {
  const letters = text.replace(/[^A-Za-z]/g, '');
  return letters.length > 0 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.6;
};

/** [{ t, key, loud }] for typing `text` and pressing Enter; the first key is at t = 0. */
function typeSchedule(text, { seed = 1 } = {}) {
  const r = rng(seed);
  const shout = isShouted(text);
  const base = shout ? 0.042 : 0.05;
  const out = [];
  let t = 0;
  [...text].forEach((ch, i) => {
    if (i > 0) {
      const prev = text[i - 1];
      let gap = base * Math.exp(0.3 * normal(r));
      if (prev === ' ') gap += 0.005 + r() * 0.012; // finding the next word
      if (/[.,?!]/.test(prev)) gap += 0.03 + r() * 0.04; // end of a thought
      t += Math.max(0.028, gap);
    }
    out.push({ t: +t.toFixed(4), key: ch, loud: /[A-Z]/.test(ch) && shout });
  });
  t += (shout ? 0.18 : 0.25) + r() * 0.15;
  out.push({ t: +t.toFixed(4), key: 'Enter', loud: shout });
  return out;
}

module.exports = { typeSchedule, isShouted };
