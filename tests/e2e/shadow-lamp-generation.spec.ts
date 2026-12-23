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

// As a person does: type, then leave the field, which is when the browser reports the change.
const enter = async (page: Page, field: string, value: string): Promise<void> => {
  await page.locator(field).fill(value);
  await page.locator(field).blur();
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

test.describe('Shadow Lamp Generator', () => {
  test('should load the page and display core UI elements', async ({ page }) => {
    await page.goto('./');

    // Page loads with correct content
    await expect(page.locator('text=Shadecaster')).toBeVisible();
    await expect(page.locator('text=Shadow lamp STL generator')).toBeVisible();

    // Core form elements exist; the download button stays hidden until an STL is ready
    await expect(page.locator('#image-upload')).toBeAttached();
    await expect(page.locator('#download-btn')).toBeAttached();
    await expect(page.locator('#download-btn')).toBeHidden();

    // Control inputs exist with correct defaults
    await expect(page.locator('#dome-diameter')).toHaveValue('60');
    await expect(page.locator('#dome-height')).toHaveValue('20');
    await expect(page.locator('#angular-resolution')).toHaveValue('18');
    await expect(page.locator('#threshold')).toHaveValue('128');
  });

  test('should update control value displays', async ({ page }) => {
    await page.goto('./');

    // Angular resolution display updates
    const angularResolution = page.locator('#angular-resolution');
    await angularResolution.evaluate((el) => {
      (el as HTMLInputElement).value = '24';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(page.locator('#angular-value')).toContainText('24 angles');

    // Threshold display updates
    const threshold = page.locator('#threshold');
    await threshold.evaluate((el) => {
      (el as HTMLInputElement).value = '200';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(page.locator('#threshold-value')).toContainText('200');
  });

  test('says why when the sizes do not fit together, and downloads once they do', async ({ page }) => {
    await page.goto('./');
    await uploadBoxes(page, 100, [['#000000', 20, 20, 30, 30]]);
    const info = page.locator('#info-text');
    await expect(info).toHaveText('Ready to download.');

    // 45 / 2 + 5 is more than the dome's radius of 25.
    await page.locator('#dome-diameter').fill('50');
    await page.locator('#tea-light-diameter').fill('45');
    await page.locator('#wall-thickness').fill('5');
    await page.locator('#download-btn').click();
    await expect(info).toHaveText('Tea light hole must be smaller than the dome diameter.');

    await page.locator('#wall-thickness').fill('1.6');
    const download = page.waitForEvent('download');
    await page.locator('#download-btn').click();
    expect((await download).suggestedFilename()).toBe('square.stl');
    await expect(info).toHaveText('Ready to download.');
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

  test('leaves a size alone while it is typed, and limits it once it is finished', async ({ page }) => {
    await page.goto('./');
    const diameter = page.locator('#dome-diameter');
    await diameter.fill('1');
    await uploadBoxes(page, 240, [['#000000', 30, 110, 20, 20]]);
    await expect(page.locator('#info-text')).toHaveText('Ready to download.');
    await expect(diameter).toHaveValue('1');

    await diameter.blur();
    await expect(diameter).toHaveValue('50');
  });

  test('checks for openings again when a size is typed back to what it was', async ({ page }) => {
    const letLoad = await holdUploads(page);
    await page.goto('./');
    const wall = page.locator('#wall-thickness');
    await enter(page, '#angular-resolution', '30');
    await enter(page, '#wall-thickness', '5');
    await uploadBoxes(page, 240, [['#000000', 30, 110, 20, 20]]);
    await wall.fill('');
    await letLoad(0);
    await expect(page.locator('#info-text')).toHaveText('Ready to download.');

    // The browser reports no change: this is the number from before the field was emptied.
    await wall.fill('5');
    await wall.blur();
    await expect(page.locator('#info-text')).toHaveText(/fill the whole wall/);
    await expect(page.locator('#download-btn')).toBeHidden();
  });

  test('writes no lamp without openings when Download comes before the size field is left', async ({ page }) => {
    await page.goto('./');
    await enter(page, '#angular-resolution', '30');
    await uploadBoxes(page, 240, [['#000000', 30, 110, 20, 20]]);
    await expect(page.locator('#info-text')).toHaveText('Ready to download.');
    await page.locator('#wall-thickness').fill('5');

    // Clicked by the page, because a mouse click leaves the field first.
    const files = await page.locator('#download-btn').evaluate((button) => {
      const createObjectURL = URL.createObjectURL;
      let written = 0;
      URL.createObjectURL = (file) => {
        written += 1;
        return createObjectURL(file);
      };
      (button as HTMLButtonElement).click();
      return written;
    });
    expect(files).toBe(0);
    await expect(page.locator('#info-text')).toHaveText(/fill the whole wall/);
  });

  const noOpenings: { name: string; sizes: [string, string][]; boxes: Box[]; says: RegExp; change: [string, string] }[] = [
    {
      name: 'the dark parts only land on its bars',
      sizes: [],
      // The gray square is as light as the threshold; the black line is behind the bar at 0 degrees.
      boxes: [['#808080', 30, 110, 20, 20], ['#000000', 180, 119, 30, 2]],
      says: /only land on the bars.*raising the threshold/,
      change: ['#threshold', '129'],
    },
    {
      name: 'its bars fill the wall',
      sizes: [['#angular-resolution', '30'], ['#wall-thickness', '5']],
      boxes: [['#000000', 30, 110, 20, 20]],
      says: /fill the whole wall.*thinner wall/,
      change: ['#wall-thickness', '1.6'],
    },
  ];
  for (const { name, sizes, boxes, says, change } of noOpenings) {
    test(`offers no lamp without openings when ${name}, until that is changed`, async ({ page }) => {
      await page.goto('./');
      for (const [field, value] of sizes) await enter(page, field, value);
      await uploadBoxes(page, 240, [['#ffffff', 0, 0, 240, 240], ...boxes]);
      await expect(page.locator('#info-text')).toHaveText(says);
      await expect(page.locator('#download-btn')).toBeHidden();

      await enter(page, ...change);
      await expect(page.locator('#info-text')).toHaveText('Ready to download.');
      await expect(page.locator('#download-btn')).toBeVisible();
    });
  }
});
