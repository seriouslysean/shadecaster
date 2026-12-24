// Where the lamp's light lands, measured on the STL file: rays from the light to the table. Spec:
// docs/MATH-SPEC.md, "The lamp".
import { expect, test } from '@playwright/test';
import { PICTURE_PIXELS, processImage, type Repeat } from '../../src/lib/image-processor';
import { findHoles } from '../../src/lib/openings';
import { exportSTL } from '../../src/lib/stl-generator';
import {
  DARK_RADIUS,
  LIGHT_HEIGHT,
  NO_IMAGE,
  PICTURE_RADIUS,
  TEA_LIGHT,
  centered,
  countPieces,
  isLit,
  makeMask,
  parseBinaryStl,
  withCanvasPixels,
  type Facet,
} from './support';

type Shape = (x: number, y: number) => boolean;

const facetsOf = async (mask: Parameters<typeof exportSTL>[0]): Promise<Facet[]> =>
  centered(parseBinaryStl(await exportSTL(mask, TEA_LIGHT).arrayBuffer()));

// Two blocks and a disc that no turn or mirror image maps onto themselves, too small to need bars. A
// picture is 2 wide, with its middle at (0, 0) and y up.
const wreath: Shape = (x, y) =>
  (x > 0.32 && x < 0.4 && y > 0.48 && y < 0.58) ||
  (x > -0.7 && x < -0.5 && y > 0.1 && y < 0.17) ||
  Math.hypot(x + 0.2, y + 0.6) < 0.07;
const single: Shape = (x, y) =>
  (x > 0.25 && x < 0.55 && y > 0.3 && y < 0.7) ||
  (x > -0.8 && x < -0.3 && y > 0 && y < 0.2) ||
  Math.hypot(x + 0.1, y + 0.6) < 0.2;

const lampOf = (picture: Shape, repeat: Repeat): Promise<Facet[]> =>
  facetsOf(
    withCanvasPixels(
      (px, py) =>
        picture(((px + 0.5) / PICTURE_PIXELS) * 2 - 1, 1 - ((py + 0.5) / PICTURE_PIXELS) * 2)
          ? [0, 0, 0, 255]
          : [255, 255, 255, 255],
      () => processImage(NO_IMAGE, { threshold: 128, repeat })
    )
  );

const once: Shape = (x, y) => wreath(x / PICTURE_RADIUS, y / PICTURE_RADIUS);

// 75.9 mm wide, its middle 75.9 mm in front of the lamp, and the same a quarter turn on.
const fourTimes: Shape = (x, y) =>
  [[x, y], [y, -x], [-x, -y], [-y, x]].some(
    ([a = 0, b = 0]) => Math.abs(a) < 37.95 && single(a / 37.95, (b + 75.9) / 37.95)
  );

test.describe('The picture on the table', () => {
  for (const { name, picture, repeat, expected } of [
    { name: 'once around the lamp', picture: wreath, repeat: 1, expected: once },
    { name: 'four times, feet outward', picture: single, repeat: 4, expected: fourTimes },
  ] as const) {
    test(`O1, O2: not stretched and the right way round: ${name}`, async () => {
      const facets = await lampOf(picture, repeat);
      const wrong: string[] = [];
      let lit = 0;
      for (let x = -118; x < 120; x += 4.3) {
        for (let y = -118.5; y < 120; y += 4.3) {
          const inRing = Math.hypot(x, y) > DARK_RADIUS + 1 && Math.hypot(x, y) < PICTURE_RADIUS - 1;
          const near = [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]].map(([dx = 0, dy = 0]) =>
            expected(x + dx, y + dy)
          );
          // Cells are up to 0.8 mm wide, so an edge can be off by that much.
          if (!inRing || new Set(near).size > 1) continue;
          if (isLit(facets, x, y) !== near[0]) wrong.push(`${x.toFixed(1)}, ${y.toFixed(1)}`);
          if (near[0]) lit += 1;
        }
      }
      expect(wrong).toEqual([]);
      expect(lit).toBeGreaterThan(10);
    });
  }
});

// A mask from a drawing on the table, in mm: rows are rings of equal width.
const maskOf = (shape: Shape) =>
  makeMask(960, 175, (row, col) => {
    const radius = DARK_RADIUS + ((PICTURE_RADIUS - DARK_RADIUS) * (row + 0.5)) / 175;
    const angle = ((col + 0.5) * 2 * Math.PI) / 960;
    return shape(radius * Math.cos(angle), radius * Math.sin(angle));
  });

// The widest opening left in any row, in mm around the middle of the wall.
const widestOpening = (holes: boolean[][]): number =>
  Math.max(
    ...holes.map((cells, row) => {
      const lands = DARK_RADIUS + ((PICTURE_RADIUS - DARK_RADIUS) * (row + 0.5)) / holes.length;
      const wall = 30 + (0.85 * (lands - 30)) / (0.85 + lands / LIGHT_HEIGHT);
      const longest = Math.max(
        ...[...cells, ...cells].map(Number).join('').split('0').map((run) => run.length)
      );
      return (longest * 2 * Math.PI * wall) / cells.length;
    })
  );

test.describe('Bars', () => {
  for (const { name, shape, under, beside } of [
    {
      name: 'a loose part',
      shape: (x: number, y: number) => Math.abs(Math.hypot(x, y - 76) - 6) < 2,
      under: [0.1, 70],
      beside: [[0.1, 82], [6, 76], [-6, 76]],
    },
    {
      name: 'a part that hangs down into an opening',
      shape: (x: number, y: number) =>
        Math.abs(x) < 5 && y > 60 && y < 80 && !(Math.abs(x) < 1.5 && y > 70),
      under: [0.1, 65],
      beside: [[3.3, 65], [-3.3, 65], [3.3, 75]],
    },
  ]) {
    test(`O4: ${name} stands on a bar, and only that`, async () => {
      const facets = await facetsOf(maskOf(shape));
      expect(countPieces(facets)).toBe(1);
      expect(isLit(facets, under[0] ?? 0, under[1] ?? 0)).toBe(false);
      for (const [x = 0, y = 0] of beside) expect(isLit(facets, x, y)).toBe(true);
    });
  }

  test('O4: no opening stays wider than 12 mm, however dark the picture', () => {
    const widest = widestOpening(findHoles(maskOf(() => true)));
    expect(widest).toBeGreaterThan(8);
    expect(widest).toBeLessThanOrEqual(12);
  });

  test('O4: an opening of just under 12 mm gets no bar', () => {
    const mask = makeMask(960, 175, (row, col) => row >= 100 && row < 120 && col < 31);
    expect(widestOpening(mask.data)).toBeGreaterThan(11);
    expect(findHoles(mask)).toEqual(mask.data);
  });

  test('O4: a speck of dust in an opening is cut away, not held by a bar', () => {
    const clean = makeMask(960, 175, (row, col) => row >= 100 && row < 120 && col < 31);
    const dusty = { ...clean, data: clean.data.map((cells) => [...cells]) };
    (dusty.data[110] ?? [])[15] = false;
    expect(findHoles(dusty)).toEqual(clean.data);
  });
});
