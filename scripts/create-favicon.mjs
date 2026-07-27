import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const size = 64;
const scale = 4;
const renderSize = size * scale;
const samplesPerPixel = scale * scale;
const transparent = [0, 0, 0, 0];
const surface = [26, 30, 39, 255];
const accent = [147, 137, 255, 255];
const renderPixels = new Uint8Array(renderSize * renderSize * 4);

function roundedRectangleDistance(x, y, centerX, centerY, halfWidth, halfHeight, radius) {
  const deltaX = Math.abs(x - centerX) - halfWidth + radius;
  const deltaY = Math.abs(y - centerY) - halfHeight + radius;
  return (
    Math.hypot(Math.max(deltaX, 0), Math.max(deltaY, 0)) +
    Math.min(Math.max(deltaX, deltaY), 0) -
    radius
  );
}

function segmentDistance(x, y, startX, startY, endX, endY) {
  const segmentX = endX - startX;
  const segmentY = endY - startY;
  const lengthSquared = segmentX * segmentX + segmentY * segmentY;
  const projection = Math.min(
    1,
    Math.max(
      0,
      ((x - startX) * segmentX + (y - startY) * segmentY) /
        lengthSquared,
    ),
  );
  return Math.hypot(
    x - (startX + projection * segmentX),
    y - (startY + projection * segmentY),
  );
}

function colorAt(x, y) {
  const outerDistance = roundedRectangleDistance(x, y, 31, 31, 23, 23, 13);
  let color =
    outerDistance <= 0
      ? outerDistance >= -3
        ? accent
        : surface
      : transparent;

  const lensDistance = Math.hypot(x - 29, y - 29);
  if (Math.abs(lensDistance - 8) <= 2.2) color = accent;
  if (segmentDistance(x, y, 45, 46, 56, 35) <= 2.2) color = accent;

  return color;
}

for (let y = 0; y < renderSize; y += 1) {
  for (let x = 0; x < renderSize; x += 1) {
    const color = colorAt((x + 0.5) / scale, (y + 0.5) / scale);
    const offset = (y * renderSize + x) * 4;
    renderPixels.set(color, offset);
  }
}

const pixels = Buffer.alloc(size * size * 4);
for (let y = 0; y < size; y += 1) {
  for (let x = 0; x < size; x += 1) {
    let alpha = 0;
    let red = 0;
    let green = 0;
    let blue = 0;

    for (let sampleY = 0; sampleY < scale; sampleY += 1) {
      for (let sampleX = 0; sampleX < scale; sampleX += 1) {
        const sourceOffset =
          ((y * scale + sampleY) * renderSize + x * scale + sampleX) * 4;
        const sampleAlpha = renderPixels[sourceOffset + 3];
        alpha += sampleAlpha;
        red += renderPixels[sourceOffset] * sampleAlpha;
        green += renderPixels[sourceOffset + 1] * sampleAlpha;
        blue += renderPixels[sourceOffset + 2] * sampleAlpha;
      }
    }

    const targetOffset = (y * size + x) * 4;
    if (alpha > 0) {
      pixels[targetOffset] = Math.round(red / alpha);
      pixels[targetOffset + 1] = Math.round(green / alpha);
      pixels[targetOffset + 2] = Math.round(blue / alpha);
    }
    pixels[targetOffset + 3] = Math.round(alpha / samplesPerPixel);
  }
}

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

function crc32(data) {
  let checksum = 0xffffffff;
  for (const byte of data) {
    checksum = crcTable[(checksum ^ byte) & 0xff] ^ (checksum >>> 8);
  }
  return (checksum ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length, 0);
  typeBytes.copy(chunk, 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), data.length + 8);
  return chunk;
}

const header = Buffer.alloc(13);
header.writeUInt32BE(size, 0);
header.writeUInt32BE(size, 4);
header[8] = 8;
header[9] = 6;

const scanlines = Buffer.alloc(size * (size * 4 + 1));
for (let y = 0; y < size; y += 1) {
  const rowOffset = y * (size * 4 + 1);
  scanlines[rowOffset] = 0;
  pixels.copy(scanlines, rowOffset + 1, y * size * 4, (y + 1) * size * 4);
}

const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  pngChunk('IHDR', header),
  pngChunk('IDAT', deflateSync(scanlines, { level: 9 })),
  pngChunk('IEND', Buffer.alloc(0)),
]);

const outputPath = resolve(import.meta.dirname, '..', 'public', 'favicon.png');
await writeFile(outputPath, png);
console.log(`Generated ${outputPath} (${png.length} bytes).`);
