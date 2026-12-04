import { test, expect } from '@playwright/test';
import { isolateEmail } from './network.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const key = digit => `categories/${'a'.repeat(64)}/${digit.repeat(8)}-${digit.repeat(4)}-${digit.repeat(4)}-${digit.repeat(4)}-${digit.repeat(12)}.png`;
const row = (name, key) => ({ name, image_key: key, image_alt: `${name} view`, image_credit: `${name} photographer`, image_version: 3 });

test('rotates valid photos, pauses, and shows only the selected category at walks', async ({ page }) => {
  const state = await isolateEmail(page);
  state.categories = [row('History', key('1')), row('Art', key('2')), row('Parks', key('3'))];
  state.categoryImage = (route, url) => url.pathname.endsWith(key('3')) ? route.fulfill({ status: 404 }) : route.fulfill({ status: 200, contentType: 'image/png', body: png });
  await page.clock.install();
  await page.goto('/tests/email/index.html');
  const slide = page.getByTestId('category-slideshow');
  await expect(slide.locator('img')).toHaveAttribute('alt', 'History view');
  await expect(slide).toContainText('History photographer');
  await expect(slide.locator('img')).toHaveAttribute('src', /11111111-1111-1111-1111-111111111111\.png\?v=3$/);
  await page.clock.fastForward(5000);
  await expect(slide.locator('img')).toHaveAttribute('alt', 'Art view');
  await slide.getByRole('button', { name: 'Pause photos' }).click();
  await page.clock.fastForward(15000);
  await expect(slide.locator('img')).toHaveAttribute('alt', 'Art view');
  await slide.getByRole('button', { name: 'Resume photos' }).click();
  await page.clock.fastForward(5000);
  await expect(slide.locator('img')).toHaveAttribute('alt', 'History view');
  await page.getByTestId('filter-theme-art').click();
  await expect(page.getByTestId('selected-category-photo').locator('img')).toHaveAttribute('alt', 'Art view');
  await page.getByTestId('filter-theme-parks').click();
  await expect(page.getByTestId('selected-category-photo').locator('img')).toHaveCount(0);
  await expect(page.getByTestId('selected-category-photo')).toContainText('Parks in Glasgow');
  await page.getByTestId('button-clear-filter').click();
  await expect(page.getByTestId('selected-category-photo')).toHaveCount(0);
  state.assertClean();
});

test('reduced motion remains still', async ({ page }) => {
  const state = await isolateEmail(page);
  state.categories = [row('History', key('1')), row('Art', key('2'))];
  state.categoryImage = route => route.fulfill({ status: 200, contentType: 'image/png', body: png });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await page.goto('/tests/email/index.html');
  const slide = page.getByTestId('category-slideshow');
  await expect(slide.locator('img')).toHaveAttribute('alt', 'History view');
  await page.clock.fastForward(20000);
  await expect(slide.locator('img')).toHaveAttribute('alt', 'History view');
  await expect(slide.getByRole('button')).toHaveCount(0);
  state.assertClean();
});

test('category images load across a server row cap', async ({ page }) => {
  const state = await isolateEmail(page);
  state.categories = [row('History', key('1')), row('Art', key('2'))];
  state.categoryPageCap = 1;
  state.categoryImage = route => route.fulfill({ status: 200, contentType: 'image/png', body: png });
  await page.goto('/tests/email/index.html');
  await page.getByTestId('filter-theme-art').click();
  await expect(page.getByTestId('selected-category-photo').locator('img')).toHaveAttribute('alt', 'Art view');
  state.assertClean();
});

test('old schema keeps category selection working with neutral fallback', async ({ page }) => {
  const state = await isolateEmail(page);
  state.categoryImageSchemaMissing = true;
  await page.goto('/tests/email/index.html');
  await expect(page.getByTestId('filter-theme-history')).toBeVisible();
  await expect(page.getByTestId('category-slideshow')).toContainText('Explore Glasgow by interest');
  await page.getByTestId('filter-theme-history').click();
  await expect(page.getByTestId('selected-category-photo')).toContainText('History in Glasgow');
  await expect(page.getByTestId('card-tour-fixture-curated')).toBeVisible();
  state.assertClean();
});
