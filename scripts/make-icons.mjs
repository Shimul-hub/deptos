// Draws the app icons (a white graduation cap on the department blue) as PNG
// files for the installable app, with nothing but Node itself:
//
//   node scripts/make-icons.mjs
//
// Writes apps/web/public/icons/: icon-192.png, icon-512.png (rounded),
// maskable-512.png (full square, cap inside the safe zone) and
// apple-touch-icon.png (180).
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'apps/web/public/icons');
mkdirSync(out, { recursive: true });

const BLUE = [0x1d, 0x4e, 0xd8];
const WHITE = [0xff, 0xff, 0xff];

// ── PNG writing ──────────────────────────────────────────────────────────
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}
function png(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    rows[y * (size * 4 + 1)] = 0; // no filter
    rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ── Drawing ──────────────────────────────────────────────────────────────
/** Is the point (0..1 square) inside the cap, drawn at `scale` around the centre? */
function inCap(x, y, scale) {
  const u = 0.5 + (x - 0.5) / scale;
  const v = 0.5 + (y - 0.5) / scale;
  // The board: a flat diamond.
  const board = Math.abs(u - 0.5) / 0.36 + Math.abs(v - 0.4) / 0.16 <= 1;
  // The crown under it, with a rounded bottom.
  const crown =
    (u >= 0.31 && u <= 0.69 && v >= 0.44 && v <= 0.63) ||
    ((u - 0.5) / 0.19) ** 2 + ((v - 0.63) / 0.07) ** 2 <= 1;
  // The tassel: a cord from the board's edge and a knot.
  const cord = Math.abs(u - 0.8) <= 0.018 && v >= 0.43 && v <= 0.64;
  const knot = (u - 0.8) ** 2 + (v - 0.66) ** 2 <= 0.035 ** 2;
  return board || crown || cord || knot;
}

function inRounded(x, y, radius) {
  const cx = Math.min(Math.max(x, radius), 1 - radius);
  const cy = Math.min(Math.max(y, radius), 1 - radius);
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
}

function draw(size, { rounded, scale }) {
  const pixels = Buffer.alloc(size * size * 4);
  const samples = 4; // 4×4 supersampling for smooth edges
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let background = 0;
      let cap = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const x = (px + (sx + 0.5) / samples) / size;
          const y = (py + (sy + 0.5) / samples) / size;
          if (!rounded || inRounded(x, y, 0.22)) {
            background++;
            if (inCap(x, y, scale)) cap++;
          }
        }
      }
      const total = samples * samples;
      const alpha = background / total;
      const white = background ? cap / background : 0;
      const i = (py * size + px) * 4;
      for (let c = 0; c < 3; c++) {
        pixels[i + c] = Math.round(BLUE[c] * (1 - white) + WHITE[c] * white);
      }
      pixels[i + 3] = Math.round(alpha * 255);
    }
  }
  return png(size, pixels);
}

const files = {
  'icon-192.png': draw(192, { rounded: true, scale: 1 }),
  'icon-512.png': draw(512, { rounded: true, scale: 1 }),
  // Phones cut maskable icons to their own shape: keep the cap in the middle 80%.
  'maskable-512.png': draw(512, { rounded: false, scale: 0.75 }),
  'apple-touch-icon.png': draw(180, { rounded: false, scale: 0.85 }),
};
for (const [name, data] of Object.entries(files)) {
  writeFileSync(path.join(out, name), data);
  console.log(`wrote apps/web/public/icons/${name} (${data.length} bytes)`);
}
