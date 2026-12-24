import { processImage } from './lib/image-processor';
import type { ProcessingParams, CutoutMask } from './lib/image-processor';
import { explainNoOpenings, findHoles } from './lib/openings';
import { drawPreview } from './lib/preview';
import { downloadSTL, exportSTL, type StlFormat, type TeaLight } from './lib/stl-generator';
import { clamp } from './lib/utils';

const getElement = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing element: ${id}`);
  }
  return element as T;
};

const imageUpload = getElement<HTMLInputElement>('image-upload');
const downloadBtn = getElement<HTMLButtonElement>('download-btn');
const infoText = getElement<HTMLParagraphElement>('info-text');

const preview = getElement<HTMLElement>('preview');
const previewCanvas = getElement<HTMLCanvasElement>('preview-canvas');

const repeatInput = getElement<HTMLSelectElement>('repeat');
const thresholdInput = getElement<HTMLInputElement>('threshold');
const thresholdValue = getElement<HTMLSpanElement>('threshold-value');
const teaLightDiameterInput = getElement<HTMLInputElement>('tea-light-diameter');
const teaLightDepthInput = getElement<HTMLInputElement>('tea-light-depth');
const stlFormatInput = getElement<HTMLSelectElement>('stl-format');

const state = {
  image: null as HTMLImageElement | null,
  mask: null as CutoutMask | null,
  cropSize: 0,
  file: null as File | null,
};
let processingTimeout: number | null = null;

const cropImageToSquare = (image: HTMLImageElement): HTMLCanvasElement => {
  const size = Math.min(image.width, image.height);
  const offsetX = (image.width - size) / 2;
  const offsetY = (image.height - size) / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create square crop.');
  }
  ctx.drawImage(image, offsetX, offsetY, size, size, 0, 0, size, size);
  return canvas;
};

const loadImageFromSource = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.addEventListener('load', () => resolve(image));
    image.addEventListener('error', () => reject(new Error('Could not read the image file.')));
    image.src = src;
  });

const loadImageFromFile = async (file: File): Promise<HTMLImageElement> => {
  const objectUrl = URL.createObjectURL(file);
  try {
    return await loadImageFromSource(objectUrl);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
};

const loadImageFromCanvas = (canvas: HTMLCanvasElement): Promise<HTMLImageElement> =>
  loadImageFromSource(canvas.toDataURL('image/png'));

const setInfo = (message: string): void => {
  infoText.textContent = message;
};

// The lamp that Download writes. Without one there is no button and no preview.
const setMask = (mask: CutoutMask | null): void => {
  state.mask = mask;
  downloadBtn.classList.toggle('hidden', !mask);
  preview.classList.toggle('hidden', !mask);
};

const readNumberInput = (input: HTMLInputElement): number =>
  Number.isFinite(input.valueAsNumber)
    ? clamp(input.valueAsNumber, Number(input.min), Number(input.max))
    : Number(input.defaultValue);

const updateRangeLabels = (): void => {
  thresholdValue.textContent = thresholdInput.value;
};

const resetImageState = (): void => {
  state.image = null;
  state.cropSize = 0;
  state.file = null;
  setMask(null);
  if (processingTimeout !== null) {
    window.clearTimeout(processingTimeout);
    processingTimeout = null;
  }
};

const toStlFilename = (filename: string): string => {
  const trimmed = filename.trim();
  if (!trimmed) {
    return 'shadow-lamp.stl';
  }
  const lastDot = trimmed.lastIndexOf('.');
  const baseName = lastDot > 0 ? trimmed.slice(0, lastDot) : trimmed;
  if (!baseName) {
    return 'shadow-lamp.stl';
  }
  return `${baseName}.stl`;
};

const getProcessingParams = (): ProcessingParams => ({
  threshold: readNumberInput(thresholdInput),
  repeat: repeatInput.value === '4' ? 4 : 1,
});

const getTeaLight = (): TeaLight => ({
  diameter: readNumberInput(teaLightDiameterInput),
  depth: readNumberInput(teaLightDepthInput),
});

const getStlFormat = (): StlFormat => (stlFormatInput.value === 'ascii' ? 'ascii' : 'binary');

const runProcessing = (): void => {
  if (!state.image) {
    return;
  }

  try {
    const mask = processImage(state.image, getProcessingParams());
    const holes = findHoles(mask);
    const problem = explainNoOpenings(holes);
    if (problem === null) {
      drawPreview(previewCanvas, holes);
      setMask(mask);
    }
    setInfo(problem ?? 'Ready to download.');
  } catch (error) {
    console.error('Error processing image:', error);
    setInfo(error instanceof Error ? error.message : 'Error processing image. Please try again.');
  }
};

// The lamp from before the change goes at once, so Download can't write it.
const scheduleProcessing = (): void => {
  updateRangeLabels();
  if (!state.image) {
    return;
  }
  setMask(null);
  setInfo('Processing image...');
  if (processingTimeout !== null) {
    window.clearTimeout(processingTimeout);
  }
  processingTimeout = window.setTimeout(() => {
    processingTimeout = null;
    runProcessing();
  }, 150);
};

for (const input of [repeatInput, thresholdInput]) {
  input.addEventListener('input', scheduleProcessing);
}
updateRangeLabels();

imageUpload.addEventListener('change', async (event) => {
  const file = (event.currentTarget as HTMLInputElement).files?.[0];
  if (!file) {
    return;
  }

  resetImageState();
  setInfo('Loading image...');
  state.file = file;

  try {
    const image = await loadImageFromFile(file);
    const squareCanvas = cropImageToSquare(image);
    const squareImage = await loadImageFromCanvas(squareCanvas);
    // A newer upload took over while this one was loading.
    if (state.file !== file) {
      return;
    }
    state.cropSize = squareCanvas.width;
    state.image = squareImage;
    runProcessing();
  } catch (error) {
    if (state.file !== file) {
      return;
    }
    console.error('Error preparing image:', error);
    setInfo('Could not read or crop the image. Please try another file.');
  }
});

downloadBtn.addEventListener('click', () => {
  if (!state.mask) {
    return;
  }
  // The file gets the sizes the fields show.
  for (const input of [teaLightDiameterInput, teaLightDepthInput]) {
    input.value = String(readNumberInput(input));
  }
  try {
    const blob = exportSTL(state.mask, getTeaLight(), getStlFormat());
    const stlFilename = state.file ? toStlFilename(state.file.name) : 'shadow-lamp.stl';
    downloadSTL(blob, stlFilename);
    setInfo('Ready to download.');
  } catch (error) {
    console.error('Error building the STL:', error);
    setInfo(error instanceof Error ? error.message : 'Could not build the STL. Please try again.');
  }
});
