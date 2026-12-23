import { clamp } from './utils';

export interface CutoutMask {
  data: boolean[][];
  columns: number;
  rows: number;
}

export interface ProcessingParams {
  angularResolution: number;
  threshold: number;
}

// How far a sample is past each limit. Averaged as distances, samples that agree can't end up on the
// other side by rounding. `darkness` is weighted by alpha, so a transparent pixel adds no color to
// its neighbors (docs/MATH-SPEC.md, `sampleBilinear`).
interface Sample {
  darkness: number; // alpha * (threshold - luma): dark above 0
  opacity: number; // alpha - 128: visible from 0
}

const samplePixel = (
  data: Uint8ClampedArray,
  width: number,
  threshold: number,
  x: number,
  y: number
): Sample => {
  const i = (y * width + x) * 4;
  const r = data[i] ?? 0;
  const g = data[i + 1] ?? 0;
  const b = data[i + 2] ?? 0;
  const alpha = data[i + 3] ?? 255;
  // BT.709 luma, in whole numbers so that a gray's luma is exactly that gray.
  const gray = (2126 * r + 7152 * g + 722 * b) / 10000;
  return { darkness: alpha * (threshold - gray), opacity: alpha - 128 };
};

const sampleBilinear = (imageData: ImageData, threshold: number, x: number, y: number): Sample => {
  const { width, height, data } = imageData;
  const clampedX = clamp(x, 0, width - 1);
  const clampedY = clamp(y, 0, height - 1);
  const x0 = Math.floor(clampedX);
  const y0 = Math.floor(clampedY);
  const x1 = Math.min(x0 + 1, width - 1);
  const y1 = Math.min(y0 + 1, height - 1);
  const dx = clampedX - x0;
  const dy = clampedY - y0;

  const p00 = samplePixel(data, width, threshold, x0, y0);
  const p10 = samplePixel(data, width, threshold, x1, y0);
  const p01 = samplePixel(data, width, threshold, x0, y1);
  const p11 = samplePixel(data, width, threshold, x1, y1);

  const w00 = (1 - dx) * (1 - dy);
  const w10 = dx * (1 - dy);
  const w01 = (1 - dx) * dy;
  const w11 = dx * dy;

  return {
    darkness: p00.darkness * w00 + p10.darkness * w10 + p01.darkness * w01 + p11.darkness * w11,
    opacity: p00.opacity * w00 + p10.opacity * w10 + p01.opacity * w01 + p11.opacity * w11,
  };
};

const sampleSupersampled = (imageData: ImageData, threshold: number, x: number, y: number): Sample => {
  const spread = 0.35;
  const samples = [
    sampleBilinear(imageData, threshold, x, y),
    sampleBilinear(imageData, threshold, x - spread, y - spread),
    sampleBilinear(imageData, threshold, x + spread, y - spread),
    sampleBilinear(imageData, threshold, x - spread, y + spread),
    sampleBilinear(imageData, threshold, x + spread, y + spread),
  ];
  const total = samples.length;
  const sum = samples.reduce(
    (acc, sample) => {
      acc.darkness += sample.darkness;
      acc.opacity += sample.opacity;
      return acc;
    },
    { darkness: 0, opacity: 0 }
  );
  return {
    darkness: sum.darkness / total,
    opacity: sum.opacity / total,
  };
};

const isDark = ({ darkness, opacity }: Sample): boolean => opacity >= 0 && darkness > 0;

const hasPixel = (imageData: ImageData, threshold: number, dark: boolean): boolean => {
  for (let y = 0; y < imageData.height; y++) {
    for (let x = 0; x < imageData.width; x++) {
      if (isDark(samplePixel(imageData.data, imageData.width, threshold, x, y)) === dark) {
        return true;
      }
    }
  }
  return false;
};

const buildRadialMask = (
  imageData: ImageData,
  threshold: number,
  columns: number,
  rows: number
): boolean[][] => {
  const { width, height } = imageData;
  if (height === 0 || width === 0) {
    throw new Error('Image has no data.');
  }

  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  const maxRadius = Math.min(centerX, centerY);
  const angleStep = (2 * Math.PI) / columns;
  const rowDenominator = Math.max(rows - 1, 1);

  const mask: boolean[][] = Array.from({ length: rows }, () => Array.from({ length: columns }, () => false));

  for (let row = 0; row < rows; row++) {
    const rowData = mask[row];
    if (!rowData) {
      continue;
    }
    const radius = (maxRadius * (rows - 1 - row)) / rowDenominator;
    for (let col = 0; col < columns; col++) {
      const angle = (col + 0.5) * angleStep;
      const x = centerX + Math.cos(angle) * radius;
      const y = centerY + Math.sin(angle) * radius;
      rowData[col] = isDark(sampleSupersampled(imageData, threshold, x, y));
    }
  }

  return mask;
};

const getMaskResolution = (angularResolution: number): number => {
  const base = Math.max(angularResolution * 12, 240);
  return Math.min(720, Math.round(base));
};

export function processImage(image: HTMLImageElement, params: ProcessingParams): CutoutMask {
  if (!Number.isFinite(params.angularResolution) || !Number.isFinite(params.threshold)) {
    throw new Error('Processing parameters must be valid numbers.');
  }

  const angularResolution = Math.round(params.angularResolution);
  if (angularResolution < 3) {
    throw new Error('Angular resolution must be at least 3.');
  }

  const threshold = clamp(params.threshold, 0, 255);

  const maskResolution = getMaskResolution(angularResolution);
  const canvas = document.createElement('canvas');
  canvas.width = maskResolution;
  canvas.height = maskResolution;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to get canvas context.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

  if (imageData.width === 0 || imageData.height === 0) {
    throw new Error('Image has no data.');
  }

  const columns = maskResolution;
  const rows = maskResolution;
  const data = buildRadialMask(imageData, threshold, columns, rows);

  // Judged on the pixels: a blend can be dark where no pixel is, between white and a nearly visible
  // black.
  if (!hasPixel(imageData, threshold, true)) {
    throw new Error(
      'No visible pixel is darker than the threshold, so there is nothing to cut. Try raising the threshold, or use an image with a dark silhouette.'
    );
  }

  // Judged on the mask: the lamp uses only the disc inside the square image. Its first and last row
  // are always solid (`findHoles` in stl-generator.ts), so nothing dark there can cut.
  if (!data.slice(1, -1).some((row) => row.includes(true))) {
    throw new Error(
      'The dark parts are too small, or outside the circle that fits in the image, so there is nothing to cut. Make the drawing larger or move it toward the middle.'
    );
  }

  // Judged on the whole image: a disc that is all dark still makes a lamp, held by its pillars.
  if (!hasPixel(imageData, threshold, false)) {
    throw new Error(
      'Every pixel is darker than the threshold, so there is no silhouette. Try lowering the threshold, or use an image with a light background.'
    );
  }

  return {
    data,
    columns,
    rows,
  };
}
