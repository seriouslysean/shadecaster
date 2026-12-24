// Spec tests for src/lib/stl-generator.ts. Each test asserts the spec in docs/MATH-SPEC.md, not
// today's output. Dn in a name is the deviation the test guards against.
import { expect, test } from '@playwright/test';
import { findHoles } from '../../src/lib/openings';
import { exportSTL } from '../../src/lib/stl-generator';
import {
  LEDGE_HEIGHT,
  TEA_LIGHT,
  asciiNumbers,
  centered,
  countPieces,
  edgeReport,
  makeMask,
  parseBinaryStl,
  radius,
  signedVolume,
  windingNormal,
  type Facet,
} from './support';

const solidMask = makeMask(12, 12, () => false);

// One hole of two columns and three rows, too narrow for a bar.
const holeMask = makeMask(96, 24, (row, col) => (col === 1 || col === 2) && row >= 3 && row <= 5);

const maskOf = (cells: number[][]) =>
  makeMask(960, 175, (row, col) => cells.some(([r, c]) => r === row && c === col));

// The same picture of nothing but loose cells and corners on every run.
const noiseMask = () => {
  let seed = 7;
  return makeMask(240, 60, () => {
    seed = (seed * 48271) % 2147483647;
    return seed % 2 === 0;
  });
};

const facetsOf = async (mask = solidMask, teaLight = TEA_LIGHT): Promise<Facet[]> =>
  centered(parseBinaryStl(await exportSTL(mask, teaLight).arrayBuffer()));

test.describe('STL format (binary)', () => {
  test('layout: 80-byte header, uint32 count, 50 bytes per facet', async () => {
    const buffer = await exportSTL(solidMask, TEA_LIGHT).arrayBuffer();
    const view = new DataView(buffer);
    const count = view.getUint32(80, true);
    expect(count).toBeGreaterThan(0);
    expect(buffer.byteLength).toBe(84 + 50 * count);
    const header = new TextDecoder().decode(new Uint8Array(buffer, 0, 5));
    expect(header).not.toBe('solid');
    for (let i = 0; i < count; i += 1) {
      expect(view.getUint16(84 + 50 * i + 48, true)).toBe(0);
    }
  });

  test('every facet normal is a unit vector that follows the right-hand rule', async () => {
    const facets = await facetsOf(holeMask);
    const wrong = facets.filter((f) => {
      const w = windingNormal(f);
      const along = f.normal[0] * w[0] + f.normal[1] * w[1] + f.normal[2] * w[2];
      return Math.abs(Math.hypot(...f.normal) - 1) > 1e-5 || Math.abs(along - 1) > 1e-4;
    });
    expect(wrong).toEqual([]);
  });

  for (const [name, mask] of [
    ['a solid wall', solidMask],
    ['one hole', holeMask],
    ['noise', noiseMask()],
  ] as const) {
    test(`watertight and vertex-to-vertex: every edge is shared by exactly two facets: ${name}`, async () => {
      const facets = await facetsOf(mask);
      expect(edgeReport(facets).nonManifold).toBe(0);
      expect(countPieces(facets)).toBe(1);
    });
  }

  for (const { name, cells, cut } of [
    { name: 'touch at a corner, lower one to the right', cells: [[5, 1], [4, 2]], cut: [[5, 1]] },
    { name: 'touch at a corner, lower one to the left', cells: [[5, 2], [4, 1]], cut: [[5, 2]] },
    { name: 'touch at a corner across column 0', cells: [[5, 959], [4, 0]], cut: [[5, 959]] },
    { name: 'share their sides', cells: [[5, 1], [4, 1], [4, 2]], cut: [[5, 1], [4, 1], [4, 2]] },
  ]) {
    test(`D11: hole cells that ${name}: two facets per edge, ${cut.length} of ${cells.length} cut`, async () => {
      expect(edgeReport(await facetsOf(maskOf(cells))).nonManifold).toBe(0);
      expect(findHoles(maskOf(cells))).toEqual(maskOf(cut).data);
    });
  }

  // With the consistency test below, a positive volume means every normal points out.
  test('signed volume is positive', async () => {
    expect(signedVolume(await facetsOf())).toBeGreaterThan(0);
  });

  test('D6: all vertices lie in the all-positive octant', async () => {
    const facets = parseBinaryStl(await exportSTL(solidMask, TEA_LIGHT).arrayBuffer());
    const min = Math.min(...facets.flatMap((f) => f.vertices.flat()));
    expect(min).toBeGreaterThan(0);
  });

  test('neighbouring facets are wound consistently (each edge traversed both ways)', async () => {
    expect(edgeReport(await facetsOf(holeMask)).sameDirection).toBe(0);
  });
});

test.describe('STL format (ASCII)', () => {
  test('solid / facet normal / outer loop / vertex x3 / endloop / endfacet / endsolid', async () => {
    const text = await exportSTL(solidMask, TEA_LIGHT, 'ascii').text();
    const lines = text.trimEnd().split('\n').map((l) => l.trim());
    expect(lines[0]).toMatch(/^solid\b/);
    expect(lines.at(-1)).toMatch(/^endsolid\b/);
    const body = lines.slice(1, -1);
    expect(body.length % 7).toBe(0);
    for (let i = 0; i < body.length; i += 7) {
      expect(body[i]).toMatch(/^facet normal \S+ \S+ \S+$/);
      expect(body[i + 1]).toBe('outer loop');
      for (let k = 2; k <= 4; k += 1) expect(body[i + k]).toMatch(/^vertex \S+ \S+ \S+$/);
      expect(body[i + 5]).toBe('endloop');
      expect(body[i + 6]).toBe('endfacet');
    }
  });

  test('D7: numbers use sign-mantissa-E-sign-exponent form', async () => {
    const numbers = asciiNumbers(await exportSTL(solidMask, TEA_LIGHT, 'ascii').text());
    expect(numbers.length).toBeGreaterThan(0);
    expect(numbers.filter((n) => !/^-?\d\.\d+[eE][-+]\d+$/.test(n))).toEqual([]);
  });

  test('D7: reads back to the same float32 numbers as the binary file', async () => {
    const text = await exportSTL(holeMask, TEA_LIGHT, 'ascii').text();
    const facets = parseBinaryStl(await exportSTL(holeMask, TEA_LIGHT).arrayBuffer());
    // `+ 0` turns a negative zero, which ASCII doesn't keep, into zero.
    const binary = facets.flatMap((f) => [f.normal, ...f.vertices].flat().map((n) => n + 0));
    expect(asciiNumbers(text).map((n) => Math.fround(Number(n)))).toEqual(binary);
  });
});

test.describe('Tea light', () => {
  // The smallest, the default and the largest the page offers.
  for (const teaLight of [{ diameter: 30, depth: 10 }, TEA_LIGHT, { diameter: 45, depth: 25 }]) {
    const { diameter, depth } = teaLight;
    test(`O7: the pocket is 2 mm wider than a tea light of ${diameter} mm, and 4 mm less deep than ${depth} mm`, async () => {
      const inPocket = (await facetsOf(solidMask, teaLight))
        .flatMap((f) => f.vertices)
        .filter((v) => v[2] > LEDGE_HEIGHT - 0.01);
      const onLedge = inPocket.filter((v) => v[2] < LEDGE_HEIGHT + 0.01).map(radius);
      const above = inPocket.filter((v) => v[2] > LEDGE_HEIGHT + 0.01).map(radius);
      // The ledge is 2.5 mm wide, all of it inside the pocket.
      expect(2 * Math.min(...onLedge) + 5).toBeCloseTo(diameter + 2, 2);
      expect(2 * Math.max(...onLedge)).toBeCloseTo(diameter + 2, 2);
      expect(2 * Math.min(...above)).toBeCloseTo(diameter + 2, 2);
      expect(Math.max(...inPocket.map((v) => v[2]))).toBeCloseTo(LEDGE_HEIGHT + depth - 4, 2);
    });
  }
});
