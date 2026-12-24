import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

type Box = [color: string, x: number, y: number, width: number, height: number];

const uploadBoxes = async (page: Page, size: number, boxes: Box[]): Promise<void> => {
  const png = await page.evaluate(
    ([side, list]) => {
      const canvas = document.createElement('canvas');
      canvas.width = side;
      canvas.height = side;
      const ctx = canvas.getContext('2d');
      for (const [color, ...box] of list) {
        if (ctx) ctx.fillStyle = color;
        ctx?.fillRect(...box);
      }
      return canvas.toDataURL('image/png').split(',')[1] ?? '';
    },
    [size, boxes] as const
  );
  await page.locator('#image-upload').setInputFiles({
    name: 'square.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  });
};

// Holds every upload back until the test lets it load, so the test decides which one finishes last.
// The returned function waits until the page is done with what it let load.
const holdUploads = async (page: Page): Promise<(upload: number) => Promise<void>> => {
  await page.addInitScript(() => {
    const RealImage = window.Image;
    const setSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')?.set;
    const held: (() => void)[] = [];
    let loading = 0;
    const load = (image: HTMLImageElement, url: string): void => {
      loading += 1;
      for (const type of ['load', 'error']) image.addEventListener(type, () => (loading -= 1));
      setSrc?.call(image, url);
    };
    const HeldImage = function (): HTMLImageElement {
      const image = new RealImage();
      Object.defineProperty(image, 'src', {
        set: (url: string) => {
          if (url.startsWith('blob:')) held.push(() => load(image, url));
          else load(image, url);
        },
      });
      return image;
    };
    Object.assign(window, {
      Image: HeldImage,
      letLoad: (upload: number) => held[upload]?.(),
      isIdle: () => loading === 0,
    });
  });
  return async (upload) => {
    await page.evaluate(`letLoad(${upload})`);
    await page.waitForFunction('isIdle()');
  };
};

// Whether the preview shows light at a place on the table: mm from the lamp's middle, y up.
const isLitInPreview = (page: Page, x: number, y: number): Promise<boolean> =>
  page.locator('#preview-canvas').evaluate(
    (element, [right, up]) => {
      const canvas = element as HTMLCanvasElement;
      const scale = canvas.width / 240;
      const at = [(120 + right) * scale, (120 - up) * scale] as const;
      const [red = 0] = canvas.getContext('2d')?.getImageData(...at, 1, 1).data ?? [];
      return red > 200;
    },
    [x, y] as const
  );

test.describe('Shadow Lamp Generator', () => {
  test('should load the page and display core UI elements', async ({ page }) => {
    await page.goto('./');

    // Page loads with correct content
    await expect(page.locator('text=Shadecaster')).toBeVisible();
    await expect(page.locator('text=Shadow lamp STL generator')).toBeVisible();
    await expect(page.locator('text=never a wax candle')).toBeVisible();

    // The download button and the preview stay hidden until an STL is ready
    await expect(page.locator('#image-upload')).toBeAttached();
    await expect(page.locator('#download-btn')).toBeHidden();
    await expect(page.locator('#preview')).toBeHidden();

    // Control inputs exist with correct defaults
    await expect(page.locator('#repeat')).toHaveValue('1');
    await expect(page.locator('#threshold')).toHaveValue('128');
    await expect(page.locator('#tea-light-diameter')).toHaveValue('38');
    await expect(page.locator('#tea-light-depth')).toHaveValue('16');
  });

  test('should update control value displays', async ({ page }) => {
    await page.goto('./');
    await page.locator('#threshold').fill('200');
    await expect(page.locator('#threshold-value')).toContainText('200');
  });

  test('leaves a size as it is typed, limits it on Download, and writes the lamp with it, also after a failure', async ({ page }) => {
    await page.goto('./');
    const depth = page.locator('#tea-light-depth');
    await depth.fill('99');
    await depth.blur();
    await uploadBoxes(page, 240, [['#000000', 30, 110, 20, 20]]);
    await expect(page.locator('#info-text')).toHaveText('Ready to download.');
    await expect(depth).toHaveValue('99');

    await page.evaluate(() => {
      const { createObjectURL } = URL;
      URL.createObjectURL = () => {
        URL.createObjectURL = createObjectURL;
        throw new Error('No room for the file.');
      };
    });
    await page.locator('#download-btn').click();
    await expect(page.locator('#info-text')).toHaveText('No room for the file.');

    const download = page.waitForEvent('download');
    await page.locator('#download-btn').click();
    await expect(depth).toHaveValue('25');
    expect((await download).suggestedFilename()).toBe('square.stl');
    await expect(page.locator('#info-text')).toHaveText('Ready to download.');

    // The ledge is at 92 mm, and 4 mm of the tea light stands out.
    const file = await readFile(await (await download).path());
    let height = 0;
    for (let facet = 84; facet < file.length; facet += 50) {
      height = Math.max(height, file.readFloatLE(facet + 20));
    }
    expect(height).toBeCloseTo(92 + 25 - 4, 1);
  });

  test('only the latest upload counts, however late an earlier one finishes', async ({ page }) => {
    const letLoad = await holdUploads(page);
    await page.goto('./');
    await page.locator('#image-upload').setInputFiles({
      name: 'broken.png',
      mimeType: 'image/png',
      buffer: Buffer.from('not a picture'),
    });
    await uploadBoxes(page, 240, [['#000000', 30, 110, 20, 20]]);
    await uploadBoxes(page, 240, [['#ffffff', 0, 0, 240, 240]]);

    // The latest first, then the lamp, then the broken one.
    for (const upload of [2, 1, 0]) {
      await letLoad(upload);
      await expect(page.locator('#info-text')).toHaveText(/^No visible pixel is darker/);
      await expect(page.locator('#download-btn')).toBeHidden();
    }
  });

  test('the preview shows the light where the lamp throws it, once and four times', async ({ page }) => {
    await page.goto('./');
    // 1 pixel is 1 mm: 60 to 80 mm to the right and 40 to 60 mm up from the middle.
    await uploadBoxes(page, 240, [['#ffffff', 0, 0, 240, 240], ['#000000', 180, 60, 20, 20]]);
    await expect(page.locator('#preview')).toBeVisible();
    expect(await isLitInPreview(page, 70, 50)).toBe(true);
    for (const [x, y] of [[70, -50], [-70, 50], [50, 70]] as const) {
      expect(await isLitInPreview(page, x, y)).toBe(false);
    }

    // The same picture 76 mm wide, with its middle 76 mm from the lamp: in front, then to the right.
    await page.locator('#repeat').selectOption('4');
    await expect(page.locator('#preview')).toBeVisible();
    for (const [x, y] of [[22, -58], [58, 22]] as const) {
      expect(await isLitInPreview(page, x, y)).toBe(true);
    }
    for (const [x, y] of [[-22, -58], [58, -22]] as const) {
      expect(await isLitInPreview(page, x, y)).toBe(false);
    }
  });

  test('offers no lamp without openings', async ({ page }) => {
    await page.goto('./');
    // Dark only where the lamp stands, unless the picture is moved out of the middle.
    await uploadBoxes(page, 240, [['#ffffff', 0, 0, 240, 240], ['#000000', 105, 105, 30, 30]]);
    const info = page.locator('#info-text');
    const download = page.locator('#download-btn');
    await expect(info).toHaveText(/nothing to cut/);
    await expect(download).toBeHidden();

    await page.locator('#repeat').selectOption('4');
    await expect(info).toHaveText('Ready to download.');
    await expect(download).toBeVisible();

    // Download comes before the change is worked out: it must not write the lamp from before.
    const files = await page.locator('#repeat').evaluate((repeat) => {
      let written = 0;
      URL.createObjectURL = () => {
        written += 1;
        return '#';
      };
      (repeat as HTMLSelectElement).value = '1';
      repeat.dispatchEvent(new Event('input'));
      document.getElementById('download-btn')?.click();
      return written;
    });
    expect(files).toBe(0);
    await expect(info).toHaveText(/nothing to cut/);
    await expect(download).toBeHidden();
  });
});
