import { test, expect } from '@playwright/test';
import { isolateEmail } from './network.mjs';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const leaflet = await readFile(require.resolve('leaflet/dist/leaflet.js'), 'utf8');
const leafletCss = await readFile(require.resolve('leaflet/dist/leaflet.css'), 'utf8');

for (const mode of ['missing', 'far']) {
  test(`planner preserves route with ${mode} waypoint metadata and warns`, async ({ page }) => {
    const state = await isolateEmail(page);
    await page.route('**/routed-foot/route/**', async route => {
      const points = new URL(route.request().url()).pathname.split('/').at(-1).split(';').map(p => p.split(',').map(Number));
      const waypoints = mode === 'missing' ? undefined : points.map(([lon, lat], i) => ({ location: [lon + (i === 1 ? .002 : 0), lat] }));
      await route.fulfill({ json: { code: 'Ok', waypoints, routes: [{ distance: 700, duration: 550, geometry: { type: 'LineString', coordinates: points } }] } });
    });
    await page.goto('/tests/email/index.html');
    await page.getByTestId('button-mode-nearby').click();
    await page.getByTestId('button-plan-route').click();
    await expect(page.getByTestId('result-plan')).toBeVisible();
    await expect(page.getByTestId('warning-plan-snap')).toContainText(mode === 'missing' ? 'Unable to verify' : 'more than 50 m');
    await expect(page.getByTestId('warning-plan-snap')).toContainText('not checked for walkability');
    state.assertClean();
  });
  test(`curated route preserves route with ${mode} waypoint metadata and warns`, async ({ page }) => {
    const state = await isolateEmail(page);
    await page.route('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', route => route.fulfill({ contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: leaflet }));
    await page.route('https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', route => route.fulfill({ contentType: 'text/css', headers: { 'Access-Control-Allow-Origin': '*' }, body: leafletCss }));
    await page.route('**/routed-foot/route/**', async route => {
      const points = new URL(route.request().url()).pathname.split('/').at(-1).split(';').map(p => p.split(',').map(Number));
      const waypoints = mode === 'missing' ? undefined : points.map(([lon, lat], i) => ({ location: [lon + (i === 1 ? .002 : 0), lat] }));
      await route.fulfill({ json: { code: 'Ok', waypoints, routes: [{ distance: 500, duration: 550, geometry: { type: 'LineString', coordinates: points } }] } });
    });
    await page.goto('/tests/email/index.html');
    await page.getByTestId('card-tour-fixture-curated').click();
    await page.getByTestId('button-route-tour-start').click();
    await expect(page.getByTestId('status-route-ready')).toBeVisible();
    await expect(page.getByTestId('warning-route-snap')).toBeVisible();
    await expect(page.getByTestId('warning-route-snap')).toContainText(mode === 'missing' ? 'Unable to verify' : 'more than 50 m');
    await expect(page.getByTestId('warning-route-snap')).toContainText('not checked for walkability');
    state.assertClean();
  });
}

for (const mode of ['far-source', 'far-destination', 'missing']) {
  test(`planner warns when an unselected candidate has ${mode} table metadata`, async ({ page }) => {
    const state = await isolateEmail(page);
    await page.route('**/routed-foot/table/**', async route => {
      const points = new URL(route.request().url()).pathname.split('/').at(-1).split(';').map(p => p.split(',').map(Number));
      const sources = points.map(location => ({ location: [...location] }));
      const destinations = points.map(location => ({ location: [...location] }));
      if (mode === 'far-source') sources[2].location[0] += .002;
      if (mode === 'far-destination') destinations[2].location[0] += .002;
      await route.fulfill({ json: { code: 'Ok', distances: [[0, 400, 600], [400, 0, 300], [600, 300, 0]],
        sources: mode === 'missing' ? undefined : sources, destinations: mode === 'missing' ? undefined : destinations } });
    });
    await page.route('**/routed-foot/route/**', async route => {
      const points = new URL(route.request().url()).pathname.split('/').at(-1).split(';').map(p => p.split(',').map(Number));
      await route.fulfill({ json: { code: 'Ok', waypoints: points.map(location => ({ location })), routes: [{ distance: 400, duration: 400, geometry: { type: 'LineString', coordinates: points } }] } });
    });
    await page.goto('/tests/email/index.html');
    await page.getByTestId('button-mode-nearby').click();
    await page.getByTestId('button-stops-1').click();
    await page.getByTestId('button-plan-route').click();
    await expect(page.getByTestId('result-plan')).toBeVisible();
    await expect(page.getByTestId('list-plan-others')).toContainText('Fixture second sight');
    const warning = page.getByTestId('warning-plan-table-snap');
    await expect(warning).toBeVisible();
    await expect(warning).toContainText(mode === 'missing' ? 'could not be verified' : 'over 50 m');
    await expect(warning).toContainText('not on the route');
    await expect(warning).toContainText('not included in distances or checked for walkability');
    await expect(page.getByTestId('warning-plan-snap')).toHaveCount(0);
    state.assertClean();
  });
}
