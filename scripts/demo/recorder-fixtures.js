'use strict';
// Test fixtures for the recorder tests (bw-zssc): solid-colour PNG frames in a temp directory.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { tempWorkspace } = require('../temp-workspace.js');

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
/** A solid-colour 8-bit RGBA PNG. */
function solidPng(width, height, [r, g, b]) {
  const row = Buffer.alloc(width * 4 + 1);
  for (let x = 0; x < width; x++) { row[1 + x * 4] = r; row[2 + x * 4] = g; row[3 + x * 4] = b; row[4 + x * 4] = 255; }
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
/** A temp directory with `count` numbered solid-colour PNG frames (00000.png ...), each a different colour. */
function framesDir(prefix, count, width, height, digits = 5) {
  const dir = tempWorkspace(`bw-rec-${prefix}-`);
  for (let i = 0; i < count; i++) {
    fs.writeFileSync(path.join(dir, `${String(i).padStart(digits, '0')}.png`), solidPng(width, height, [(i * 40) % 256, (i * 90) % 256, 200]));
  }
  return dir;
}

module.exports = { solidPng, framesDir };
