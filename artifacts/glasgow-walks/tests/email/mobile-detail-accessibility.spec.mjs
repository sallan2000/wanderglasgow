import { test, expect } from '@playwright/test';
import { isolateEmail } from './network.mjs';

test('320px navigation exposes browsing and planning with usable targets', async ({ page, baseURL }) => {
  const state = await isolateEmail(page, baseURL);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/tests/email/index.html');
  for (const id of ['nav-browse', 'nav-themes', 'nav-planner']) {
    const button = page.getByTestId(id);
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  }
  await page.getByTestId('nav-browse').click();
  await expect(page.getByTestId('card-tour-fixture-curated')).toBeInViewport();
  await page.getByTestId('nav-planner').click();
  await expect(page.locator('#planner')).toBeInViewport();
  expect(await page.locator('body').evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(320);
  state.assertClean();
});

test('curated dialog traps focus, preserves nested Escape and restores its opener', async ({ page, baseURL }) => {
  const state = await isolateEmail(page, baseURL);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/tests/email/index.html');
  const card = page.getByTestId('card-tour-fixture-curated');
  await card.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByTestId('dialog-tour-fixture-curated');
  const close = page.getByTestId('button-dismiss-detail');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByTestId('button-close-detail-bottom')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.getByTestId('button-email-walk').click();
  await expect(page.getByTestId('input-email-walk')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('button-email-walk')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(card).toBeFocused();
  state.assertClean();
});

test('nearby pointer opening restores the actual trigger when pointer does not focus it', async ({ page, baseURL }) => {
  const state = await isolateEmail(page, baseURL);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/tests/email/index.html');
  const find = page.getByTestId('button-find-nearby');
  await find.click();
  const nearby = page.getByTestId('nearby-tour-fixture-curated');
  await expect(nearby).toBeVisible();
  await find.focus();
  // Suppress default pointer focus, as on platforms that do not focus buttons on click.
  await nearby.evaluate(element => element.addEventListener('mousedown', event => event.preventDefault(), { once: true }));
  await nearby.click();
  await expect(page.getByTestId('button-dismiss-detail')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dialog-tour-fixture-curated')).toHaveCount(0);
  await expect(nearby).toBeFocused();
  state.assertClean();
});

test('mobile route controls precede the map and retain routing disclosure', async ({ page, baseURL }) => {
  const state = await isolateEmail(page, baseURL);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/tests/email/index.html');
  await page.getByTestId('card-tour-fixture-curated').click();
  const dialog = page.getByTestId('dialog-tour-fixture-curated');
  await expect(dialog).toContainText('Routing sends the tour stops—and your coordinates only if you use GPS');
  expect(await dialog.evaluate(el => {
    const actions = el.querySelector('[data-testid="button-start-walking-route"]');
    const map = el.querySelector('[data-testid="map-tour"]');
    return Boolean(actions.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING);
  })).toBe(true);
  const dimensions = await page.evaluate(() => {
    const el = document.createElement('a');
    el.className = 'leaflet-control-zoom-in';
    const parent = document.createElement('div');
    parent.className = 'leaflet-control-zoom leaflet-bar';
    parent.appendChild(el); document.querySelector('[data-testid="map-tour"]').appendChild(parent);
    const rect = el.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  });
  // The drawer's entrance transform can introduce tiny subpixel rounding.
  expect(dimensions.width).toBeGreaterThanOrEqual(43.99);
  expect(dimensions.height).toBeGreaterThanOrEqual(43.99);
  expect(await dialog.evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(320);
  state.assertClean();
});
