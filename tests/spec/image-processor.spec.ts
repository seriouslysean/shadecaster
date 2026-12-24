// Spec tests for src/lib/image-processor.ts. See docs/MATH-SPEC.md; Dn in a name is the deviation
// the test guards against.
import { expect, test } from '@playwright/test';
import { PICTURE_PIXELS as SIZE, processImage } from '../../src/lib/image-processor';
import { explainNoOpenings, findHoles } from '../../src/lib/openings';
import { DARK_RADIUS, NO_IMAGE, PICTURE_RADIUS, withCanvasPixels, type Rgba } from './support';

const CENTER = (SIZE - 1) / 2;
const WHITE: Rgba = [255, 255, 255, 255];
const BLACK: Rgba = [0, 0, 0, 255];
const HALF_CLEAR: Rgba = [0, 0, 0, 130];
const ORANGE: Rgba = [255, 128, 0, 255];

const run = (pixel: (x: number, y: number) => Rgba, threshold = 128) =>
  withCanvasPixels(pixel, () => processImage(NO_IMAGE, { threshold, repeat: 1 }));

const problemWith = (pixel: (x: number, y: number) => Rgba, threshold = 128): string | null =>
  explainNoOpenings(findHoles(run(pixel, threshold)));

const cellAt = ({ data, columns, rows }: ReturnType<typeof run>, radius: number, angle: number) => {
  const row = Math.floor(((radius - DARK_RADIUS) / (PICTURE_RADIUS - DARK_RADIUS)) * rows);
  return data[row]?.[Math.floor((angle / (2 * Math.PI)) * columns)];
};

const countDark = (mask: boolean[][]): number => mask.flat().filter(Boolean).length;

test.describe('Polar sampling', () => {
  // Rounding must not put the luma under the threshold, in the weights or in the sums of the samples.
  for (const gray of [128, 255]) {
    test(`a flat gray of ${gray} is light everywhere at threshold ${gray}`, () => {
      const { data, columns } = run((x) => (x < SIZE / 2 ? [gray, gray, gray, 255] : BLACK), gray);
      const insideTheGray = data.map((cells) => cells.slice(columns * 0.3, columns * 0.7));
      expect(insideTheGray.flat()).not.toContain(true);
    });
  }

  // Black at half opacity counts for half, so the average of these lines is well above 100. In the outer
  // half of the ring a cell is wider than a line.
  test('O6, D8: a cell is the average of the picture over it, by opacity: half-clear black lines on white cut nothing', () => {
    const { data, rows } = run((x) => (x % 2 ? HALF_CLEAR : WHITE), 100);
    expect(countDark(data.slice(rows / 2))).toBe(0);
  });
});

// Black and white fill the other half, so that the picture passes the input checks at any threshold.
const isDarkAt = (threshold: number, color: Rgba) => {
  const mask = run((x, y) => {
    if (x < SIZE / 2) return color;
    return y < SIZE / 2 ? BLACK : WHITE;
  }, threshold);
  return cellAt(mask, 80, Math.PI);
};

test.describe('Colour and alpha', () => {
  test('black under half opacity on white is rejected: no pixel is dark, though a blend can be', () => {
    expect(() =>
      run((x, y) => (x >= 900 && x < 1050 && y >= 595 && y < 605 ? [0, 0, 0, 127] : WHITE))
    ).toThrow('No visible pixel is darker');
  });

  // Light at the whole number under its luma, dark at the next. The weights of BT.601 give 151, and with
  // any two weights swapped it is over 30 off.
  test('D9: luma uses the BT.709 weights of sRGB: orange reads 145.8', () => {
    expect(isDarkAt(145, ORANGE)).toBe(false);
    expect(isDarkAt(146, ORANGE)).toBe(true);
  });
});

const disc = (x: number, y: number): Rgba =>
  Math.hypot(x - CENTER, y - CENTER) <= SIZE / 2 ? BLACK : WHITE;

test.describe('Input checks', () => {
  test('an all-white image is rejected: no pixel is darker than the threshold', () => {
    expect(() => run(() => WHITE)).toThrow(/No visible pixel is darker than the threshold.*raising/);
  });

  test('all-black image is rejected', () => {
    expect(() => run(() => BLACK)).toThrow(/Every pixel is darker than the threshold.*lowering/);
  });

  test('a black disc that fills the circle still makes a lamp: its bars hold it', () => {
    const { data, columns, rows } = run(disc);
    expect(countDark(data)).toBe(columns * rows);
    expect(problemWith(disc)).toBeNull();
  });
});
