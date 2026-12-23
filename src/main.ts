import { processImage } from './lib/image-processor';
import type { ProcessingParams, CutoutMask } from './lib/image-processor';
import {
  downloadSTL,
  explainNoOpenings,
  exportSTL,
  type GeometryParams,
  type StlFormat,
} from './lib/stl-generator';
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

const domeDiameterInput = getElement<HTMLInputElement>('dome-diameter');
const domeHeightInput = getElement<HTMLInputElement>('dome-height');
const teaLightDiameterInput = getElement<HTMLInputElement>('tea-light-diameter');
const teaLightDepthInput = getElement<HTMLInputElement>('tea-light-depth');
const wallThicknessInput = getElement<HTMLInputElement>('wall-thickness');
const wallHeightInput = getElement<HTMLInputElement>('wall-height');
const angularResolutionInput = getElement<HTMLInputElement>('angular-resolution');
const thresholdInput = getElement<HTMLInputElement>('threshold');
const stlFormatInput = getElement<HTMLSelectElement>('stl-format');
const angularValue = getElement<HTMLSpanElement>('angular-value');
const thresholdValue = getElement<HTMLSpanElement>('threshold-value');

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

const setDownloadVisible = (visible: boolean): void => {
  downloadBtn.classList.toggle('hidden', !visible);
};

// Only reads: the field may hold a number that is still being typed.
const readNumberInput = (input: HTMLInputElement): number =>
  Number.isFinite(input.valueAsNumber)
    ? clamp(input.valueAsNumber, Number(input.min), Number(input.max))
    : Number(input.defaultValue);

const updateRangeLabels = (): void => {
  angularValue.textContent = `${angularResolutionInput.value} angles`;
  thresholdValue.textContent = thresholdInput.value;
};

const resetImageState = (): void => {
  state.image = null;
  state.mask = null;
  state.cropSize = 0;
  state.file = null;
  setDownloadVisible(false);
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

const getProcessingParams = (): ProcessingParams => {
  const angularResolution = readNumberInput(angularResolutionInput);
  const threshold = readNumberInput(thresholdInput);
  updateRangeLabels();
  return { angularResolution, threshold };
};

const getGeometryParams = (): GeometryParams => ({
  domeDiameter: readNumberInput(domeDiameterInput),
  domeHeight: readNumberInput(domeHeightInput),
  ledMountDiameter: readNumberInput(teaLightDiameterInput),
  ledMountHeight: readNumberInput(teaLightDepthInput),
  wallThickness: readNumberInput(wallThicknessInput),
  wallHeight: readNumberInput(wallHeightInput),
  pillarCount: readNumberInput(angularResolutionInput),
});

const getStlFormat = (): StlFormat => (stlFormatInput.value === 'ascii' ? 'ascii' : 'binary');

// Decides for the button and for the file. False means: no lamp to write.
const offerDownload = (message: string): boolean => {
  if (!state.mask) {
    return false;
  }
  const problem = explainNoOpenings(state.mask, getGeometryParams());
  setDownloadVisible(problem === null);
  setInfo(problem ?? message);
  return problem === null;
};

const runProcessing = (successMessage: string): void => {
  if (!state.image) {
    return;
  }

  try {
    const params = getProcessingParams();
    state.mask = processImage(state.image, params);
    offerDownload(successMessage);
  } catch (error) {
    console.error('Error processing image:', error);
    state.mask = null;
    setDownloadVisible(false);
    const message =
      error instanceof Error ? error.message : 'Error processing image. Please try again.';
    setInfo(message);
  }
};

const processImageImmediately = (startMessage: string, successMessage: string): void => {
  if (!state.image) {
    return;
  }
  setDownloadVisible(false);
  setInfo(startMessage);
  runProcessing(successMessage);
};

const scheduleProcessing = (startMessage: string, successMessage: string): void => {
  if (!state.image) {
    return;
  }
  setDownloadVisible(false);
  setInfo(startMessage);
  if (processingTimeout !== null) {
    window.clearTimeout(processingTimeout);
  }
  processingTimeout = window.setTimeout(() => {
    processingTimeout = null;
    runProcessing(successMessage);
  }, 150);
};

const handleRangeInput = (): void => {
  updateRangeLabels();
  scheduleProcessing('Processing image...', 'Ready to download.');
};

angularResolutionInput.addEventListener('input', handleRangeInput);
thresholdInput.addEventListener('input', handleRangeInput);
updateRangeLabels();

// A new size can close the last opening, or make room for one.
const checkSizes = (): void => {
  if (processingTimeout === null) {
    offerDownload('Ready to download.');
  }
};

for (const input of [
  domeDiameterInput,
  domeHeightInput,
  teaLightDiameterInput,
  teaLightDepthInput,
  wallThicknessInput,
  wallHeightInput,
]) {
  // Comes when the number is finished, so it can be limited.
  input.addEventListener('change', () => {
    input.value = String(readNumberInput(input));
    checkSizes();
  });
  // No `change` comes when the old number is typed back. This one only checks, because it also comes
  // when the window loses focus in the middle of typing.
  input.addEventListener('blur', checkSizes);
}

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
    processImageImmediately('Processing image...', 'Ready to download.');
  } catch (error) {
    if (state.file !== file) {
      return;
    }
    console.error('Error preparing image:', error);
    setInfo('Could not read or crop the image. Please try another file.');
  }
});

downloadBtn.addEventListener('click', () => {
  if (!offerDownload('Ready to download.') || !state.mask) {
    return;
  }
  try {
    const blob = exportSTL(state.mask, getGeometryParams(), getStlFormat());
    const stlFilename = state.file ? toStlFilename(state.file.name) : 'shadow-lamp.stl';
    downloadSTL(blob, stlFilename);
  } catch (error) {
    console.error('Error building the STL:', error);
    setInfo(error instanceof Error ? error.message : 'Could not build the STL. Please try again.');
  }
});
