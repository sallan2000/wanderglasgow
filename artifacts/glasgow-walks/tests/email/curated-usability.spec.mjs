import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isolateEmail } from './network.mjs';

const require = createRequire(import.meta.url);
const leaflet = await readFile(require.resolve('leaflet/dist/leaflet.js'), 'utf8');
const css = await readFile(require.resolve('leaflet/dist/leaflet.css'), 'utf8');

for (const width of [320, 1280]) {
  test(`curated route recovery and explicit location at ${width}px`, async ({ page, baseURL }) => {
    const state = await isolateEmail(page, baseURL);
    await page.addInitScript(() => {
      window.gpsCalls = 0;
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
        getCurrentPosition(_success, error) { window.gpsCalls++; error({ code: window.gpsCalls === 1 ? 1 : 2 }); },
      } });
    });
    await page.route('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', route => route.fulfill({ contentType: 'text/javascript', body: leaflet }));
    await page.route('https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', route => route.fulfill({ contentType: 'text/css', body: css }));
    const requests = [];
    await page.route('https://routing.openstreetmap.de/**', route => {
      const points = new URL(route.request().url()).pathname.split('/').at(-1).split(';').map(p => p.split(',').map(Number));
      requests.push(points);
      if (requests.length === 1) return route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' }, body: '' });
      return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: { code: 'Ok', waypoints: points.map(location => ({ location })), routes: [{ distance: 2100, duration: 1740, geometry: { type: 'LineString', coordinates: points } }] } });
    });
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/tests/email/index.html');
    await page.getByTestId('card-tour-fixture-curated').click();
    const dialog = page.getByTestId('dialog-tour-fixture-curated');
    const fixed = dialog.getByRole('button', { name: 'Show walking route', exact: true });
    const gps = dialog.getByRole('button', { name: 'Start from my location', exact: true });
    await expect(fixed).toBeEnabled();
    await expect(dialog.locator('.google-maps-navigation')).toHaveCount(1);
    await expect(dialog.getByTestId('button-open-tour-navigation')).toHaveText('Open in Google Maps');
    await expect(dialog).toContainText('Google Maps may choose a different route');
    const geometry = await dialog.evaluate(el => {
      const route = el.querySelector('[data-testid="button-route-tour-start"]');
      const maps = el.querySelector('[data-testid="button-open-tour-navigation"]');
      const gps = el.querySelector('[data-testid="button-start-walking-route"]');
      const caveat = [...el.querySelectorAll('.map-credit')].find(p => p.textContent.includes('Google Maps may choose a different route'));
      return {
        controls: [route, maps, gps].map(node => {
          const r = node.getBoundingClientRect();
          return { top: r.top, height: r.height, right: r.right };
        }),
        actionRight: el.querySelector('.route-actions').getBoundingClientRect().right,
        caveatInActions: !!caveat.closest('.route-actions'),
        caveatFont: parseFloat(getComputedStyle(caveat).fontSize),
      };
    });
    expect(geometry.caveatInActions).toBe(false);
    expect(geometry.caveatFont).toBeLessThanOrEqual(12);
    for (const control of geometry.controls) {
      expect(control.height).toBeGreaterThanOrEqual(44);
      expect(control.right).toBeLessThanOrEqual(geometry.actionRight + 1);
    }
    if (width === 1280) {
      for (const control of geometry.controls.slice(1)) {
        expect(Math.abs(control.top - geometry.controls[0].top)).toBeLessThan(1);
        expect(Math.abs(control.height - geometry.controls[0].height)).toBeLessThan(1);
      }
    }
    expect(await dialog.evaluate(el => {
      const route = el.querySelector('[data-testid="button-route-tour-start"]');
      const maps = el.querySelector('[data-testid="button-open-tour-navigation"]');
      const location = el.querySelector('[data-testid="button-start-walking-route"]');
      return !!(route.compareDocumentPosition(maps) & Node.DOCUMENT_POSITION_FOLLOWING)
        && !!(maps.compareDocumentPosition(location) & Node.DOCUMENT_POSITION_FOLLOWING);
    })).toBe(true);
    await expect(dialog).toContainText('not pedestrian routing');
    await expect(dialog).not.toContainText('Download shows');
    expect(await dialog.evaluate(el => Boolean(el.querySelector('article.stop-row:last-of-type').compareDocumentPosition(el.querySelector('[data-testid="button-email-walk"]')) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
    await fixed.click();
    await expect(dialog.getByTestId('status-route-error')).toContainText('No pedestrian route has been drawn');
    await fixed.click();
    await expect(dialog.getByTestId('status-route-ready')).toContainText('the tour start');
    expect(await page.evaluate(() => window.gpsCalls)).toBe(0);
    expect(requests).toEqual(Array(2).fill([[-4.2518, 55.8642], [-4.256, 55.8651]]));
    await gps.click();
    await expect(dialog.getByTestId('status-route-error')).toContainText('Choose “Show walking route”');
    expect(await page.evaluate(() => window.gpsCalls)).toBe(1);
    expect(requests).toHaveLength(2);
    await gps.click();
    await expect(dialog.getByTestId('status-route-error')).toContainText('Try “Start from my location” again or choose “Show walking route”');
    expect(await page.evaluate(() => window.gpsCalls)).toBe(2);
    await fixed.click();
    await expect(dialog.getByTestId('status-route-ready')).toContainText('the tour start');
    expect(requests).toHaveLength(3);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    state.assertClean();
  });
}
