// Where the lamp's light lands, measured on the STL file: rays from the light to the table. Spec:
// docs/MATH-SPEC.md, "The lamp".
import { expect, test } from '@playwright/test';
import { PICTURE_PIXELS, processImage, type Repeat } from '../../src/lib/image-processor';
import { findHoles } from '../../src/lib/openings';
import { exportSTL } from '../../src/lib/stl-generator';
import {
  DARK_RADIUS,
  NO_IMAGE,
  PICTURE_RADIUS,
  TEA_LIGHT,
  centered,
  countPieces,
  isLit,
  makeMask,
  parseBinaryStl,
  printFaults,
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

// An opening of 30 columns, 9 to 11 mm, so that its width needs no bar; `isLeft` is what stays in it.
const opening = (rows: [from: number, to: number], isLeft: (row: number, col: number) => boolean) =>
  makeMask(
    960,
    175,
    (row, col) => row >= rows[0] && row <= rows[1] && col >= 10 && col < 40 && !isLeft(row, col)
  );

test.describe('Prints without supports', () => {
  for (const { name, mask } of [
    { name: 'a loose part', mask: maskOf((x, y) => Math.abs(Math.hypot(x, y - 76) - 6) < 2) },
    {
      name: 'a part that hangs down into an opening',
      mask: maskOf((x, y) => Math.abs(x) < 5 && y > 60 && y < 80 && !(Math.abs(x) < 1.5 && y > 70)),
    },
    {
      name: 'a part that begins one printed layer under the wall it joins',
      mask: opening([89, 116], (row, col) => row >= 115 && col >= 18 && col <= 30),
    },
    {
      name: 'a shelf that ends just before the other side',
      mask: opening([80, 120], (row, col) => row >= 100 && row < 110 && col < 36),
    },
    {
      name: 'a disc with 24 spokes of a quarter mm, its only links to the rest',
      mask: makeMask(960, 175, (row, col) => row < 45 && col % 40 !== 0),
    },
    {
      name: 'an opening of 13 mm',
      mask: makeMask(960, 175, (row, col) => row >= 100 && row < 120 && col < 37),
    },
    { name: 'a picture that is dark all over', mask: maskOf(() => true) },
  ]) {
    test(`O4: ${name}`, async () => {
      const facets = await facetsOf(mask);
      expect(printFaults(facets)).toEqual([]);
      expect(countPieces(facets)).toBe(1);
    });
  }

  test('O4: a loose part stays, and its bar covers no more of the picture than its own width', async () => {
    const facets = await facetsOf(maskOf((x, y) => Math.abs(Math.hypot(x, y - 76) - 6) < 2));
    for (const y of [70, 73, 79]) expect(isLit(facets, 0.1, y)).toBe(false);
    for (const [x, y] of [[2, 70.4], [-2, 70.4], [6, 76], [-6, 76], [0.1, 82]] as const) {
      expect(isLit(facets, x, y)).toBe(true);
    }
  });

  // 31 columns are 11.2 mm at the top of this opening.
  test('O4: an opening of just under 12 mm gets no bar, and dust in it is cut away', () => {
    const clean = makeMask(960, 175, (row, col) => row >= 100 && row < 120 && col < 31);
    const dusty = { ...clean, data: clean.data.map((cells) => [...cells]) };
    (dusty.data[110] ?? [])[15] = false;
    expect(findHoles(clean)).toEqual(clean.data);
    expect(findHoles(dusty)).toEqual(clean.data);
  });
});
