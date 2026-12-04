import { test, expect } from '@playwright/test';
import { isolate } from './network.mjs';

const distant = { maxDistanceMeters: 120, distantIndices: [1], unverifiedIndices: [] };
const unknown = { maxDistanceMeters: null, distantIndices: [], unverifiedIndices: [0, 1, 2] };
const close = { maxDistanceMeters: 2, distantIndices: [], unverifiedIndices: [] };

async function complete(page, index, assessment) {
  await page.evaluate(([i, a]) => window.walkFixture.complete(i, 2.4, 32, a), [index, assessment]);
}

test('snap warnings track the measured stop snapshot and ignore stale responses', async ({ page }) => {
  const verify = await isolate(page);
  await page.goto('/tests/walk-browser/index.html?stops=3');
  await page.getByTestId('walk-button-measure').click();
  await complete(page, 0, distant);
  const warning = page.getByTestId('walk-warning-snap');
  await expect(warning).toContainText('more than 50 m');
  await expect(warning).toContainText('not checked for walkability or included');
  await page.getByTestId('walk-input-story-0').fill('A revised story that does not change the location.');
  await expect(warning).toBeVisible();
  await page.getByTestId('walk-button-measure').click();
  await complete(page, 1, unknown);
  await expect(warning).toContainText('Unable to verify');
  await page.getByTestId('walk-button-measure').click();
  await page.getByTestId('walk-button-down-0').click();
  await complete(page, 2, distant);
  await expect(warning).toHaveCount(0);
  await page.getByTestId('walk-button-measure').click();
  await complete(page, 3, close);
  await expect(page.getByTestId('walk-status-metrics')).toContainText('2.4 km');
  await expect(warning).toHaveCount(0);
  await verify();
});

test('automatic publish measurement pauses for review; reopened saved metrics are unverified', async ({ page }) => {
  await isolate(page);
  await page.goto('/tests/walk-browser/index.html?allowSave=true&stops=3');
  await page.getByTestId('walk-button-publish').click();
  await expect.poll(() => page.evaluate(() => window.walkFixture.state.requests.length)).toBe(1);
  await complete(page, 0, distant);
  await expect(page.getByTestId('walk-warning-snap')).toContainText('more than 50 m');
  await expect(page.getByTestId('walk-status-save-error')).toContainText('Review');
  expect(await page.evaluate(() => window.walkFixture.state.saves)).toBe(0);
  await page.getByTestId('walk-button-publish').click();
  expect(await page.evaluate(() => window.walkFixture.state.saves)).toBe(0);
  await page.getByTestId('walk-input-snap-reviewed').check();
  await page.getByTestId('walk-button-publish').click();
  await expect(page.getByTestId('fixture-closed')).toBeVisible();
  expect(await page.evaluate(() => window.walkFixture.state.saves)).toBe(1);
  await page.getByTestId('fixture-reopen').click();
  await expect(page.getByTestId('walk-status-metrics')).toContainText('2.4 km');
  await expect(page.getByTestId('walk-warning-snap')).toContainText('Unable to verify');
  await page.getByTestId('walk-button-publish').click();
  expect(await page.evaluate(() => window.walkFixture.state.saves)).toBe(1);
  await page.getByTestId('walk-button-measure').click();
  await complete(page, 1, close);
  await expect(page.getByTestId('walk-warning-snap')).toHaveCount(0);
});

test('manual warning requires review and a failed remeasure preserves its assessment', async ({ page }) => {
  await isolate(page);
  await page.goto('/tests/walk-browser/index.html?allowSave=true&stops=3');
  await page.getByTestId('walk-button-measure').click();
  await complete(page, 0, distant);
  await page.getByTestId('walk-button-publish').click();
  expect(await page.evaluate(() => window.walkFixture.state.saves)).toBe(0);
  await page.getByTestId('walk-input-snap-reviewed').check();
  await page.getByTestId('walk-input-story-0').fill('Changed story for the same stop.');
  await expect(page.getByTestId('walk-input-snap-reviewed')).not.toBeChecked();
  await page.getByTestId('walk-input-snap-reviewed').check();
  await page.getByTestId('walk-button-measure').click();
  await page.evaluate(() => window.walkFixture.fail(1));
  await expect(page.getByTestId('walk-warning-snap')).toContainText('more than 50 m');
  await expect(page.getByTestId('walk-input-snap-reviewed')).not.toBeChecked();
  await page.getByTestId('walk-button-publish').click();
  expect(await page.evaluate(() => window.walkFixture.state.saves)).toBe(0);
  await page.getByTestId('walk-input-snap-reviewed').check();
  await page.getByTestId('walk-button-publish').click();
  await expect(page.getByTestId('fixture-closed')).toBeVisible();
});
