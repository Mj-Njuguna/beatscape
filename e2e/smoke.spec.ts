import { expect, test, type Page } from '@playwright/test';

/** Returns how varied the 2D scene canvas is: >0 means something is drawn, not a flat fill. */
async function canvasVariance(page: Page): Promise<number> {
  return page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('#stage canvas');
    const g = c?.getContext('2d');
    if (!c || !g) return -1;
    const { data } = g.getImageData(0, 0, c.width, c.height);
    const seen = new Set<number>();
    for (let i = 0; i < data.length; i += 4 * 97) seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    return seen.size;
  });
}

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  (page as Page & { errors: string[] }).errors = errors;
});

test('start screen offers every audio source', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'beatscape' })).toBeVisible();
  for (const name of ['Capture system audio', 'Use a microphone', 'Play your own files', 'Try the demo beat', 'Connect Spotify']) {
    await expect(page.getByRole('button', { name: new RegExp(name) })).toBeVisible();
  }
});

test('demo beat drives the default scene, keys switch scenes, settings persist', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: /Try the demo beat/ }).click();
  await expect(page.locator('.start')).toBeHidden();
  await expect(page.locator('.track .t')).toHaveText('Demo beat');

  await page.waitForTimeout(1500);
  expect(await canvasVariance(page)).toBeGreaterThan(20);

  // controls hide after a few seconds; arrow right then switches scene
  await page.mouse.move(5, 5);
  await page.keyboard.press('h');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.scene-btn[aria-pressed="true"]')).toHaveAccessibleName('Ridgelines');
  await page.waitForTimeout(600);
  expect(await canvasVariance(page)).toBeGreaterThan(5);

  // open Tune, change colours, reload: back on the visuals, one touch resumes, the choice is remembered
  await page.keyboard.press('t');
  await expect(page.getByRole('dialog', { name: 'Tune' })).toBeVisible();
  await page.getByRole('button', { name: 'Ember' }).click();
  await page.getByRole('button', { name: 'Close Tune' }).click();
  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.locator('.start')).toBeHidden();
  await expect(page.locator('.resume')).toContainText('resume the demo beat');
  await page.mouse.click(960, 300);
  await expect(page.locator('.resume')).toBeHidden();
  await expect(page.locator('.track .t')).toHaveText('Demo beat');
  await page.keyboard.press('t');
  await expect(page.getByRole('button', { name: 'Ember' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.scene-btn[aria-pressed="true"]')).toHaveAccessibleName('Ridgelines');

  expect((page as Page & { errors: string[] }).errors).toEqual([]);
});

test('every built-in scene renders without errors', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: /Try the demo beat/ }).click();
  // 1 to 9, then 0 for the tenth scene (Milkdrop has its own test)
  for (const key of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(500);
    await expect(page.locator('#stage canvas')).toHaveCount(1);
  }
  expect((page as Page & { errors: string[] }).errors).toEqual([]);
});

test('Milkdrop loads its library and presets', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: /Try the demo beat/ }).click();
  await page.locator('.scene-btn[data-scene="milkdrop"]').click();
  await expect(page.locator('.scene-btn[aria-pressed="true"]')).toHaveAccessibleName('Milkdrop');
  await page.waitForTimeout(4000);
  await expect(page.locator('.toast')).not.toContainText('cannot run');
  await expect(page.locator('#stage canvas')).toHaveCount(1);
  const errors = (page as Page & { errors: string[] }).errors.filter((e) => !/WebGL|GPU|swiftshader/i.test(e));
  expect(errors).toEqual([]);
});
