import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyWhiteboardFilterToPixels,
  normalizedBoxToPixels,
  pixelsToNormalizedBox,
} from './whiteboardFilter.ts';

test('normalizedBoxToPixels and pixelsToNormalizedBox round-trip cleanly', () => {
  const box: [number, number, number, number] = [150, 200, 450, 800];
  const rect = normalizedBoxToPixels(box, 1000, 2000);
  assert.deepEqual(rect, { x: 200, y: 300, w: 600, h: 600 });

  const back = pixelsToNormalizedBox(rect, 1000, 2000);
  assert.deepEqual(back, box);
});

test('applyWhiteboardFilterToPixels whitens warm paper background while preserving dark ink', () => {
  // 10 pixels: 8 warm paper pixels (#EAE6DC = 234,230,220) + 2 dark ink pixels (#181818 = 24,24,24)
  const pixels = new Uint8ClampedArray(10 * 4);
  for (let i = 0; i < 8; i += 1) {
    pixels[i * 4] = 234;
    pixels[i * 4 + 1] = 230;
    pixels[i * 4 + 2] = 220;
    pixels[i * 4 + 3] = 255;
  }
  for (let i = 8; i < 10; i += 1) {
    pixels[i * 4] = 24;
    pixels[i * 4 + 1] = 24;
    pixels[i * 4 + 2] = 24;
    pixels[i * 4 + 3] = 255;
  }

  const cleaned = applyWhiteboardFilterToPixels(pixels);
  // Warm paper pixels become pure white
  assert.equal(cleaned[0], 255);
  assert.equal(cleaned[1], 255);
  assert.equal(cleaned[2], 255);
  // Dark ink stays crisp black
  assert.equal(cleaned[8 * 4], 0);
  assert.equal(cleaned[8 * 4 + 1], 0);
  assert.equal(cleaned[8 * 4 + 2], 0);
});
