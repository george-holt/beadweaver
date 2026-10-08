'use strict';

/*
 * Just enough PNG decoding and GIF encoding to turn a sequence of DevTools screenshots into an animated GIF with no
 * dependency (ffmpeg is not installed, and the demo must run unattended). decodePng reads 8-bit RGB/RGBA,
 * non-interlaced PNGs, which is what Page.captureScreenshot returns. encodeGif quantises every frame to one fixed
 * 252-colour palette (6 x 7 x 6), without dithering, optionally shrunk by whole-pixel skipping.
 */

const zlib = require('node:zlib');

function decodePng(buf) {
  let p = 8;
  let ihdr = null;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') ihdr = data;
    else if (type === 'IDAT') idat.push(data);
    p += 12 + len;
  }
  if (!ihdr) throw new Error('PNG has no IHDR');
  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  const channels = { 2: 3, 6: 4 }[ihdr[9]];
  if (ihdr[8] !== 8 || !channels || ihdr[12] !== 0) throw new Error('only 8-bit RGB/RGBA non-interlaced PNGs are supported');
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const x = raw[y * (stride + 1) + 1 + i];
      const a = i >= channels ? px[y * stride + i - channels] : 0;
      const b = y > 0 ? px[(y - 1) * stride + i] : 0;
      const c = y > 0 && i >= channels ? px[(y - 1) * stride + i - channels] : 0;
      let v;
      if (f === 0) v = x;
      else if (f === 1) v = x + a;
      else if (f === 2) v = x + b;
      else if (f === 3) v = x + ((a + b) >> 1);
      else {
        const pp = a + b - c;
        const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      px[y * stride + i] = v & 0xff;
    }
  }
  if (channels === 4) return { width, height, rgba: px };
  const rgba = Buffer.alloc(width * height * 4, 255);
  for (let i = 0; i < width * height; i++) px.copy(rgba, i * 4, i * 3, i * 3 + 3);
  return { width, height, rgba };
}

const PALETTE_SIZE = 252;
const paletteBytes = () => {
  const out = Buffer.alloc(256 * 3);
  for (let r = 0; r < 6; r++) for (let g = 0; g < 7; g++) for (let b = 0; b < 6; b++) {
    const i = (r * 7 + g) * 6 + b;
    out[i * 3] = Math.round((r * 255) / 5);
    out[i * 3 + 1] = Math.round((g * 255) / 6);
    out[i * 3 + 2] = Math.round((b * 255) / 5);
  }
  return out;
};

function indexFrame({ width, height, rgba }, step) {
  const w = Math.floor(width / step), h = Math.floor(height / step);
  const idx = Buffer.alloc(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * step * width + x * step) * 4;
    idx[y * w + x] = (Math.round((rgba[o] * 5) / 255) * 7 + Math.round((rgba[o + 1] * 6) / 255)) * 6 + Math.round((rgba[o + 2] * 5) / 255);
  }
  return { w, h, idx };
}

function lzw(indices) {
  const out = [];
  let cur = 0, bits = 0;
  const emit = (code, size) => {
    cur |= code << bits;
    bits += size;
    while (bits >= 8) { out.push(cur & 0xff); cur >>>= 8; bits -= 8; }
  };
  const CLEAR = 256, EOI = 257;
  let table = new Map();
  let next = 258, size = 9;
  emit(CLEAR, size);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const key = prefix * 256 + indices[i];
    const hit = table.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix, size);
    if (next < 4096) {
      table.set(key, next++);
      if (next > (1 << size) && size < 12) size++;
    } else {
      emit(CLEAR, size);
      table = new Map(); next = 258; size = 9;
    }
    prefix = indices[i];
  }
  emit(prefix, size);
  emit(EOI, size);
  if (bits > 0) out.push(cur & 0xff);
  return Buffer.from(out);
}

const subBlocks = (data) => {
  const parts = [];
  for (let i = 0; i < data.length; i += 255) {
    const n = Math.min(255, data.length - i);
    parts.push(Buffer.from([n]), data.subarray(i, i + n));
  }
  parts.push(Buffer.from([0]));
  return Buffer.concat(parts);
};

/** frames: [{width, height, rgba}] (or functions returning one) of equal size; delayCs: centiseconds each frame is shown; maxWidth: shrink by whole-pixel skipping to at most this wide. */
function encodeGif(frames, delayCs, maxWidth = 1000) {
  if (frames.length === 0) throw new Error('no frames');
  // a frame may be a function returning it, so a long recording is decoded one frame at a time and only its indices kept
  const first = typeof frames[0] === 'function' ? frames[0]() : frames[0];
  const step = Math.max(1, Math.ceil(first.width / maxWidth));
  const indexed = frames.map((f) => indexFrame(typeof f === 'function' ? f() : f, step));
  const { w, h } = indexed[0];
  const head = Buffer.alloc(13);
  head.write('GIF89a', 0, 'latin1');
  head.writeUInt16LE(w, 6);
  head.writeUInt16LE(h, 8);
  head[10] = 0xf7; // global colour table, 256 entries
  const parts = [head, paletteBytes(), Buffer.from([0x21, 0xff, 0x0b]), Buffer.from('NETSCAPE2.0', 'latin1'), Buffer.from([3, 1, 0, 0, 0])];
  for (const f of indexed) {
    const gce = Buffer.from([0x21, 0xf9, 4, 0, 0, 0, 0, 0]);
    gce.writeUInt16LE(delayCs, 4);
    const desc = Buffer.alloc(10);
    desc[0] = 0x2c;
    desc.writeUInt16LE(w, 5);
    desc.writeUInt16LE(h, 7);
    parts.push(gce, desc, Buffer.from([8]), subBlocks(lzw(f.idx)));
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

module.exports = { decodePng, encodeGif, PALETTE_SIZE };
