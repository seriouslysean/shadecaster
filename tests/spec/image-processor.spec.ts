// Spec tests for src/lib/image-processor.ts. See docs/MATH-SPEC.md; Dn in a name is the deviation
// the test guards against.
import { expect, test } from '@playwright/test';
import { processImage } from '../../src/lib/image-processor';
import { NO_IMAGE, withCanvasPixels } from './support';

// Angular resolution 18 gives a 240 x 240 mask (getMaskResolution: max(18 * 12, 240)).
const SIZE = 240;
const CENTER = (SIZE - 1) / 2;
const WHITE: [number, number, number, number] = [255, 255, 255, 255];
const BLACK: [number, number, number, number] = [0, 0, 0, 255];
const CLEAR: [number, number, number, number] = [0, 0, 0, 0];
const GREEN: [number, number, number, number] = [0, 255, 0, 255];
const RED: [number, number, number, number] = [255, 0, 0, 255];
const BLUE: [number, number, number, number] = [0, 0, 255, 255];

const run = (pixel: (x: number, y: number) => [number, number, number, number], threshold = 128) =>
  withCanvasPixels(SIZE, pixel, () => processImage(NO_IMAGE, { angularResolution: 18, threshold }));

// Column whose sample angle (col + 0.5) * 2pi / columns is nearest the given angle.
const colAt = (angle: number): number => Math.round((angle * SIZE) / (2 * Math.PI) - 0.5);
// Row whose sample radius maxRadius * (rows - 1 - row) / (rows - 1) is nearest r.
const rowAt = (r: number): number => Math.round(SIZE - 1 - (r * (SIZE - 1)) / CENTER);

const dark = (mask: boolean[][]): number => mask.flat().filter(Boolean).length;

// A dark square well inside the left half, so every image below has dark and light content.
const inBlock = (x: number, y: number): boolean => x >= 30 && x < 50 && y >= 110 && y < 130;

test.describe('Polar sampling', () => {
  test('left half of the image maps to the 180-degree columns, right half to 0 degrees', () => {
    const mask = run((x) => (x < SIZE / 2 ? BLACK : WHITE));
    const row = rowAt(CENTER / 2);
    expect(mask.data[row]?.[colAt(Math.PI)]).toBe(true);
    expect(mask.data[row]?.[colAt(0)]).toBe(false);
    expect(mask.columns).toBe(SIZE);
    expect(mask.rows).toBe(SIZE);
  });

  test('pixel is dark when alpha >= 128 and luma < threshold', () => {
    // Left half: black at alpha 127 (transparent enough to read as light). Right: opaque black.
    const mask = run((x) => (x < SIZE / 2 ? [0, 0, 0, 127] : BLACK));
    const row = rowAt(CENTER / 2);
    expect(mask.data[row]?.[colAt(Math.PI)]).toBe(false);
    expect(mask.data[row]?.[colAt(0)]).toBe(true);
  });

  // Rounding must not put the luma under the threshold, in the weights or in the sums of the samples.
  for (const gray of [64, 128, 255]) {
    test(`a flat gray of ${gray} is light everywhere at threshold ${gray}`, () => {
      const mask = run((x) => (x < SIZE / 2 ? [gray, gray, gray, 255] : BLACK), gray);
      const insideTheGray = mask.data
        .slice(0, rowAt(10))
        .map((row) => row.filter((_cell, col) => Math.abs(col - colAt(Math.PI)) <= 30));
      expect(insideTheGray.flat()).not.toContain(true);
    });
  }
});

// Four pixels of gray 100. One row out, the samples already reach the white around them (about 122).
const speck = (x: number, y: number): [number, number, number, number] =>
  Math.hypot(x - CENTER, y - CENTER) < 1 ? [100, 100, 100, 255] : WHITE;

// The black corner is outside the disc: without it the image is refused before any blending.
const whiteBesideClear = (x: number, y: number): [number, number, number, number] => {
  if (x === 0 && y === 0) return BLACK;
  return x < SIZE / 2 ? WHITE : CLEAR;
};

// Black and white fill the other half, so that the picture passes the input checks at any threshold.
const isDarkAt = (threshold: number, color: [number, number, number, number]) => {
  const mask = run((x, y) => {
    if (x < SIZE / 2) return color;
    return y < SIZE / 2 ? BLACK : WHITE;
  }, threshold);
  return mask.data[rowAt(CENTER / 2)]?.[colAt(Math.PI)];
};

test.describe('Colour and alpha', () => {
  test('transparent edges do not add dark cells (interpolate premultiplied colour)', () => {
    const threshold = 200;
    const reference = run((x, y) => (inBlock(x, y) ? BLACK : WHITE), threshold);
    // Same picture, but the right half is fully transparent instead of white. Transparent and
    // white are both "not dark", so the mask must not change.
    const withClear = run(
      (x, y) => (inBlock(x, y) ? BLACK : x < SIZE / 2 ? WHITE : CLEAR),
      threshold
    );
    expect(dark(withClear.data)).toBe(dark(reference.data));
  });

  test('an image dark only at its very center is rejected, because that row is always solid', () => {
    expect(() => run(speck, 110)).toThrow('too small');
  });

  test('black under half opacity on white is rejected: no pixel is dark, though a blend can be', () => {
    expect(() =>
      run((x, y) => (x >= 180 && x < 210 && y >= 119 && y < 121 ? [0, 0, 0, 127] : WHITE))
    ).toThrow('No visible pixel is darker');
  });

  test('white next to transparency has nothing dark at threshold 255', () => {
    expect(() => run(whiteBesideClear, 255)).toThrow('outside the circle');
  });

  // Light at the whole number under its luma, dark at the next: no weight can be off by more than 1/255.
  for (const { name, color, luma } of [
    { name: 'green', color: GREEN, luma: 182.4 },
    { name: 'red', color: RED, luma: 54.2 },
    { name: 'blue', color: BLUE, luma: 18.4 },
  ]) {
    test(`D9: luma uses the BT.709 weights of sRGB: pure ${name} reads ${luma}`, () => {
      expect(isDarkAt(Math.floor(luma), color)).toBe(false);
      expect(isDarkAt(Math.ceil(luma), color)).toBe(true);
    });
  }
});

test.describe('Input checks', () => {
  for (const [name, value] of [['white', 255], ['gray equal to the threshold', 128]] as const) {
    test(`an image with nothing but ${name} is rejected: no pixel is darker than the threshold`, () => {
      expect(() => run((x, y) => (inBlock(x, y) ? [value, value, value, 255] : WHITE))).toThrow(
        /No visible pixel is darker than the threshold.*raising/
      );
    });
  }

  test('dark content outside the sampled disc counts as no dark content', () => {
    // A dark 10 x 10 corner sits about 162 px from the centre, outside the 119.5 px disc.
    expect(() => run((x, y) => (x < 10 && y < 10 ? BLACK : WHITE))).toThrow('outside the circle');
  });

  test('all-black image is rejected', () => {
    expect(() => run(() => BLACK)).toThrow(/Every pixel is darker than the threshold.*lowering/);
  });

  test('a black disc that fills the sampled disc still makes a lamp: the pillars hold it', () => {
    const mask = run((x, y) => (Math.hypot(x - CENTER, y - CENTER) <= SIZE / 2 ? BLACK : WHITE));
    expect(dark(mask.data)).toBe(SIZE * SIZE);
  });
});
