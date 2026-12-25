import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanSignaturePixels,
  findOpaqueBounds,
  isValidSignatureDataUrl,
  MAX_SIGNATURE_DATA_URL_LENGTH,
} from '../lib/signature.ts';

test('isValidSignatureDataUrl accepts bounded PNG data URLs and rejects invalid inputs', () => {
  const valid = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  assert.equal(isValidSignatureDataUrl(valid), true);
  assert.equal(isValidSignatureDataUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg=='), false);
  assert.equal(isValidSignatureDataUrl('https://example.com/sig.png'), false);
  assert.equal(isValidSignatureDataUrl('data:image/png;base64,abc'), false);
  assert.equal(
    isValidSignatureDataUrl('data:image/png;base64,' + 'A'.repeat(MAX_SIGNATURE_DATA_URL_LENGTH)),
    false,
  );
  assert.equal(isValidSignatureDataUrl(null), false);
});

test('cleanSignaturePixels strips uneven shadowed paper background while preserving dark ink strokes', () => {
  const width = 40;
  const height = 20;
  const data = new Uint8ClampedArray(width * height * 4);

  // Paint an uneven paper gradient (bright white on left: 245, shadowed gray on right: 145)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const paper = Math.round(245 - (x / (width - 1)) * 100);
      data[idx] = paper;
      data[idx + 1] = paper;
      data[idx + 2] = paper;
      data[idx + 3] = 255;
    }
  }

  // Paint a dark signature stroke across the middle (x = 8..32, y = 9..10)
  for (let y = 9; y <= 10; y++) {
    for (let x = 8; x <= 32; x++) {
      const idx = (y * width + x) * 4;
      data[idx] = 35;
      data[idx + 1] = 40;
      data[idx + 2] = 55;
      data[idx + 3] = 255;
    }
  }

  const bounds = cleanSignaturePixels(data, width, height, { strength: 55, darkenInk: true });
  assert.ok(bounds, 'Expected signature stroke bounds');
  assert.equal(bounds.minX, 8);
  assert.equal(bounds.maxX, 32);
  assert.equal(bounds.minY, 9);
  assert.equal(bounds.maxY, 10);

  // Both bright paper (left corner) and shadowed paper (right corner) become transparent.
  assert.equal(data[(0 * width + 0) * 4 + 3], 0);
  assert.equal(data[(0 * width + (width - 1)) * 4 + 3], 0);
  assert.equal(data[((height - 1) * width + (width - 1)) * 4 + 3], 0);

  // Ink pixels stay opaque and darkened to crisp dark ink.
  const inkOffset = (9 * width + 20) * 4;
  assert.equal(data[inkOffset + 3], 255);
  assert.equal(data[inkOffset], 17);
  assert.equal(data[inkOffset + 1], 24);
  assert.equal(data[inkOffset + 2], 39);
});

test('findOpaqueBounds returns tight bounding box or null for empty canvas', () => {
  const empty = new Uint8ClampedArray(10 * 10 * 4);
  assert.equal(findOpaqueBounds(empty, 10, 10), null);

  empty[(3 * 10 + 4) * 4 + 3] = 200;
  empty[(7 * 10 + 8) * 4 + 3] = 255;
  assert.deepEqual(findOpaqueBounds(empty, 10, 10), { minX: 4, minY: 3, maxX: 8, maxY: 7 });
});
