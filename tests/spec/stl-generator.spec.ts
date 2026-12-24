// Spec tests for src/lib/stl-generator.ts. Each test asserts the spec in docs/MATH-SPEC.md, not
// today's output. Dn in a name is the deviation the test guards against.
import { expect, test } from '@playwright/test';
import { exportSTL } from '../../src/lib/stl-generator';
import {
  DEFAULT_PARAMS,
  DEFAULT_SHAPE as S,
  asciiNumbers,
  centered,
  centroid,
  cylinderFacets,
  edgeReport,
  makeMask,
  parseBinaryStl,
  planeFacets,
  radialComponent,
  radius,
  signedVolume,
  windingNormal,
  type Facet,
} from './support';

const solidMask = makeMask(12, 12, () => false);

// One hole: column 1 (30-60 degrees), rows 3-5. With 3 pillars at 0, 120 and 240 degrees
// (half-width 15 degrees) columns 0 and 2 stay solid, so the hole has two radial side faces.
const holeParams = { ...DEFAULT_PARAMS, pillarCount: 3 };
const holeMask = makeMask(12, 12, (row, col) => col === 1 && row >= 3 && row <= 5);

const maskOf = (cells: number[][]) =>
  makeMask(12, 12, (row, col) => cells.some(([r, c]) => r === row && c === col));

const facetsOf = async (mask = solidMask, params = DEFAULT_PARAMS): Promise<Facet[]> =>
  centered(parseBinaryStl(await exportSTL(mask, params).arrayBuffer()));

test.describe('STL format (binary)', () => {
  test('layout: 80-byte header, uint32 count, 50 bytes per facet', async () => {
    const buffer = await exportSTL(solidMask, DEFAULT_PARAMS).arrayBuffer();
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
    const facets = await facetsOf(holeMask, holeParams);
    for (const f of facets) {
      expect(Math.hypot(...f.normal)).toBeCloseTo(1, 5);
      const w = windingNormal(f);
      expect(f.normal[0] * w[0] + f.normal[1] * w[1] + f.normal[2] * w[2]).toBeCloseTo(1, 4);
    }
  });

  test('watertight and vertex-to-vertex: every edge is shared by exactly two facets', async () => {
    expect(edgeReport(await facetsOf()).nonManifold).toBe(0);
    expect(edgeReport(await facetsOf(holeMask, holeParams)).nonManifold).toBe(0);
    expect(edgeReport(await facetsOf(makeMask(240, 240, () => false))).nonManifold).toBe(0);
  });

  // Six pillars on twelve columns fall between the column centers, so every column can be cut.
  const noPillars = { ...DEFAULT_PARAMS, pillarCount: 6 };
  const cellVolume =
    ((Math.sin(Math.PI / 6) / 2) * (S.outerRadius ** 2 - S.innerRadius ** 2) * noPillars.wallHeight) / 12;

  for (const { name, cells, cut } of [
    { name: 'touch at a corner, lower one to the right', cells: [[4, 1], [5, 2]], cut: [[4, 1]] },
    { name: 'touch at a corner, lower one to the left', cells: [[4, 2], [5, 1]], cut: [[4, 2]] },
    { name: 'touch at a corner across column 0', cells: [[4, 11], [5, 0]], cut: [[4, 11]] },
    { name: 'share their sides', cells: [[4, 1], [5, 1], [5, 2]], cut: [[4, 1], [5, 1], [5, 2]] },
  ]) {
    test(`D11: hole cells that ${name}: two facets per edge, ${cut.length} of ${cells.length} cut`, async () => {
      const facets = await facetsOf(maskOf(cells), noPillars);
      expect(edgeReport(facets).nonManifold).toBe(0);
      expect(facets).toEqual(await facetsOf(maskOf(cut), noPillars));
      const removed = signedVolume(await facetsOf(solidMask, noPillars)) - signedVolume(facets);
      expect(removed / cellVolume).toBeCloseTo(cut.length, 2);
    });
  }

  // With the consistency test below, a positive volume means every normal points out.
  test('signed volume is positive', async () => {
    expect(signedVolume(await facetsOf())).toBeGreaterThan(0);
  });

  for (const [name, params] of [
    ['the default lamp', DEFAULT_PARAMS],
    // 22.5 + 0.6 clearance + 2.4 wall = 25.5: the rim around the tea light is wider than the wall (25).
    ['a rim wider than the wall', { ...DEFAULT_PARAMS, domeDiameter: 50, ledMountDiameter: 45, wallThickness: 2.4 }],
  ] as const) {
    test(`D6: all vertices lie in the all-positive octant: ${name}`, async () => {
      const facets = parseBinaryStl(await exportSTL(solidMask, params).arrayBuffer());
      const min = Math.min(...facets.flatMap((f) => f.vertices.flat()));
      expect(min).toBeGreaterThan(0);
    });
  }

  test('neighbouring facets are wound consistently (each edge traversed both ways)', async () => {
    expect(edgeReport(await facetsOf(holeMask, holeParams)).sameDirection).toBe(0);
  });
});

test.describe('STL format (ASCII)', () => {
  test('solid / facet normal / outer loop / vertex x3 / endloop / endfacet / endsolid', async () => {
    const text = await exportSTL(solidMask, DEFAULT_PARAMS, 'ascii').text();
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
    const numbers = asciiNumbers(await exportSTL(solidMask, DEFAULT_PARAMS, 'ascii').text());
    expect(numbers.length).toBeGreaterThan(0);
    expect(numbers.filter((n) => !/^-?\d\.\d+[eE][-+]\d+$/.test(n))).toEqual([]);
  });

  test('D7: reads back to the same float32 numbers as the binary file', async () => {
    // Enough columns that some coordinates need all nine digits.
    const mask = makeMask(48, 12, () => false);
    const text = await exportSTL(mask, DEFAULT_PARAMS, 'ascii').text();
    const facets = parseBinaryStl(await exportSTL(mask, DEFAULT_PARAMS).arrayBuffer());
    // `+ 0` turns a negative zero, which ASCII doesn't keep, into zero.
    const binary = facets.flatMap((f) => [f.normal, ...f.vertices].flat().map((n) => n + 0));
    expect(asciiNumbers(text).map((n) => Math.fround(Number(n)))).toEqual(binary);
  });
});

// Non-horizontal facets above the wall top: the outer and inner dome surfaces.
const domeBand = (f: Facet): boolean =>
  f.vertices.every((v) => v[2] > S.wallTop - 1e-3) &&
  f.vertices.some((v) => v[2] > S.wallTop + 1e-3) &&
  Math.abs(f.normal[2]) < 0.999;

test.describe('Facet orientation: normals point out of the material', () => {
  test('outer wall points away from the axis', async () => {
    const faces = cylinderFacets(await facetsOf(), S.outerRadius, 0, S.wallTop);
    expect(faces.length).toBeGreaterThan(0);
    for (const f of faces) expect(radialComponent(f)).toBeGreaterThan(0);
  });

  test('base bottom points down, base top (cavity floor) points up', async () => {
    const facets = await facetsOf();
    const bottom = planeFacets(facets, 0, 0, S.outerRadius);
    const top = planeFacets(facets, S.baseThickness, 0, S.innerRadius);
    expect(bottom.length).toBeGreaterThan(0);
    expect(top.length).toBeGreaterThan(0);
    for (const f of bottom) expect(f.normal[2]).toBeLessThan(0);
    for (const f of top) expect(f.normal[2]).toBeGreaterThan(0);
  });

  test('outer dome points away from the axis; inner dome points toward it', async () => {
    const facets = await facetsOf();
    const outer = facets.filter((f) => domeBand(f) && radius(centroid(f)) > S.innerRadius + 0.2);
    const inner = facets.filter(
      (f) =>
        domeBand(f) &&
        f.vertices.every((v) => v[2] < S.pocketBottom + 1e-3) &&
        radius(centroid(f)) < S.innerRadius
    );
    expect(outer.length).toBeGreaterThan(0);
    expect(inner.length).toBeGreaterThan(0);
    for (const f of outer) expect(radialComponent(f)).toBeGreaterThan(0);
    for (const f of inner) expect(radialComponent(f)).toBeLessThan(0);
  });

  test('inner wall points toward the axis (into the cavity)', async () => {
    const faces = cylinderFacets(await facetsOf(), S.innerRadius, S.baseThickness, S.wallTop);
    expect(faces.length).toBeGreaterThan(0);
    for (const f of faces) expect(radialComponent(f)).toBeLessThan(0);
  });

  test('hole side faces point into the hole', async () => {
    const facets = await facetsOf(holeMask, holeParams);
    const holeAngle = Math.PI / 4; // centre of column 1
    const sides = facets.filter((f) => {
      const rs = f.vertices.map(radius);
      return Math.max(...rs) - Math.min(...rs) > 1 && Math.abs(f.normal[2]) < 1e-3;
    });
    expect(sides.length).toBe(12); // 2 sides x 3 rows x 2 triangles
    for (const f of sides) {
      const c = centroid(f);
      const r = radius(c);
      const toHole = [r * Math.cos(holeAngle) - c[0], r * Math.sin(holeAngle) - c[1]];
      expect(f.normal[0] * (toHole[0] ?? 0) + f.normal[1] * (toHole[1] ?? 0)).toBeGreaterThan(0);
    }
  });

  test('tea light pocket wall points toward the axis (into the pocket)', async () => {
    const faces = cylinderFacets(await facetsOf(), S.openingRadius, S.pocketBottom, S.domeTop);
    expect(faces.length).toBeGreaterThan(0);
    for (const f of faces) expect(radialComponent(f)).toBeLessThan(0);
  });

  test('pocket floor (lip) points up, into the pocket', async () => {
    const faces = planeFacets(await facetsOf(), S.pocketBottom, S.innerHoleRadius, S.openingRadius);
    expect(faces.length).toBeGreaterThan(0);
    for (const f of faces) expect(f.normal[2]).toBeGreaterThan(0);
  });

  test('dome top annulus points up', async () => {
    const faces = planeFacets(await facetsOf(), S.domeTop, S.openingRadius, S.domeOuterTopRadius);
    expect(faces.length).toBeGreaterThan(0);
    for (const f of faces) expect(f.normal[2]).toBeGreaterThan(0);
  });
});
