import type { CutoutMask } from './image-processor';
import {
  LEAN,
  LIGHT_HEIGHT,
  RIM_TOP,
  WALL_THICKNESS,
  WIDEST_RADIUS,
  cutHeight,
  rowRadius,
  wallRadius,
} from './lamp-shape';
import { findHoles } from './openings';

// The body of the tea light in mm, without its flame.
export interface TeaLight {
  diameter: number;
  depth: number;
}

export type StlFormat = 'binary' | 'ascii';

interface Vector3 {
  x: number;
  y: number;
  z: number;
}

interface Triangle {
  vertices: [Vector3, Vector3, Vector3];
}

const addTriangle = (triangles: Triangle[], v1: Vector3, v2: Vector3, v3: Vector3): void => {
  triangles.push({ vertices: [v1, v2, v3] });
};

const addQuad = (
  triangles: Triangle[],
  v1: Vector3,
  v2: Vector3,
  v3: Vector3,
  v4: Vector3
): void => {
  addTriangle(triangles, v1, v2, v3);
  addTriangle(triangles, v1, v3, v4);
};

const normalizeZero = (value: number): number => {
  if (Object.is(value, -0)) {
    return 0;
  }
  return Math.abs(value) < 1e-10 ? 0 : value;
};

// E form. Nine significant digits give back the same float32, so both formats hold the same mesh.
const formatStlNumber = (value: number): string =>
  Math.fround(value).toExponential(8).toUpperCase();

const formatVector3 = ({ x, y, z }: Vector3): string =>
  `${formatStlNumber(x)} ${formatStlNumber(y)} ${formatStlNumber(z)}`;

const writeVector3 = (view: DataView, offset: number, v: Vector3): number => {
  view.setFloat32(offset, v.x, true);
  view.setFloat32(offset + 4, v.y, true);
  view.setFloat32(offset + 8, v.z, true);
  return offset + 12;
};

// A point of the lamp's profile: its distance from the axis and its height.
type ProfilePoint = [radius: number, height: number];

// From the face of the tea light to the middle of what shines, on an LED tea light with a plastic flame.
const LIGHT_BELOW_FACE = 7;
const POCKET_CLEARANCE = 1; // around the tea light
const TEA_LIGHT_GRIP = 4; // what stands out of the pocket, to take it out by
const LEDGE_WIDTH = 2.5;

// Half the wall, measured level instead of square to it.
const HALF_WALL = (WALL_THICKNESS / 2) * Math.hypot(1, LEAN);

// One side of the wall from the table up: the foot, the edges of the rows of openings, the widest point.
const wallProfile = (offset: number, rows: number): ProfilePoint[] => {
  const heights = [
    0,
    ...Array.from({ length: rows + 1 }, (_edge, row) => cutHeight(rowRadius(row, rows), offset)),
    RIM_TOP,
  ];
  return heights.map((height) => [wallRadius(height, offset), height]);
};

// The rest of the lamp, from the outside of the widest point to the inside of it: up the cone, over
// the edge of the pocket, down to the ledge that carries the tea light, and back.
const topProfile = (
  outer: ProfilePoint,
  inner: ProfilePoint,
  { diameter, depth }: TeaLight
): ProfilePoint[] => {
  const pocket = diameter / 2 + POCKET_CLEARANCE;
  const ledge = LIGHT_HEIGHT + LIGHT_BELOW_FACE;
  const edge = ledge + depth - TEA_LIGHT_GRIP;
  return [
    outer,
    [pocket + WALL_THICKNESS, ledge - 1],
    [pocket + WALL_THICKNESS, edge],
    [pocket, edge],
    [pocket, ledge],
    [pocket - LEDGE_WIDTH, ledge],
    [pocket - LEDGE_WIDTH, ledge - WALL_THICKNESS],
    inner,
  ];
};

const validateTeaLight = (teaLight: TeaLight): void => {
  if (Object.values(teaLight).some((value) => !Number.isFinite(value))) {
    throw new Error('The tea light sizes must be valid numbers.');
  }
  // The ledge needs an opening for the light, and the cone has to get narrower toward the pocket.
  const pocket = teaLight.diameter / 2 + POCKET_CLEARANCE;
  if (pocket <= LEDGE_WIDTH || pocket + WALL_THICKNESS >= WIDEST_RADIUS - HALF_WALL) {
    throw new Error('The tea light diameter does not fit the lamp.');
  }
  if (teaLight.depth <= TEA_LIGHT_GRIP) {
    throw new Error('The tea light is not deep enough to hold.');
  }
};

function generateGeometry(cutout: CutoutMask, teaLight: TeaLight): Triangle[] {
  const { columns, rows } = cutout;
  if (columns < 3 || rows < 3) {
    throw new Error('Cutout mask resolution must be at least 3x3.');
  }

  const triangles: Triangle[] = [];
  const holes = findHoles(cutout);
  const outer = wallProfile(HALF_WALL, rows);
  const inner = wallProfile(-HALF_WALL, rows);
  const topLevel = rows + 2;

  // Lines run up the wall at the edges of the columns; line `columns` is line 0 again.
  const pointAt = ([radius, height]: ProfilePoint = [0, 0], line: number): Vector3 => {
    const angle = ((line % columns) * 2 * Math.PI) / columns;
    return {
      x: normalizeZero(Math.cos(angle) * radius),
      y: normalizeZero(Math.sin(angle) * radius),
      z: height,
    };
  };

  // The surface between two points of the profile, over one column. The profile runs up the outside
  // and down the inside, so the surface faces out of the material.
  const addBand = (
    from: ProfilePoint | undefined,
    to: ProfilePoint | undefined,
    col: number
  ): void => {
    addQuad(
      triangles,
      pointAt(from, col),
      pointAt(from, col + 1),
      pointAt(to, col + 1),
      pointAt(to, col)
    );
  };

  // The wall in levels: 0 is the table, 1 to rows + 1 are the edges of the rows, the last one is the
  // widest point. Part `level` of a column lies above that level; the first and the last are solid.
  const isSolid = (level: number, col: number): boolean =>
    !(holes[level - 1]?.[(col + columns) % columns] ?? false);

  // Only the levels where an opening begins or ends on either side of a line get a vertex. Both sides
  // use all of them, so that each edge is shared by exactly two facets.
  const levelsOnLine = Array.from({ length: columns }, (_line, line) =>
    Array.from({ length: topLevel + 1 }, (_level, level) => level).filter(
      (level) =>
        level === 0 ||
        level === topLevel ||
        [line - 1, line].some((col) => isSolid(level - 1, col) !== isSolid(level, col))
    )
  );
  const levelsBetween = (line: number, low: number, high: number): number[] =>
    (levelsOnLine[line % columns] ?? []).filter((level) => level >= low && level <= high);

  // One side of the wall over one column, between the vertices on its two lines.
  const addWall = (profile: ProfilePoint[], low: number, high: number, a: number, b: number): void => {
    const [levelsA, levelsB] = [levelsBetween(a, low, high), levelsBetween(b, low, high)];
    let i = 0;
    let k = 0;
    while (i < levelsA.length - 1 || k < levelsB.length - 1) {
      const pointA = pointAt(profile[levelsA[i] ?? 0], a);
      const pointB = pointAt(profile[levelsB[k] ?? 0], b);
      if ((levelsA[i + 1] ?? Infinity) <= (levelsB[k + 1] ?? Infinity)) {
        i += 1;
        addTriangle(triangles, pointA, pointB, pointAt(profile[levelsA[i] ?? 0], a));
      } else {
        k += 1;
        addTriangle(triangles, pointA, pointB, pointAt(profile[levelsB[k] ?? 0], b));
      }
    }
  };

  // The sides of the openings along one line.
  const addSides = (line: number): void => {
    const levels = levelsBetween(line, 0, topLevel);
    for (const [i, low] of levels.slice(0, -1).entries()) {
      const high = levels[i + 1] ?? topLevel;
      const [before, after] = [isSolid(low, line - 1), isSolid(low, line)];
      if (before === after) {
        continue;
      }
      const outside = [pointAt(outer[low], line), pointAt(outer[high], line)] as const;
      const inside = [pointAt(inner[low], line), pointAt(inner[high], line)] as const;
      if (after) {
        addQuad(triangles, outside[0], outside[1], inside[1], inside[0]);
      } else {
        addQuad(triangles, outside[0], inside[0], inside[1], outside[1]);
      }
    }
  };

  const top = topProfile(outer[topLevel] ?? [0, 0], inner[topLevel] ?? [0, 0], teaLight);

  for (let col = 0; col < columns; col++) {
    let low = 0;
    for (let level = 1; level <= topLevel; level++) {
      const endsSolid = isSolid(level - 1, col);
      if (level < topLevel && endsSolid === isSolid(level, col)) {
        continue;
      }
      if (endsSolid) {
        addWall(outer, low, level, col, col + 1);
        addWall(inner, low, level, col + 1, col);
      }
      if (level < topLevel) {
        // The top or the bottom of an opening.
        if (endsSolid) addBand(outer[level], inner[level], col);
        else addBand(inner[level], outer[level], col);
      }
      low = level;
    }
    addSides(col);
    addBand(inner[0], outer[0], col);
    for (const [i, from] of top.slice(0, -1).entries()) addBand(from, top[i + 1], col);
  }

  return triangles;
}

function calculateNormal(v1: Vector3, v2: Vector3, v3: Vector3): Vector3 {
  const u = { x: v2.x - v1.x, y: v2.y - v1.y, z: v2.z - v1.z };
  const v = { x: v3.x - v1.x, y: v3.y - v1.y, z: v3.z - v1.z };

  const normal = {
    x: u.y * v.z - u.z * v.y,
    y: u.z * v.x - u.x * v.z,
    z: u.x * v.y - u.y * v.x,
  };

  const length = Math.sqrt(normal.x ** 2 + normal.y ** 2 + normal.z ** 2);
  if (length > 0) {
    normal.x /= length;
    normal.y /= length;
    normal.z /= length;
  }

  return normal;
}

// The 1989 STL spec asks for coordinates above zero, and the model stands on z = 0 around the z axis.
// The margin is far thinner than a printed layer, so the foot still prints on the bed if a slicer
// keeps the height.
const STL_MARGIN = 0.01;

const findLowestCorner = (triangles: Triangle[]): Vector3 => {
  const lowest = { x: Infinity, y: Infinity, z: Infinity };
  for (const { vertices } of triangles) {
    for (const { x, y, z } of vertices) {
      lowest.x = Math.min(lowest.x, x);
      lowest.y = Math.min(lowest.y, y);
      lowest.z = Math.min(lowest.z, z);
    }
  }
  return lowest;
};

// A facet as both formats write it: the normal, then the three vertices.
const toFacet = (
  { vertices: [v1, v2, v3] }: Triangle,
  lowest: Vector3
): [Vector3, Vector3, Vector3, Vector3] => {
  const move = ({ x, y, z }: Vector3): Vector3 => ({
    x: x - lowest.x + STL_MARGIN,
    y: y - lowest.y + STL_MARGIN,
    z: z - lowest.z + STL_MARGIN,
  });
  return [calculateNormal(v1, v2, v3), move(v1), move(v2), move(v3)];
};

function generateSTL(triangles: Triangle[]): ArrayBuffer {
  const triangleCount = triangles.length;
  const headerSize = 80;
  const countSize = 4;
  const triangleSize = 50; // 12 (normal) + 36 (vertices) + 2 (attribute)
  const bufferSize = headerSize + countSize + triangleCount * triangleSize;

  const buffer = new ArrayBuffer(bufferSize);
  const view = new DataView(buffer);

  const header = 'Binary STL generated by Shadecaster';
  const encoder = new TextEncoder();
  const headerBytes = encoder.encode(header);
  for (let i = 0; i < Math.min(headerBytes.length, 80); i++) {
    view.setUint8(i, headerBytes[i] ?? 0);
  }

  view.setUint32(80, triangleCount, true);

  let offset = 84;
  const lowest = findLowestCorner(triangles);
  for (const triangle of triangles) {
    for (const vector of toFacet(triangle, lowest)) {
      offset = writeVector3(view, offset, vector);
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  }

  return buffer;
}

// Returned in parts: the largest masks need more text than one string can hold.
function generateAsciiSTL(triangles: Triangle[]): string[] {
  const parts: string[] = ['solid shadecaster\n'];
  const lowest = findLowestCorner(triangles);

  for (const triangle of triangles) {
    const [normal, v1, v2, v3] = toFacet(triangle, lowest);
    parts.push(`  facet normal ${formatVector3(normal)}
    outer loop
      vertex ${formatVector3(v1)}
      vertex ${formatVector3(v2)}
      vertex ${formatVector3(v3)}
    endloop
  endfacet
`);
  }

  parts.push('endsolid shadecaster\n');
  return parts;
}

export function exportSTL(
  cutout: CutoutMask,
  teaLight: TeaLight,
  format: StlFormat = 'binary'
): Blob {
  validateTeaLight(teaLight);
  const triangles = generateGeometry(cutout, teaLight);
  if (format === 'ascii') {
    return new Blob(generateAsciiSTL(triangles), { type: 'application/sla' });
  }
  const stlBuffer = generateSTL(triangles);
  return new Blob([stlBuffer], { type: 'application/sla' });
}

export function downloadSTL(blob: Blob, filename: string = 'shadow-lamp.stl'): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
