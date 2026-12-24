import { PICTURE_RADIUS, rowRadius } from './lamp-shape';
import { clamp } from './utils';

// The lit ring of the table in polar cells: rows from the lamp outward, columns counterclockwise from
// the right, seen from above. True where the picture is dark, so where the wall is cut.
export interface CutoutMask {
  data: boolean[][];
  columns: number;
  rows: number;
}

// Once: the picture fills the circle around the lamp. Four times: a small one on each side of it.
export type Repeat = 1 | 4;

export interface ProcessingParams {
  threshold: number;
  repeat: Repeat;
}

// Cells of 0.5 mm outward and at most 0.8 mm around, on the table: under the 1 to 2 mm that a tea
// light can show at best.
export const MASK_COLUMNS = 960;
export const MASK_ROWS = 175;

// 0.2 mm on the table when the picture is used once.
export const PICTURE_PIXELS = 1200;

// How far each pixel is past each limit. Averaged as distances, pixels that agree can't end up on the
// other side by rounding. `darkness` is weighted by alpha, so a transparent pixel adds no color to
// its neighbors (docs/MATH-SPEC.md, `readPicture`).
interface Picture {
  size: number;
  darkness: Float64Array; // alpha * (threshold - luma): dark above 0
  opacity: Float64Array; // alpha - 128: visible from 0
}

const isDark = (darkness: number, opacity: number): boolean => opacity >= 0 && darkness > 0;

const readPicture = ({ data, width }: ImageData, threshold: number): Picture => {
  const darkness = new Float64Array(data.length / 4);
  const opacity = new Float64Array(data.length / 4);
  for (let i = 0; i < darkness.length; i++) {
    const r = data[i * 4] ?? 0;
    const g = data[i * 4 + 1] ?? 0;
    const b = data[i * 4 + 2] ?? 0;
    const alpha = data[i * 4 + 3] ?? 0;
    // BT.709 luma, in whole numbers so that a gray's luma is exactly that gray.
    const luma = (2126 * r + 7152 * g + 722 * b) / 10000;
    darkness[i] = alpha * (threshold - luma);
    opacity[i] = alpha - 128;
  }
  return { size: width, darkness, opacity };
};

// Where the picture lies on the table, as fractions of PICTURE_RADIUS: how far its middle is from the
// lamp's axis, and half its width. The four are the largest squares that fit between the diagonals and
// inside the circle.
const PLACEMENT: Record<Repeat, { distance: number; half: number }> = {
  1: { distance: 0, half: 1 },
  4: { distance: 2 / Math.sqrt(10), half: 1 / Math.sqrt(10) },
};

// The pixel that belongs at a place on the table, or -1 beside the picture. The table is seen from
// above, as the picture is: x to the right, y up. A repeated picture has its feet outward.
const pixelAt = (radius: number, angle: number, repeat: Repeat, size: number): number => {
  const { distance, half } = PLACEMENT[repeat];
  const turn = (2 * Math.PI) / repeat;
  const toFront = angle - turn * Math.round((angle + Math.PI / 2) / turn);
  const x = (radius * Math.cos(toFront)) / PICTURE_RADIUS / half;
  const y = ((radius * Math.sin(toFront)) / PICTURE_RADIUS + distance) / half;
  if (Math.abs(x) > 1 || Math.abs(y) > 1) {
    return -1;
  }
  const column = Math.min(size - 1, Math.floor(((x + 1) / 2) * size));
  const row = Math.min(size - 1, Math.floor(((1 - y) / 2) * size));
  return row * size + column;
};

// The average of the picture over one cell, from points no more than a pixel apart.
const isCellDark = (picture: Picture, repeat: Repeat, row: number, col: number): boolean => {
  const { size, darkness, opacity } = picture;
  const pixel = (2 * PICTURE_RADIUS * PLACEMENT[repeat].half) / size;
  const inner = rowRadius(row, MASK_ROWS);
  const depth = rowRadius(row + 1, MASK_ROWS) - inner;
  const step = (2 * Math.PI) / MASK_COLUMNS;
  const outward = Math.ceil(depth / pixel);
  const around = Math.ceil(((inner + depth) * step) / pixel);
  let darknessSum = 0;
  let opacitySum = 0;
  for (let i = 0; i < outward; i++) {
    const radius = inner + (depth * (i + 0.5)) / outward;
    for (let k = 0; k < around; k++) {
      const at = pixelAt(radius, (col + (k + 0.5) / around) * step, repeat, size);
      darknessSum += darkness[at] ?? 0;
      opacitySum += opacity[at] ?? -128;
    }
  }
  return isDark(darknessSum, opacitySum);
};

const hasPixel = ({ darkness, opacity }: Picture, dark: boolean): boolean =>
  darkness.some((value, i) => isDark(value, opacity[i] ?? 0) === dark);

export function processImage(image: HTMLImageElement, params: ProcessingParams): CutoutMask {
  if (!Number.isFinite(params.threshold)) {
    throw new Error('Processing parameters must be valid numbers.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = PICTURE_PIXELS;
  canvas.height = PICTURE_PIXELS;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to get canvas context.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const picture = readPicture(imageData, clamp(params.threshold, 0, 255));

  // Judged on the pixels: an average can be dark where no pixel is, between white and a nearly visible
  // black.
  if (!hasPixel(picture, true)) {
    throw new Error(
      'No visible pixel is darker than the threshold, so there is nothing to cut. Try raising the threshold, or use an image with a dark silhouette.'
    );
  }

  // Judged on the whole image: a picture that is dark all over the lit ring still makes a lamp, held by
  // its bars.
  if (!hasPixel(picture, false)) {
    throw new Error(
      'Every pixel is darker than the threshold, so there is no silhouette. Try lowering the threshold, or use an image with a light background.'
    );
  }

  // Each copy gets the same columns, so one is enough.
  const columns = MASK_COLUMNS / params.repeat;
  const data = Array.from({ length: MASK_ROWS }, (_row, row) => {
    const once = Array.from({ length: columns }, (_col, col) =>
      isCellDark(picture, params.repeat, row, col)
    );
    return Array.from({ length: params.repeat }, () => once).flat();
  });

  return { data, columns: MASK_COLUMNS, rows: MASK_ROWS };
}
