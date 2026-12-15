import { test, expect } from '@playwright/test';
import { isolateEmail } from './network.mjs';

for (const direct of [true, false]) {
  test(`curated mobile ${direct ? 'direct' : 'segmented'} navigation follows the privacy disclosure`, async ({ page }) => {
    const state = await isolateEmail(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile' });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/tests/email/curated-navigation-fixture.html${direct ? '?direct' : ''}`);
    const dialog = page.getByTestId('dialog-tour-navigation-fixture');
    const disclosure = dialog.getByText('Stops are sent to the walking route service. Your location is shared only if you choose it. Google Maps may choose a different route.', { exact: true });
    await expect(disclosure).toBeVisible();
    const actions = dialog.locator('.route-actions');
    await expect(dialog.locator('.google-maps-navigation')).toHaveCount(1);
    const maps = dialog.locator('.google-maps-navigation');
    await expect(dialog.getByTestId('button-route-tour-start')).toBeVisible();
    await expect(dialog.getByTestId('button-start-walking-route')).toBeVisible();
    expect(await disclosure.evaluate((node, element) => Boolean(node.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING), await actions.elementHandle())).toBe(true);
    const geometry = await actions.evaluate(el => {
      const bounds = el.getBoundingClientRect();
      return [...el.querySelectorAll('button, a')].map(control => {
        const rect = control.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, actionLeft: bounds.left, actionRight: bounds.right };
      });
    });
    for (const control of geometry) {
      expect(control.left).toBeGreaterThanOrEqual(control.actionLeft - 1);
      expect(control.right).toBeLessThanOrEqual(control.actionRight + 1);
      expect(control.bottom).toBeGreaterThan(control.top);
    }
    expect(await actions.evaluate(el => {
      const fixed = el.querySelector('[data-testid="button-route-tour-start"]');
      const maps = el.querySelector('.google-maps-navigation');
      const gps = el.querySelector('[data-testid="button-start-walking-route"]');
      return Boolean(fixed.compareDocumentPosition(maps) & Node.DOCUMENT_POSITION_FOLLOWING)
        && Boolean(maps.compareDocumentPosition(gps) & Node.DOCUMENT_POSITION_FOLLOWING);
    })).toBe(true);
    if (direct) {
      await expect(maps.getByTestId('button-open-tour-navigation')).toHaveText('Open in Google Maps');
      await expect(maps.getByTestId('button-open-tour-navigation-segments')).toHaveCount(0);
    } else {
      await expect(maps.getByTestId('button-open-tour-navigation')).toHaveCount(0);
      const segments = maps.getByTestId('button-open-tour-navigation-segments');
      await expect(segments.getByText('Open in Google Maps', { exact: true })).toBeVisible();
      const links = segments.locator('ol > li > a');
      await expect(links).toHaveCount(2);
      await expect(links.nth(0)).toContainText('Part 1 of 2');
      await expect(links.nth(0)).toContainText('Starting point → Stop 4');
      await expect(links.nth(1)).toContainText('Part 2 of 2');
      await expect(links.nth(1)).toContainText('Stop 4 → Final stop');
      const urls = await links.evaluateAll(els => els.map(el => el.href));
      const first = new URL(urls[0]);
      const second = new URL(urls[1]);
      expect(first.searchParams.get('origin')).toBe('55.860000,-4.250000');
      expect(first.searchParams.get('waypoints')).toBe('55.861000,-4.251000|55.862000,-4.252000|55.863000,-4.253000');
      expect(first.searchParams.get('destination')).toBe('55.864000,-4.254000');
      expect(second.searchParams.get('origin')).toBe('55.864000,-4.254000');
      expect(second.searchParams.get('waypoints')).toBe('55.865000,-4.255000');
      expect(second.searchParams.get('destination')).toBe('55.866000,-4.256000');
      for (const link of await links.all()) {
        await expect(link).toHaveAttribute('target', '_blank');
        await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      }
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    state.assertClean();
  });
}
