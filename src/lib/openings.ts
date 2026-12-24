import type { CutoutMask } from './image-processor';
import { cutHeight, rowRadius, wallRadius } from './lamp-shape';

const LINE = 0.42; // mm, one printed line
const LAYER = 0.2; // mm

// The smallest part of the wall: two lines by two layers.
const MIN_WIDTH = 2 * LINE;
const MIN_HEIGHT = 2 * LAYER;

// mm that the end of a part may stick out past what is under it. Bambu Studio counts 3 mm as a cantilever.
const MAX_REACH = 1;
// mm on the table that an edge may move to save a bar: about the smallest detail the light can show.
const MAX_LOSS = 1.5;

const BAR_WIDTH = 1.2; // mm
// How far a bar may go sideways per mm of height. With the lean of the wall it stays under 45 degrees.
const BAR_LEAN = 0.25;
const MAX_OPENING = 12; // mm around the wall, what the print has to bridge
// Around the lamp. Where the wall is widest, 32 bars leave 11.3 mm between them.
const BAR_PLACES = 32;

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

const toCells = (mm: number, cell: number): number => Math.max(1, Math.round(mm / cell));

// The columns of a bar in one row. `middle` is an angle in columns.
const barColumns = (wall: Wall, row: number, middle: number): number[] => {
  const width = toCells(BAR_WIDTH, cellWidth(wall, row));
  const first = Math.round(middle - width / 2);
  return Array.from({ length: width }, (_col, i) => wrap(first + i, wall.columns));
};

const addBar = (wall: Wall, row: number, middle: number): void => {
  const cells = wall.holes[row];
  if (cells) {
    for (const col of barColumns(wall, row, middle)) cells[col] = false;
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
      if (needed) {
        for (let r = start; r < row; r++) addBar(wall, r, middle);
      }
      start = row + 1;
      needed = false;
    }
  }
};

// Cuts every solid cell that no piece of the smallest size covers.
const cutThinParts = (wall: Wall): void => {
  const { holes, columns, rows } = wall;
  const isKept = holes.map((cells) => cells.map(() => false));
  for (let row = 0; row < rows; row++) {
    const width = toCells(MIN_WIDTH, cellWidth(wall, row));
    const height = toCells(MIN_HEIGHT, heightAt(wall, row + 1) - heightAt(wall, row));
    const piece = Array.from({ length: height * width }, (_cell, i) => ({
      up: Math.floor(i / width),
      along: i % width,
    }));
    for (let col = 0; col < columns; col++) {
      if (piece.some(({ up, along }) => isHole(wall, row + up, col + along))) continue;
      for (const { up, along } of piece) (isKept[row + up] ?? [])[wrap(col + along, columns)] = true;
    }
  }
  wall.holes = isKept.map((cells) => cells.map((kept) => !kept));
};

// Cuts what the print can't hold in one row: the ends of a run that stick out too far past what is
// under it, or all of a run with nothing under it. Between two places where it rests, a run is a bridge.
const cutUnheld = (wall: Wall, row: number): void => {
  const cells = wall.holes[row] ?? [];
  const cell = cellWidth(wall, row);
  const reach = Math.floor(MAX_REACH / cell);
  for (const { first, length } of findRuns(cells, false)) {
    // All around the lamp it has no ends, and the opening under it gets bars for its width.
    if (length === wall.columns) continue;
    const isResting = Array.from({ length }, (_col, i) => !isHole(wall, row - 1, first + i));
    // At least a line wide, or all of a run that is narrower.
    const minRest = Math.min(length, toCells(LINE, cell));
    const rests = findRuns([false, ...isResting], true)
      .filter((rest) => rest.length >= minRest)
      .map((rest) => ({ start: rest.first - 1, end: rest.first - 1 + rest.length }));
    const start = (rests.at(0)?.start ?? Infinity) - reach;
    const end = (rests.at(-1)?.end ?? 0) + reach;
    for (let i = 0; i < length; i++) {
      if (i < start || i >= end) cells[wrap(first + i, wall.columns)] = true;
    }
  }
};

// The nearest solid cell that a bar under (row, col) can stand on.
const findFooting = (wall: Wall, row: number, col: number): { row: number; col: number } => {
  // The row right under it gets the bar, also where a cell there is solid: that was too narrow.
  for (let below = row - 2; below >= 0; below--) {
    const reach =
      (BAR_LEAN * (heightAt(wall, row) - heightAt(wall, below))) / cellWidth(wall, below);
    for (let aside = 0; aside <= reach; aside++) {
      if (!isHole(wall, below, col - aside)) return { row: below, col: col - aside };
      if (!isHole(wall, below, col + aside)) return { row: below, col: col + aside };
    }
  }
  return { row: -1, col };
};

// Row by row in the order they are printed, so what a part rests on is held already. What isn't held
// is cut: an edge that rises gently then starts a little higher, where it reaches across. A column that
// would lose too much gets a bar under the lowest cell it lost, and the rows from the bar's foot up are done
// again. Each bar fills the row under that cell, where too little was solid, so this ends.
const holdUp = (wall: Wall): void => {
  const { columns, rows } = wall;
  const uncut: Wall = { ...wall, holes: wall.holes.map((cells) => [...cells]) };
  const maxLoss = toCells(MAX_LOSS, rowRadius(1, rows) - rowRadius(0, rows));
  const isLost = (row: number, col: number): boolean =>
    isHole(wall, row, col) && !isHole(uncut, row, col);
  for (let row = 1; row < rows; row++) {
    wall.holes[row] = [...(uncut.holes[row] ?? [])];
    cutUnheld(wall, row);
    const losesTooMuch = Array.from({ length: columns }, (_cell, col) => {
      let lost = 0;
      while (lost <= maxLoss && row - lost >= 0 && isLost(row - lost, col)) lost += 1;
      return lost > maxLoss;
    });
    if (!losesTooMuch.includes(true)) {
      continue;
    }
    const { first, length } = findRuns(losesTooMuch, true)[0] ?? { first: 0, length: 1 };
    const col = first + Math.floor(length / 2);
    let top = row;
    while (isLost(top - 1, col)) top -= 1;
    const footing = findFooting(wall, top, col);
    const bottom = heightAt(wall, footing.row);
    const lean = (col - footing.col) / (heightAt(wall, top) - bottom);
    for (let r = footing.row + 1; r < top; r++) {
      const middle = footing.col + 0.5 + lean * (heightAt(wall, r) - bottom);
      addBar(uncut, r, middle);
      addBar(wall, r, middle);
    }
    row = Math.max(0, footing.row);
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

// The cells that are really cut: the dark ones, but for the bars, and what is too small or too little
// held to print.
export const findHoles = ({ data, columns, rows }: CutoutMask): boolean[][] => {
  const wall: Wall = { holes: data.map((cells) => [...cells]), columns, rows };
  cutThinParts(wall);
  holdUp(wall);
  // After the others, because those split openings, so fewer are too wide.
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
