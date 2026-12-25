// @ts-check
/**
 * Draws the extension icon: a "±" on a dark rounded square.
 *
 * Writes icons/icon.svg plus 16, 32, 48 and 128 px PNGs using only Node
 * built-ins, so the project needs no image tools. Run: npm run icons
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OUT_DIR = path.join(__dirname, '..', 'icons');
const SIZES = [16, 32, 48, 128];
const BACKGROUND = [0x1b, 0x1d, 0x22];
const GLYPH = [0xf2, 0xf3, 0xf5];
const CORNER_RADIUS = 0.22; // as a share of the icon size
/** The Chrome Web Store wants its 128 px icon as 96 px of artwork with a clear edge around it. */
const PADDING = { 128: 16 };

/** @typedef {{ x: number, y: number, width: number, height: number }} Rect */

/**
 * Rounds to the nearest even number. With even sizes and even bar widths the
 * glyph centres on whole pixels, which keeps the 16 px icon sharp.
 * @param {number} x
 */
function evenRound(x) {
  return Math.round(x / 2) * 2;
}

/**
 * The three bars of the "±", snapped to whole pixels for this icon size.
 * @param {number} size
 * @returns {Rect[]}
 */
function glyphBars(size) {
  const thickness = evenRound(0.11 * size);
  const armLength = evenRound(0.46 * size);
  const gap = Math.max(2, evenRound(0.1 * size));
  const glyphHeight = armLength + gap + thickness;
  const top = (size - glyphHeight) / 2;
  const left = (size - armLength) / 2;

  return [
    { x: (size - thickness) / 2, y: top, width: thickness, height: armLength }, // plus, vertical
    { x: left, y: top + (armLength - thickness) / 2, width: armLength, height: thickness }, // plus, horizontal
    { x: left, y: top + armLength + gap, width: armLength, height: thickness }, // minus
  ];
}

/**
 * @param {number} px
 * @param {number} py
 * @param {number} size
 */
function insideRoundedSquare(px, py, size) {
  const r = CORNER_RADIUS * size;
  const cx = Math.min(Math.max(px, r), size - r);
  const cy = Math.min(Math.max(py, r), size - r);
  return (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
}

/**
 * @param {number} px
 * @param {number} py
 * @param {Rect[]} rects
 */
function insideAny(px, py, rects) {
  return rects.some((r) => px >= r.x && px < r.x + r.width && py >= r.y && py < r.y + r.height);
}

/**
 * Renders RGBA pixels with 8×8 supersampling for smooth corners.
 * @param {number} size
 * @returns {Buffer}
 */
function renderPixels(size) {
  const samples = 8;
  const bars = glyphBars(size);
  const pixels = Buffer.alloc(size * size * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let squareHits = 0;
      let glyphHits = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const px = x + (sx + 0.5) / samples;
          const py = y + (sy + 0.5) / samples;
          if (!insideRoundedSquare(px, py, size)) continue;
          squareHits++;
          if (insideAny(px, py, bars)) glyphHits++;
        }
      }
      const total = samples * samples;
      const glyphShare = squareHits ? glyphHits / squareHits : 0;
      const offset = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) {
        pixels[offset + c] = Math.round(BACKGROUND[c] + (GLYPH[c] - BACKGROUND[c]) * glyphShare);
      }
      pixels[offset + 3] = Math.round((255 * squareHits) / total);
    }
  }
  return pixels;
}

/**
 * Puts a square drawing in the middle of a larger, transparent one.
 * @param {Buffer} pixels
 * @param {number} size
 * @param {number} padding
 * @returns {Buffer}
 */
function addPadding(pixels, size, padding) {
  const outer = size + 2 * padding;
  const result = Buffer.alloc(outer * outer * 4);
  for (let y = 0; y < size; y++) {
    pixels.copy(result, ((y + padding) * outer + padding) * 4, y * size * 4, (y + 1) * size * 4);
  }
  return result;
}

/**
 * @param {string} type
 * @param {Buffer} data
 */
function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(typeAndData));
  return Buffer.concat([length, typeAndData, crc]);
}

/**
 * Encodes RGBA pixels as a PNG file.
 * @param {number} size
 * @param {Buffer} pixels
 * @returns {Buffer}
 */
function encodePng(size, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bits per channel
  header[9] = 6; // RGBA
  // Bytes 10–12 stay 0: deflate compression, adaptive filtering, no interlace.

  // Every scanline starts with a filter byte; 0 means "none".
  const rows = [];
  for (let y = 0; y < size; y++) {
    rows.push(Buffer.from([0]), pixels.subarray(y * size * 4, (y + 1) * size * 4));
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(Buffer.concat(rows), { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * @param {number[]} rgb
 */
function hex(rgb) {
  return '#' + rgb.map((c) => c.toString(16).padStart(2, '0')).join('');
}

/**
 * The same drawing as an SVG, without padding.
 * @returns {string}
 */
function buildSvg() {
  const size = 128;
  const bars = glyphBars(size)
    .map((r) => `  <rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" fill="${hex(GLYPH)}"/>`)
    .join('\n');
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    `  <rect width="${size}" height="${size}" rx="${CORNER_RADIUS * size}" fill="${hex(BACKGROUND)}"/>`,
    bars,
    '</svg>',
    '',
  ].join('\n');
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'icon.svg'), buildSvg());
  for (const size of SIZES) {
    const padding = PADDING[/** @type {128} */ (size)] ?? 0;
    const pixels = addPadding(renderPixels(size - 2 * padding), size - 2 * padding, padding);
    fs.writeFileSync(path.join(OUT_DIR, `icon-${size}.png`), encodePng(size, pixels));
  }
  console.log(`Wrote icons/icon.svg and ${SIZES.map((s) => `icon-${s}.png`).join(', ')}`);
}

main();
