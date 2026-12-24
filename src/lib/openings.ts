import type { CutoutMask } from './image-processor';
import { cutHeight, rowRadius, wallRadius } from './lamp-shape';

const BAR_WIDTH = 1.2; // mm, three lines of a 0.4 mm nozzle
const MAX_OPENING = 12; // mm around the wall, what the print has to bridge
// Around the lamp. Where the wall is widest, 32 bars leave 11.3 mm between them.
const BAR_PLACES = 32;
// mm2: a loose part smaller than a bar is wide is cut away instead of held.
const MIN_PART = BAR_WIDTH ** 2;
// mm of height: a part that starts in mid-air and joins the wall within two printed layers holds.
const MAX_DIP = 0.4;
// mm of height that a bar runs on beside a part that is narrower than the bar.
const BAR_OVERLAP = 1.5;
// How far a bar may go sideways per mm of height. With the lean of the wall it stays under 45 degrees.
const BAR_LEAN = 0.25;

// The openings while bars are added. Row 0 is the lowest, so rows run in the order they are printed.
interface Wall {
  holes: boolean[][];
  columns: number;
  rows: number;
}

const heightAt = ({ rows }: Wall, row: number): number => cutHeight(rowRadius(row, rows));

const cellWidth = (wall: Wall, row: number): number =>
  (2 * Math.PI * wallRadius(heightAt(wall, row + 0.5))) / wall.columns;

const wrap = (col: number, columns: number): number => ((col % columns) + columns) % columns;

const isHole = ({ holes, columns }: Wall, row: number, col: number): boolean =>
  holes[row]?.[wrap(col, columns)] ?? false;

// The columns of a bar in one row. `middle` is an angle in columns.
const barColumns = (wall: Wall, row: number, middle: number): number[] => {
  const width = Math.max(1, Math.round(BAR_WIDTH / cellWidth(wall, row)));
  const first = Math.round(middle - width / 2);
  return Array.from({ length: width }, (_col, i) => wrap(first + i, wall.columns));
};

const addBar = (wall: Wall, fromRow: number, toRow: number, middle: number): void => {
  for (let row = fromRow; row < toRow; row++) {
    const cells = wall.holes[row];
    if (cells) {
      for (const col of barColumns(wall, row, middle)) cells[col] = false;
    }
  }
};

// Neighboring cells in one row that are all cut, or all solid.
interface Run {
  first: number;
  length: number;
}

const findRuns = (cells: boolean[], cut: boolean): Run[] => {
  const start = cells.indexOf(!cut);
  if (start < 0) {
    return [{ first: 0, length: cells.length }];
  }
  const runs: Run[] = [];
  let length = 0;
  for (let i = 1; i <= cells.length; i++) {
    const col = (start + i) % cells.length;
    if (cells[col] === cut) {
      length += 1;
    } else if (length > 0) {
      runs.push({ first: wrap(col - length, cells.length), length });
      length = 0;
    }
  }
  return runs;
};

// Bars at fixed places around the lamp, each through every opening that is too wide where it crosses.
const barWideOpenings = (wall: Wall): void => {
  const { holes, columns, rows } = wall;
  const tooWide = holes.map((cells, row) => {
    const wide = cells.map(() => false);
    for (const { first, length } of findRuns(cells, true)) {
      if (length * cellWidth(wall, row) > MAX_OPENING) {
        for (let i = 0; i < length; i++) wide[(first + i) % columns] = true;
      }
    }
    return wide;
  });
  for (let place = 0; place < BAR_PLACES; place++) {
    const middle = ((place + 0.5) * columns) / BAR_PLACES;
    const crosses = (cells: boolean[][], row: number): boolean =>
      row < rows && barColumns(wall, row, middle).some((col) => cells[row]?.[col]);
    let start = 0;
    let needed = false;
    for (let row = 0; row <= rows; row++) {
      if (crosses(holes, row)) {
        needed ||= crosses(tooWide, row);
        continue;
      }
      if (needed) addBar(wall, start, row, middle);
      start = row + 1;
      needed = false;
    }
  }
};

// The solid cells from `row` up to `top` mm that hang together with a run in that row. Cells that meet at
// a corner count as joined: `separateTouchingHoles` closes the cell under that corner.
const joinedCells = function* (
  wall: Wall,
  row: number,
  { first, length }: Run,
  top: number
): Generator<[row: number, col: number]> {
  const seen = new Set<number>();
  const open: [number, number][] = [];
  const visit = (r: number, c: number): void => {
    const col = wrap(c, wall.columns);
    const key = r * wall.columns + col;
    if (r < row || r >= wall.rows || heightAt(wall, r) > top || isHole(wall, r, col)) return;
    if (!seen.has(key)) {
      seen.add(key);
      open.push([r, col]);
    }
  };
  for (let i = 0; i < length; i++) visit(row, first + i);
  for (let cell = open.pop(); cell; cell = open.pop()) {
    yield cell;
    for (const r of [cell[0] - 1, cell[0], cell[0] + 1]) {
      for (const col of [cell[1] - 1, cell[1], cell[1] + 1]) visit(r, col);
    }
  }
};

const isOnWall = (wall: Wall, row: number, col: number): boolean =>
  [col - 1, col, col + 1].some((below) => !isHole(wall, row - 1, below));

// Whether a solid run rests on the wall below it, by itself or through what it joins within MAX_DIP.
const restsOnWall = (wall: Wall, row: number, run: Run): boolean => {
  for (const [r, col] of joinedCells(wall, row, run, heightAt(wall, row) + MAX_DIP)) {
    if (r === row && isOnWall(wall, row, col)) return true;
  }
  return false;
};

// Cuts the part that begins with this run away if it is a speck. A part that goes on below the run is
// already held, and one that reaches the top hangs on the rim.
const cutSpeck = (wall: Wall, row: number, run: Run): boolean => {
  const part: [number, number][] = [];
  let area = 0;
  for (const [r, col] of joinedCells(wall, row, run, Infinity)) {
    part.push([r, col]);
    area += cellWidth(wall, r) * (heightAt(wall, r + 1) - heightAt(wall, r));
    const isHeld = r === wall.rows - 1 || (r === row && isOnWall(wall, row, col));
    if (area > MIN_PART || isHeld) return false;
  }
  for (const [r, col] of part) (wall.holes[r] ?? [])[col] = true;
  return true;
};

// The nearest solid cell below that a bar from (row, col) can stand on.
const findFooting = (wall: Wall, row: number, col: number): { row: number; col: number } => {
  for (let below = row - 1; below >= 0; below--) {
    const reach =
      (BAR_LEAN * (heightAt(wall, row) - heightAt(wall, below))) / cellWidth(wall, below);
    for (let aside = 0; aside <= reach; aside++) {
      if (!isHole(wall, below, col - aside)) return { row: below, col: col - aside };
      if (!isHole(wall, below, col + aside)) return { row: below, col: col + aside };
    }
  }
  return { row: -1, col };
};

const isNarrowerThanBar = (wall: Wall, row: number, col: number): boolean => {
  const width = Math.round(BAR_WIDTH / cellWidth(wall, row));
  let solid = 0;
  for (const side of [-1, 1]) {
    for (let i = side < 0 ? 0 : 1; i < width && !isHole(wall, row, col + side * i); i++) solid += 1;
  }
  return solid < width;
};

// A bar from the wall below to every part that would start in mid-air. The rows under it are finished
// by then, so in the end every part stands on the foot.
const barFloatingParts = (wall: Wall): void => {
  for (let row = 1; row < wall.rows; row++) {
    for (const run of findRuns(wall.holes[row] ?? [], false)) {
      if (restsOnWall(wall, row, run) || cutSpeck(wall, row, run)) {
        continue;
      }
      const col = run.first + Math.floor(run.length / 2);
      const footing = findFooting(wall, row, col);
      const bottom = heightAt(wall, footing.row);
      const height = heightAt(wall, row);
      for (let r = footing.row + 1; r < row; r++) {
        const share = (heightAt(wall, r) - bottom) / (height - bottom);
        addBar(wall, r, r + 1, footing.col + share * (col - footing.col) + 0.5);
      }
      for (let r = row; r < wall.rows && heightAt(wall, r) < height + BAR_OVERLAP; r++) {
        if (!isNarrowerThanBar(wall, r, col)) break;
        addBar(wall, r, r + 1, col + 0.5);
      }
    }
  }
};

// Holes that touch only at a corner would leave an edge with four facets there, so the lower one gives
// up its cell. The cell above that one is solid, so closing it makes no new corner with the row above,
// and one pass from the top is enough.
const separateTouchingHoles = (wall: Wall): void => {
  for (let row = wall.rows - 2; row >= 0; row--) {
    for (let col = 0; col < wall.columns; col++) {
      const touches = [col - 1, col + 1].some(
        (beside) => isHole(wall, row + 1, beside) && !isHole(wall, row, beside)
      );
      const cells = wall.holes[row];
      if (cells?.[col] && !isHole(wall, row + 1, col) && touches) {
        cells[col] = false;
      }
    }
  }
};

// The cells that are really cut: dark in the mask and not needed to hold the lamp together, or in a
// speck that is too small to hold.
export const findHoles = ({ data, columns, rows }: CutoutMask): boolean[][] => {
  const wall: Wall = { holes: data.map((cells) => [...cells]), columns, rows };
  // First, because these short bars split openings, so fewer are too wide.
  barFloatingParts(wall);
  barWideOpenings(wall);
  separateTouchingHoles(wall);
  return wall.holes;
};

// Why there is no lamp to print, or null when the wall has an opening. `exportSTL` doesn't ask: a
// solid wall is a valid mesh.
export const explainNoOpenings = (holes: boolean[][]): string | null =>
  holes.some((cells) => cells.includes(true))
    ? null
    : 'The dark parts are too small, or lie where the lamp throws no light, so there is nothing to cut. Make the drawing larger, or move it out of the middle and the corners.';
