// Helpers for the math spec tests (docs/MATH-SPEC.md). They read the generator's real output;
// nothing here re-implements the code under test.
import type { CutoutMask } from '../../src/lib/image-processor';
import type { TeaLight } from '../../src/lib/stl-generator';

export type Vec = [number, number, number];

export interface Facet {
  normal: Vec;
  vertices: [Vec, Vec, Vec];
}

// The app's own defaults (the fields' values in src/pages/index.astro).
export const TEA_LIGHT: TeaLight = { diameter: 38, depth: 16 };

// From docs/MATH-SPEC.md, "The lamp", in mm.
export const LIGHT_HEIGHT = 85;
export const LEDGE_HEIGHT = 92;
export const PICTURE_RADIUS = 120;
export const DARK_RADIUS = 32.46; // 85 * 31.7 / 83

export const makeMask = (
  columns: number,
  rows: number,
  cut: (row: number, col: number) => boolean
): CutoutMask => ({
  columns,
  rows,
  data: Array.from({ length: rows }, (_row, row) =>
    Array.from({ length: columns }, (_col, col) => cut(row, col))
  ),
});

export const parseBinaryStl = (buffer: ArrayBuffer): Facet[] => {
  const view = new DataView(buffer);
  const count = view.getUint32(80, true);
  const facets: Facet[] = [];
  let offset = 84;
  const read = (): Vec => {
    const v: Vec = [
      view.getFloat32(offset, true),
      view.getFloat32(offset + 4, true),
      view.getFloat32(offset + 8, true),
    ];
    offset += 12;
    return v;
  };
  for (let i = 0; i < count; i += 1) {
    const normal = read();
    const vertices: [Vec, Vec, Vec] = [read(), read(), read()];
    offset += 2;
    facets.push({ normal, vertices });
  }
  return facets;
};

// The same facets with the lamp's axis on x = y = 0 and its foot on z = 0, as docs/MATH-SPEC.md places
// it. The file itself holds the lamp away from the origin.
export const centered = (facets: Facet[]): Facet[] => {
  const low: Vec = [Infinity, Infinity, Infinity];
  const high: Vec = [-Infinity, -Infinity, -Infinity];
  for (const v of facets.flatMap((f) => f.vertices)) {
    for (const i of [0, 1, 2] as const) {
      low[i] = Math.min(low[i], v[i]);
      high[i] = Math.max(high[i], v[i]);
    }
  }
  const [x, y, z] = [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, low[2]];
  const move = (v: Vec): Vec => [v[0] - x, v[1] - y, v[2] - z];
  return facets.map(({ normal, vertices: [a, b, c] }) => ({
    normal,
    vertices: [move(a), move(b), move(c)],
  }));
};

export const radius = (v: Vec): number => Math.hypot(v[0], v[1]);

const vertexKey = (v: Vec): string => v.map((x) => Math.round(x / 1e-4)).join(',');

const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

// Whether the light, a point on the axis, reaches (x, y) on the table past the lamp: no facet meets
// the ray (Moller and Trumbore, 1997). A ray along the edge between two facets counts as blocked.
export const isLit = (facets: Facet[], x: number, y: number): boolean => {
  const light: Vec = [0, 0, LIGHT_HEIGHT];
  const ray = minus([x, y, 0], light);
  return !facets.some(({ vertices: [a, b, c] }) => {
    const sides = Math.sign(x * a[1] - y * a[0]) + Math.sign(x * b[1] - y * b[0]) + Math.sign(x * c[1] - y * c[0]);
    if (Math.abs(sides) === 3) return false; // all of it left or right of the ray
    const [ab, ac, toLight] = [minus(b, a), minus(c, a), minus(light, a)];
    const p = cross(ray, ac);
    const det = dot(ab, p);
    if (det === 0) return false;
    const u = dot(toLight, p) / det;
    const q = cross(toLight, ab);
    const v = dot(ray, q) / det;
    const along = dot(ac, q) / det;
    return u > -1e-6 && v > -1e-6 && u + v < 1 + 1e-6 && along > 0 && along < 1;
  });
};

// How many separate pieces the facets make: facets that share a vertex belong together.
export const countPieces = (facets: Facet[]): number => {
  const parent = new Map<string, string>();
  const find = (key: string): string => {
    let root = key;
    while (parent.get(root) !== root) root = parent.get(root) ?? root;
    parent.set(key, root);
    return root;
  };
  for (const { vertices } of facets) {
    const keys = vertices.map(vertexKey);
    for (const key of keys) if (!parent.has(key)) parent.set(key, key);
    for (const key of keys) parent.set(find(key), find(keys[0] ?? ''));
  }
  return [...parent.keys()].filter((key) => find(key) === key).length;
};

const ANGLES = 1920; // two to a column of the mask, never on the line between two columns
const LAYER = 0.2;

// Neighboring angles in one layer that all have material, or all have none.
const stretches = (layer: boolean[], solid: boolean): { first: number; length: number }[] => {
  const start = layer.indexOf(!solid);
  if (start < 0) return [{ first: 0, length: layer.length }];
  const found: { first: number; length: number }[] = [];
  for (let i = 1, length = 0; i <= layer.length; i += 1) {
    if (layer[(start + i) % layer.length] === solid) length += 1;
    else if (length > 0) {
      found.push({ first: start + i - length, length });
      length = 0;
    }
  }
  return found;
};

// The part of the lamp under its widest point as a printer lays it down: per layer, at which angles the
// file has material. A level plane through a closed mesh meets a facet wherever there is some.
const printedLayers = (facets: Facet[]): boolean[][] => {
  const layers = Array.from({ length: 204 }, () => Array.from({ length: ANGLES }, () => false));
  for (const { vertices } of facets) {
    const heights = vertices.map((v) => v[2]);
    const from = Math.max(0, Math.ceil(Math.min(...heights) / LAYER - 0.5));
    const to = Math.min(layers.length - 1, Math.floor(Math.max(...heights) / LAYER - 0.5));
    for (let n = from; n <= to; n += 1) {
      const z = (n + 0.5) * LAYER;
      const angles = vertices.flatMap((a, i) => {
        const b = vertices[(i + 1) % 3] ?? a;
        if (a[2] > z === b[2] > z) return [];
        const share = (z - a[2]) / (b[2] - a[2]);
        const angle = Math.atan2(a[1] + share * (b[1] - a[1]), a[0] + share * (b[0] - a[0]));
        return [((angle / (2 * Math.PI) + 1) % 1) * ANGLES];
      });
      const [low, high] = [Math.min(...angles), Math.max(...angles)];
      const [first, last] = high - low > ANGLES / 2 ? [high, low + ANGLES] : [low, high];
      for (let i = Math.ceil(first - 0.5); i < last - 0.5; i += 1) {
        (layers[n] ?? [])[i % ANGLES] = true;
      }
    }
  }
  return layers;
};

// What a printer without supports can't make of the lamp, by the limits in docs/MATH-SPEC.md, "The
// lamp". Sizes in mm around the middle of the wall, with half a mm for the cells of the mask.
export const printFaults = (facets: Facet[]): string[] => {
  const layers = printedLayers(facets);
  const faults = new Set<string>();
  for (const [n, layer] of layers.entries()) {
    const z = (n + 0.5) * LAYER;
    const mm = (2 * Math.PI * (30 + 0.85 * z)) / ANGLES;
    for (const { length } of stretches(layer, false)) {
      if (length * mm > 12.5) faults.add('an opening wider than 12 mm');
    }
    for (const { first, length } of stretches(layer, true)) {
      if (length * mm < 0.6) faults.add('a part thinner than two lines');
      if (n === 0 || length === ANGLES) continue;
      const rests = Array.from({ length }, (_angle, i) => i).filter(
        (i) => layers[n - 1]?.[(first + i) % ANGLES]
      );
      const [from, to] = [rests.at(0), rests.at(-1)];
      if (from === undefined || to === undefined) faults.add('a part that starts in mid-air');
      // Bambu Studio's limit for a cantilever.
      else if (Math.max(from, length - 1 - to) * mm > 3) faults.add('a shelf held at one end');
    }
  }
  return [...faults];
};

// Every number of an ASCII STL, facet by facet: the normal, then the three vertices.
export const asciiNumbers = (text: string): string[] =>
  [...text.matchAll(/^\s*(?:facet normal|vertex) (\S+) (\S+) (\S+)$/gm)].flatMap((m) => m.slice(1));

export interface EdgeReport {
  // undirected edges used by a number of facets other than 2
  nonManifold: number;
  // directed edges used more than once: two neighbours wound the same way
  sameDirection: number;
}

export const edgeReport = (facets: Facet[]): EdgeReport => {
  const undirected = new Map<string, number>();
  const directed = new Map<string, number>();
  for (const f of facets) {
    const keys = f.vertices.map(vertexKey);
    for (let i = 0; i < 3; i += 1) {
      const a = keys[i] ?? '';
      const b = keys[(i + 1) % 3] ?? '';
      const u = a < b ? `${a}|${b}` : `${b}|${a}`;
      undirected.set(u, (undirected.get(u) ?? 0) + 1);
      directed.set(`${a}>${b}`, (directed.get(`${a}>${b}`) ?? 0) + 1);
    }
  }
  let nonManifold = 0;
  for (const n of undirected.values()) if (n !== 2) nonManifold += 1;
  let sameDirection = 0;
  for (const n of directed.values()) if (n > 1) sameDirection += 1;
  return { nonManifold, sameDirection };
};

// Signed volume by the divergence theorem: the sum of signed tetrahedra from the origin.
export const signedVolume = (facets: Facet[]): number =>
  facets.reduce((sum, { vertices: [a, b, c] }) => sum + dot(a, cross(b, c)) / 6, 0);

// Right-hand-rule normal from the vertex order.
export const windingNormal = ({ vertices: [a, b, c] }: Facet): Vec => {
  const n = cross(minus(b, a), minus(c, a));
  const len = Math.hypot(...n);
  return [n[0] / len, n[1] / len, n[2] / len];
};

// processImage draws the upload into a canvas and reads it back with getImageData. This stub
// stands in for that canvas: getImageData returns the given RGBA pixels, so the test controls
// exactly what the sampler sees.
export type Rgba = [number, number, number, number];

export const withCanvasPixels = <T>(pixel: (x: number, y: number) => Rgba, run: () => T): T => {
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      drawImage: () => undefined,
      getImageData: (_x: number, _y: number, width: number, height: number) => {
        const data = new Uint8ClampedArray(width * height * 4);
        for (let i = 0; i < width * height; i += 1) {
          data.set(pixel(i % width, Math.floor(i / width)), i * 4);
        }
        return { width, height, data };
      },
    }),
  };
  const g = globalThis as { document?: unknown };
  const saved = g.document;
  g.document = { createElement: () => canvas };
  try {
    return run();
  } finally {
    g.document = saved;
  }
};

export const NO_IMAGE = {} as HTMLImageElement;
