import { DARK_RADIUS, FOOT_RADIUS, PICTURE_RADIUS, WIDEST_RADIUS, rowRadius } from './lamp-shape';

const LIGHT = [255, 214, 140];
const DARK = [24, 24, 28];
const LAMP = [120, 120, 124];

// The table from above, as the lamp lights it: each opening sends its light to the place its row and
// column stand for (docs/MATH-SPEC.md, "The lamp"). Without the blur of a real light.
export const drawPreview = (canvas: HTMLCanvasElement, holes: boolean[][]): void => {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }
  const size = canvas.width;
  const image = ctx.createImageData(size, size);
  const mm = (2 * PICTURE_RADIUS) / size;
  const ring = rowRadius(1, holes.length) - DARK_RADIUS;
  for (let i = 0; i < size * size; i++) {
    const x = ((i % size) + 0.5) * mm - PICTURE_RADIUS;
    const y = PICTURE_RADIUS - (Math.floor(i / size) + 0.5) * mm;
    const radius = Math.hypot(x, y);
    const cells = holes[Math.floor((radius - DARK_RADIUS) / ring)] ?? [];
    const turn = (Math.atan2(y, x) / (2 * Math.PI) + 1) % 1;
    const color = cells[Math.floor(turn * cells.length)] ? LIGHT : DARK;
    image.data.set([...(radius < FOOT_RADIUS ? LAMP : color), 255], i * 4);
  }
  ctx.putImageData(image, 0, 0);

  ctx.beginPath();
  ctx.arc(size / 2, size / 2, WIDEST_RADIUS / mm, 0, 2 * Math.PI);
  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = `rgb(${LAMP.join(' ')})`;
  ctx.lineWidth = 2;
  ctx.stroke();
};
