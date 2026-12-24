// Spec tests for src/lib/image-processor.ts. See docs/MATH-SPEC.md; Dn in a name is the deviation
// the test guards against.
import { expect, test } from '@playwright/test';
import { PICTURE_PIXELS as SIZE, processImage } from '../../src/lib/image-processor';
import { explainNoOpenings, findHoles } from '../../src/lib/openings';
import { DARK_RADIUS, NO_IMAGE, PICTURE_RADIUS, withCanvasPixels, type Rgba } from './support';

const CENTER = (SIZE - 1) / 2;
const WHITE: Rgba = [255, 255, 255, 255];
const BLACK: Rgba = [0, 0, 0, 255];
const CLEAR: Rgba = [0, 0, 0, 0];
const HALF_CLEAR: Rgba = [0, 0, 0, 130];
const GREEN: Rgba = [0, 255, 0, 255];
const RED: Rgba = [255, 0, 0, 255];
const BLUE: Rgba = [0, 0, 255, 255];

const run = (pixel: (x: number, y: number) => Rgba, threshold = 128) =>
  withCanvasPixels(pixel, () => processImage(NO_IMAGE, { threshold, repeat: 1 }));

const problemWith = (pixel: (x: number, y: number) => Rgba, threshold = 128): string | null =>
  explainNoOpenings(findHoles(run(pixel, threshold)));

const cellAt = ({ data, columns, rows }: ReturnType<typeof run>, radius: number, angle: number) => {
  const row = Math.floor(((radius - DARK_RADIUS) / (PICTURE_RADIUS - DARK_RADIUS)) * rows);
  return data[row]?.[Math.floor((angle / (2 * Math.PI)) * columns)];
};

const countDark = (mask: boolean[][]): number => mask.flat().filter(Boolean).length;

// A dark square well inside the left half, so every image below has dark and light content.
const inBlock = (x: number, y: number): boolean => x >= 150 && x < 250 && y >= 550 && y < 650;

// Dots of one pixel, three apart: finer than the cells of the outer half of the lit ring.
const isDot = (x: number, y: number): boolean => x % 3 === 0 && y % 3 === 0;

test.describe('Polar sampling', () => {
  test('pixel is dark when alpha >= 128 and luma < threshold', () => {
    // Left half: black at alpha 127 (transparent enough to read as light). Right: opaque black.
    const mask = run((x) => (x < SIZE / 2 ? [0, 0, 0, 127] : BLACK));
    expect(cellAt(mask, 80, Math.PI)).toBe(false);
    expect(cellAt(mask, 80, 0)).toBe(true);
  });

  // Rounding must not put the luma under the threshold, in the weights or in the sums of the samples.
  for (const gray of [64, 128, 255]) {
    test(`a flat gray of ${gray} is light everywhere at threshold ${gray}`, () => {
      const { data, columns } = run((x) => (x < SIZE / 2 ? [gray, gray, gray, 255] : BLACK), gray);
      const insideTheGray = data.map((cells) => cells.slice(columns * 0.3, columns * 0.7));
      expect(insideTheGray.flat()).not.toContain(true);
    });
  }

  for (const { name, pixel, share, threshold } of [
    { name: 'black dots on white cut nothing', pixel: (x: number, y: number) => (isDot(x, y) ? BLACK : WHITE), share: 0, threshold: 128 },
    { name: 'white dots on black cut everything', pixel: (x: number, y: number) => (isDot(x, y) ? WHITE : BLACK), share: 1, threshold: 128 },
    // Black at half opacity counts for half, so the average is well above 100. Counted in full it isn't.
    { name: 'half-clear black lines on white cut nothing', pixel: (x: number) => (x % 2 ? HALF_CLEAR : WHITE), share: 0, threshold: 100 },
  ]) {
    test(`a cell is the average of the picture over it: ${name}`, () => {
      const { data, columns, rows } = run(pixel, threshold);
      const outerHalf = data.slice(rows / 2);
      expect(countDark(outerHalf) / (outerHalf.length * columns)).toBe(share);
    });
  }
});

// The black corner is outside the circle: without it the image is refused before any averaging.
const whiteBesideClear = (x: number, y: number): Rgba => {
  if (x === 0 && y === 0) return BLACK;
  return x < SIZE / 2 ? WHITE : CLEAR;
};

// Black and white fill the other half, so that the picture passes the input checks at any threshold.
const isDarkAt = (threshold: number, color: Rgba) => {
  const mask = run((x, y) => {
    if (x < SIZE / 2) return color;
    return y < SIZE / 2 ? BLACK : WHITE;
  }, threshold);
  return cellAt(mask, 80, Math.PI);
};

test.describe('Colour and alpha', () => {
  test('transparent edges do not add dark cells (average premultiplied colour)', () => {
    const threshold = 200;
    const reference = run((x, y) => (inBlock(x, y) ? BLACK : WHITE), threshold);
    // Same picture, but the right half is fully transparent instead of white. Transparent and
    // white are both "not dark", so the mask must not change.
    const withClear = run(
      (x, y) => (inBlock(x, y) ? BLACK : x < SIZE / 2 ? WHITE : CLEAR),
      threshold
    );
    expect(countDark(withClear.data)).toBe(countDark(reference.data));
  });

  test('black under half opacity on white is rejected: no pixel is dark, though a blend can be', () => {
    expect(() =>
      run((x, y) => (x >= 900 && x < 1050 && y >= 595 && y < 605 ? [0, 0, 0, 127] : WHITE))
    ).toThrow('No visible pixel is darker');
  });

  test('white next to transparency has nothing dark at threshold 255', () => {
    expect(problemWith(whiteBesideClear, 255)).toContain('nothing to cut');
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

const disc = (x: number, y: number): Rgba =>
  Math.hypot(x - CENTER, y - CENTER) <= SIZE / 2 ? BLACK : WHITE;

test.describe('Input checks', () => {
  for (const [name, value] of [['white', 255], ['gray equal to the threshold', 128]] as const) {
    test(`an image with nothing but ${name} is rejected: no pixel is darker than the threshold`, () => {
      expect(() => run((x, y) => (inBlock(x, y) ? [value, value, value, 255] : WHITE))).toThrow(
        /No visible pixel is darker than the threshold.*raising/
      );
    });
  }

  for (const { name, isBlack } of [
    { name: 'under the lamp', isBlack: (x: number, y: number) => Math.hypot(x - CENTER, y - CENTER) < 155 },
    { name: 'in a corner', isBlack: (x: number, y: number) => x < 100 && y < 100 },
  ]) {
    test(`an image that is dark only ${name} is refused: the light doesn't get there`, () => {
      expect(problemWith((x, y) => (isBlack(x, y) ? BLACK : WHITE))).toContain('out of the middle');
    });
  }

  test('all-black image is rejected', () => {
    expect(() => run(() => BLACK)).toThrow(/Every pixel is darker than the threshold.*lowering/);
  });

  test('a black disc that fills the circle still makes a lamp: its bars hold it', () => {
    const { data, columns, rows } = run(disc);
    expect(countDark(data)).toBe(columns * rows);
    expect(problemWith(disc)).toBeNull();
  });
});
