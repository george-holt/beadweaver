'use strict';
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('node:zlib');
const { decodePng, encodeGif } = require('./gif');

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
/** An 8-bit RGBA PNG; `filter` is applied to every row (0 none, 1 sub, 2 up). */
function png(width, height, rgba, filter = 0) {
  const stride = width * 4;
  const rows = [];
  for (let y = 0; y < height; y++) {
    const raw = rgba.subarray(y * stride, (y + 1) * stride);
    const out = Buffer.alloc(stride + 1); out[0] = filter;
    for (let i = 0; i < stride; i++) {
      const left = i >= 4 ? raw[i - 4] : 0;
      const up = y > 0 ? rgba[(y - 1) * stride + i] : 0;
      out[i + 1] = (raw[i] - (filter === 1 ? left : filter === 2 ? up : 0)) & 0xff;
    }
    rows.push(out);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

/** Walks the blocks after the global colour table and counts image descriptors (so a stray 0x2c byte in pixel data is not counted). */
function countImages(gif) {
  let p = 13 + 256 * 3, n = 0;
  while (gif[p] !== 0x3b) {
    if (gif[p] === 0x21) { p += 2; while (gif[p] !== 0) p += gif[p] + 1; p++; }
    else if (gif[p] === 0x2c) { n++; p += 10 + 1; while (gif[p] !== 0) p += gif[p] + 1; p++; }
    else throw new Error('bad block 0x' + gif[p].toString(16) + ' at ' + p);
  }
  return n;
}

test('decodePng reads unfiltered, sub- and up-filtered 8-bit RGBA rows', () => {
  const rgba = Buffer.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 9, 8, 7, 255]);
  for (const f of [0, 1, 2]) {
    const d = decodePng(png(2, 2, rgba, f));
    assert.deepStrictEqual([d.width, d.height], [2, 2]);
    assert.deepStrictEqual([...d.rgba], [...rgba]);
  }
});

test('encodeGif writes a GIF89a with one image per frame, looping, and a trailer', () => {
  const red = { width: 3, height: 2, rgba: Buffer.alloc(24).map((_, i) => (i % 4 === 0 || i % 4 === 3 ? 255 : 0)) };
  const blue = { width: 3, height: 2, rgba: Buffer.alloc(24).map((_, i) => (i % 4 === 2 || i % 4 === 3 ? 255 : 0)) };
  const gif = encodeGif([red, blue], 100);
  assert.strictEqual(gif.subarray(0, 6).toString('latin1'), 'GIF89a');
  assert.deepStrictEqual([gif.readUInt16LE(6), gif.readUInt16LE(8)], [3, 2]);
  assert.strictEqual(gif[gif.length - 1], 0x3b);
  assert.ok(gif.includes(Buffer.from('NETSCAPE2.0')));
  assert.strictEqual(countImages(gif), 2);
});

/** Reference LZW decoder for the first image of a gif produced by encodeGif. */
function decodeFirstImage(gif) {
  let p = 13 + 256 * 3;
  while (gif[p] !== 0x2c) { if (gif[p] === 0x21) { p += 2; while (gif[p] !== 0) p += gif[p] + 1; p++; } else throw new Error('bad block'); }
  const w = gif.readUInt16LE(p + 5), h = gif.readUInt16LE(p + 7);
  p += 11;
  const bytes = [];
  while (gif[p] !== 0) { bytes.push(...gif.subarray(p + 1, p + 1 + gif[p])); p += gif[p] + 1; }
  let bitPos = 0, size = 9, table = [], prev = null;
  const out = [];
  const reset = () => { table = Array.from({ length: 258 }, (_, i) => [i]); size = 9; prev = null; };
  reset();
  for (;;) {
    let code = 0;
    for (let i = 0; i < size; i++, bitPos++) code |= ((bytes[bitPos >> 3] >> (bitPos & 7)) & 1) << i;
    if (code === 256) { reset(); continue; }
    if (code === 257) break;
    const entry = code < table.length ? table[code] : [...prev, prev[0]];
    out.push(...entry);
    if (prev) table.push([...prev, entry[0]]);
    prev = entry;
    if (table.length >= (1 << size) && size < 12) size++;
  }
  return { w, h, out };
}

test('encodeGif LZW data decodes back to the frame\'s palette indices, past a table reset', () => {
  const width = 90, height = 90;
  const rgba = Buffer.alloc(width * height * 4, 255);
  let seed = 7;
  for (let i = 0; i < width * height; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; rgba[i * 4] = seed & 255; rgba[i * 4 + 1] = (seed >> 8) & 255; rgba[i * 4 + 2] = (seed >> 16) & 255; }
  const { w, h, out } = decodeFirstImage(encodeGif([{ width, height, rgba }], 10));
  assert.deepStrictEqual([w, h, out.length], [90, 90, 8100]);
  const want = (i) => (Math.round((rgba[i * 4] * 5) / 255) * 7 + Math.round((rgba[i * 4 + 1] * 6) / 255)) * 6 + Math.round((rgba[i * 4 + 2] * 5) / 255);
  assert.deepStrictEqual(out, Array.from({ length: 8100 }, (_, i) => want(i)));
});

test('encodeGif takes frames as functions too', () => {
  const f = { width: 2, height: 2, rgba: Buffer.alloc(16, 255) };
  assert.deepStrictEqual(encodeGif([() => f, () => f], 10), encodeGif([f, f], 10));
});
