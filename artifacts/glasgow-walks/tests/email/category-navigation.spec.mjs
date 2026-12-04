import { test, expect } from '@playwright/test';
import { isolateEmail } from './network.mjs';

for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 812 }]) {
  test(`category navigation separates browsing and planning at ${viewport.width}px`, async ({ page }) => {
    const state = await isolateEmail(page);
    state.categories = [{ name: 'History' }, { name: 'Art' }];
    await page.setViewportSize(viewport);
    await page.addInitScript(() => {
      const original = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (...args) {
        if (this.id === 'walks' || this.id === 'planner') window.lastSectionScrolled = this.id;
        return original.apply(this, args);
      };
    });
    await page.goto('/tests/email/index.html');
    await expect(page.getByTestId('card-tour-fixture-curated')).toBeVisible();
    await page.getByTestId('button-mode-nearby').click();
    await page.getByTestId('filter-theme-history').click();
    await expect(page.getByTestId('filter-theme-history')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#walks h2')).toHaveText('History, on foot.');
    await expect(page.getByTestId('card-tour-fixture-curated')).toBeVisible();
    await expect(page.getByTestId('button-mode-nearby')).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => window.lastSectionScrolled)).toBe('walks');
    await page.getByTestId('button-plan-selected-theme').click();
    await expect(page.getByTestId('button-theme-history')).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => window.lastSectionScrolled)).toBe('planner');
    await page.getByTestId('filter-theme-art').click();
    await expect(page.locator('#walks')).toContainText('There are no curated tours for this category yet.');
    await expect(page.getByTestId('filter-theme-art')).toContainText('NO CURATED WALKS');
    await expect(page.getByTestId('card-tour-fixture-curated')).toHaveCount(0);
    await expect(page.getByTestId('button-theme-history')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('button-plan-selected-theme').click();
    await expect(page.getByTestId('button-theme-art')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('button-clear-filter').click();
    await expect(page.getByTestId('card-tour-fixture-curated')).toBeVisible();
    await expect(page.getByTestId('button-plan-selected-theme')).toHaveCount(0);
    expect(await page.locator('body').evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    state.assertClean();
  });
}
