import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isolateEmail } from './network.mjs';

const require = createRequire(import.meta.url);
const leaflet = await readFile(require.resolve('leaflet/dist/leaflet.js'), 'utf8');
const leafletCss = await readFile(require.resolve('leaflet/dist/leaflet.css'), 'utf8');

for (const outcome of ['success', 'failure']) {
  test(`mobile curated ${outcome} feedback is near the route action`, async ({ page, baseURL }) => {
    const state = await isolateEmail(page, baseURL);
    await page.addInitScript(() => {
      window.gpsCalls = 0;
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
        getCurrentPosition() { window.gpsCalls++; },
      } });
    });
    let release;
    let requested;
    const arrived = new Promise(resolve => { requested = resolve; });
    const requests = [];
    await page.route('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', route => route.fulfill({ contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: leaflet }));
    await page.route('https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', route => route.fulfill({ contentType: 'text/css', headers: { 'Access-Control-Allow-Origin': '*' }, body: leafletCss }));
    await page.route('https://routing.openstreetmap.de/**', async route => {
      const url = new URL(route.request().url());
      requests.push(url.pathname.split('/').at(-1).split(';').map(p => p.split(',').map(Number)));
      requested();
      await new Promise(resolve => { release = resolve; });
      if (outcome === 'failure') return route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' }, body: '' });
      const points = requests.at(-1);
      return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: { code: 'Ok', waypoints: points.map(location => ({ location })), routes: [{ distance: 2100, duration: 1740, geometry: { type: 'LineString', coordinates: points } }] } });
    });
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('/tests/email/index.html');
    await page.getByTestId('card-tour-fixture-curated').click();
    const fixed = page.getByTestId('button-route-tour-start');
    const gps = page.getByTestId('button-start-walking-route');
    await expect(fixed).toBeEnabled();
    await fixed.click();
    await arrived;
    const loading = page.getByTestId('status-route-loading');
    await expect(loading).toContainText('Finding a route');
    await expect(loading).toBeInViewport({ ratio: 1 });
    await expect(fixed).toBeDisabled();
    await expect(gps).toBeDisabled();
    release();
    const feedback = page.getByTestId(outcome === 'success' ? 'status-route-ready' : 'status-route-error');
    await expect(feedback).toContainText(outcome === 'success' ? 'Walking route from the tour start · 2.1 km · about 29 min' : 'walking service could not provide a route');
    await expect(feedback).toBeInViewport({ ratio: 1 });
    await expect(fixed).toBeEnabled();
    await expect(gps).toBeEnabled();
    await expect(feedback.locator(outcome === 'success' ? 'xpath=ancestor::*[@role="status"]' : 'xpath=self::*[@role="alert"]')).toHaveCount(1);
    expect(requests).toEqual([[[-4.2518, 55.8642], [-4.256, 55.8651]]]);
    expect(await page.evaluate(() => window.gpsCalls)).toBe(0);
    await expect(fixed).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('button-open-tour-navigation')).toBeAttached();
    expect(await page.locator('body').evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(320);
    state.assertClean();
  });
}

for (const failure of ['library', 'construction']) {
test(`mobile ${failure} map failure explains disabled controls and retry restores them`, async ({ page, baseURL }) => {
  const state = await isolateEmail(page, baseURL);
  let fail = true;
  if (failure === 'construction') await page.addInitScript(() => {
    let leafletGlobal;
    Object.defineProperty(window, 'L', { configurable: true, get: () => leafletGlobal, set: value => {
      leafletGlobal = value;
      if (!value) return;
      const originalMap = value.map;
      value.map = (...args) => { value.map = originalMap; throw new Error('fixture map construction failure'); };
    } });
  });
  await page.route('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', route => {
    if (failure === 'library' && fail) return route.abort();
    return route.fulfill({ contentType: 'text/javascript', body: leaflet });
  });
  await page.route('https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', route => route.fulfill({ contentType: 'text/css', body: leafletCss }));
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/tests/email/index.html');
  await page.getByTestId('card-tour-fixture-curated').click();
  const error = page.getByTestId('status-tour-map-error');
  const fixed = page.getByTestId('button-route-tour-start');
  await expect(error).toContainText(failure === 'library' ? 'map library or styles could not load' : 'interactive map could not be initialized');
  await expect(error).toHaveCount(1);
  await expect(fixed).toBeDisabled();
  await expect(page.getByTestId('button-start-walking-route')).toBeDisabled();
  await fixed.scrollIntoViewIfNeeded();
  await expect(error).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('button-tour-map-retry')).toBeInViewport({ ratio: 1 });
  fail = false;
  await page.getByTestId('button-tour-map-retry').click();
  await expect(error).toHaveCount(0);
  await expect(fixed).toBeEnabled();
  await expect(page.getByTestId('button-start-walking-route')).toBeEnabled();
  state.assertClean();
});
}

test('mobile GPS accuracy and distant snap warnings accompany route success', async ({ page, baseURL }) => {
  const state = await isolateEmail(page, baseURL);
  await page.addInitScript(() => {
    window.gpsCalls = 0;
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
      getCurrentPosition(success) { window.gpsCalls++; success({ coords: { latitude: 55.8625, longitude: -4.249, accuracy: 250 } }); },
    } });
  });
  await page.route('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', route => route.fulfill({ contentType: 'text/javascript', body: leaflet }));
  await page.route('https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', route => route.fulfill({ contentType: 'text/css', body: leafletCss }));
  const requests = [];
  await page.route('https://routing.openstreetmap.de/**', route => {
    const points = new URL(route.request().url()).pathname.split('/').at(-1).split(';').map(p => p.split(',').map(Number));
    requests.push(points);
    const waypoints = points.map((location, i) => ({ location: i === 0 && points.length === 3 ? [location[0], location[1] + 0.002] : location }));
    return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: { code: 'Ok', waypoints, routes: [{ distance: 2100, duration: 1740, geometry: { type: 'LineString', coordinates: points } }] } });
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/tests/email/index.html');
  await page.getByTestId('card-tour-fixture-curated').click();
  const gps = page.getByTestId('button-start-walking-route');
  await expect(gps).toBeEnabled();
  await gps.click();
  const ready = page.getByTestId('status-route-ready');
  const snap = page.getByTestId('warning-route-snap');
  const accuracy = page.getByTestId('gps-accuracy-warning');
  await expect(ready).toContainText('Walking route from your location');
  await expect(snap).toContainText('more than 50 m');
  await expect(accuracy).toContainText('250 metres');
  await expect(snap).toHaveCount(1);
  await expect(accuracy).toHaveCount(1);
  await expect(ready).toBeInViewport({ ratio: 1 });
  await expect(snap).toBeInViewport({ ratio: 1 });
  await expect(accuracy).toBeInViewport({ ratio: 1 });
  await accuracy.getByRole('button', { name: 'Retry location' }).click();
  await expect.poll(() => requests.length).toBe(2);
  await expect(accuracy).toContainText('250 metres');
  await accuracy.getByRole('button', { name: 'Route from tour start' }).click();
  await expect(ready).toContainText('Walking route from the tour start');
  await expect(snap).toHaveCount(0);
  await expect(accuracy).toHaveCount(0);
  expect(requests).toEqual([[[-4.249, 55.8625], [-4.2518, 55.8642], [-4.256, 55.8651]], [[-4.249, 55.8625], [-4.2518, 55.8642], [-4.256, 55.8651]], [[-4.2518, 55.8642], [-4.256, 55.8651]]]);
  expect(await page.evaluate(() => window.gpsCalls)).toBe(2);
  expect(await page.locator('body').evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(320);
  state.assertClean();
});
