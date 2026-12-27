import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SIZE = 512;
const SAMPLES = 4;

const DISC = { cx: SIZE / 2, cy: SIZE / 2, r: 240, color: [201, 149, 27] };
const BAR_COLOR = [90, 66, 10];
const BAR_RADIUS = 14;
const BARS = [
  { x: 144, y: 260, w: 56, h: 104 },
  { x: 228, y: 204, w: 56, h: 160 },
  { x: 312, y: 148, w: 56, h: 216 },
];

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crcInput = Buffer.concat([head.subarray(4), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([head, data, tail]);
}

function insideDisc(px, py) {
  const dx = px - DISC.cx;
  const dy = py - DISC.cy;
  return dx * dx + dy * dy <= DISC.r * DISC.r;
}

function insideBar(px, py, bar) {
  const cx = bar.x + bar.w / 2;
  const cy = bar.y + bar.h / 2;
  const qx = Math.abs(px - cx) - (bar.w / 2 - BAR_RADIUS);
  const qy = Math.abs(py - cy) - (bar.h / 2 - BAR_RADIUS);
  const outside =
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0);
  return outside <= 0;
}

function renderPixels() {
  const pixels = Buffer.alloc(SIZE * SIZE * 4);
  const step = 1 / SAMPLES;
  const total = SAMPLES * SAMPLES;
  const [r0, g0, b0] = DISC.color;
  const [r1, g1, b1] = BAR_COLOR;

  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      let discHits = 0;
      let barHits = 0;
      for (let sy = 0; sy < SAMPLES; sy += 1) {
        for (let sx = 0; sx < SAMPLES; sx += 1) {
          const px = x + (sx + 0.5) * step;
          const py = y + (sy + 0.5) * step;
          if (!insideDisc(px, py)) continue;
          discHits += 1;
          for (const bar of BARS) {
            if (insideBar(px, py, bar)) {
              barHits += 1;
              break;
            }
          }
        }
      }
      const discCoverage = discHits / total;
      const barCoverage = discHits === 0 ? 0 : barHits / discHits;
      const offset = (y * SIZE + x) * 4;
      if (discCoverage === 0) {
        pixels[offset] = 0;
        pixels[offset + 1] = 0;
        pixels[offset + 2] = 0;
        pixels[offset + 3] = 0;
        continue;
      }
      pixels[offset] = Math.round(r0 + (r1 - r0) * barCoverage);
      pixels[offset + 1] = Math.round(g0 + (g1 - g0) * barCoverage);
      pixels[offset + 2] = Math.round(b0 + (b1 - b0) * barCoverage);
      pixels[offset + 3] = Math.round(discCoverage * 255);
    }
  }
  return pixels;
}

function encodePng(pixels) {
  const signature = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = SIZE * 4;
  const raw = Buffer.alloc((stride + 1) * SIZE);
  for (let y = 0; y < SIZE; y += 1) {
    raw[y * (stride + 1)] = 0;
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const target = fileURLToPath(
  new URL('../src/assets/icons/brand/icon.png', import.meta.url),
);
mkdirSync(dirname(target), { recursive: true });
const png = encodePng(renderPixels());
writeFileSync(target, png);
console.log(`icon.png ${SIZE}x${SIZE} RGBA ${png.length} bytes`);
