import { expect, test } from '@playwright/test';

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
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 100;
      canvas.height = 100;
      const ctx = canvas.getContext('2d');
      ctx?.fillRect(20, 20, 30, 30);
      return canvas.toDataURL('image/png').split(',')[1] ?? '';
    });
    await page.locator('#image-upload').setInputFiles({
      name: 'square.png',
      mimeType: 'image/png',
      buffer: Buffer.from(png, 'base64'),
    });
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
});
