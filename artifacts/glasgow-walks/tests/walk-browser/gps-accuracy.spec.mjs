import { test, expect } from '@playwright/test';
import { isolateEmail } from '../email/network.mjs';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const leaflet = await readFile(require.resolve('leaflet/dist/leaflet.js'), 'utf8');
const leafletCss = await readFile(require.resolve('leaflet/dist/leaflet.css'), 'utf8');

async function openApp(page) {
  const state = await isolateEmail(page, 'http://127.0.0.1:4387');
  await page.route('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', route => route.fulfill({ contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: leaflet }));
  await page.route('https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', route => route.fulfill({ contentType: 'text/css', headers: { 'Access-Control-Allow-Origin': '*' }, body: leafletCss }));
  await page.goto('/tests/email/index.html');
  await page.evaluate(() => {
    window.gpsCalls = [];
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
      getCurrentPosition(success, error) { window.gpsCalls.push({ success, error }); },
    } });
    window.resolveGps = (index, accuracy) => window.gpsCalls[index].success({ coords: { latitude: 55.8625, longitude: -4.249, accuracy } });
  });
  return state;
}

test('planner handles poor, unknown, retry, fixed start and stale GPS callbacks', async ({ page }) => {
  const state = await openApp(page);
  await page.getByTestId('button-mode-nearby').click();
  await page.getByTestId('button-plan-route').click();
  await page.evaluate(() => window.resolveGps(0, 250));
  await expect(page.getByTestId('gps-accuracy-warning')).toContainText('250 metres');
  await expect(page.getByTestId('result-plan')).toBeVisible();
  await page.getByRole('button', { name: 'Retry location' }).click();
  await page.evaluate(() => window.resolveGps(1, null));
  await expect(page.getByTestId('gps-accuracy-warning')).toContainText('not been verified');
  await page.getByRole('button', { name: 'Choose a fixed start' }).click();
  await expect(page.getByTestId('button-start-fixture-area')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('gps-accuracy-warning')).toHaveCount(0);
  await page.getByTestId('button-start-gps').click();
  await page.getByTestId('button-plan-route').click();
  await page.getByTestId('button-start-fixture-area').click();
  await page.evaluate(() => window.resolveGps(2, 500));
  await expect(page.getByTestId('gps-accuracy-warning')).toHaveCount(0);
  await page.getByTestId('button-plan-route').click();
  await expect(page.getByTestId('result-plan')).toBeVisible();
  await expect(page.getByTestId('gps-accuracy-warning')).toHaveCount(0);
  state.assertClean();
});

test('nearby warns, retries accurately and supports browsing fixed starts', async ({ page }) => {
  const state = await openApp(page);
  await page.getByTestId('button-find-nearby').click();
  await page.evaluate(() => window.resolveGps(0, 400));
  await expect(page.getByTestId('nearby-tour-fixture-curated')).toBeVisible();
  await expect(page.getByTestId('gps-accuracy-warning')).toContainText('400 metres');
  await page.getByRole('button', { name: 'Retry location' }).click();
  await page.evaluate(() => window.resolveGps(1, 20));
  await expect(page.getByTestId('nearby-tour-fixture-curated')).toBeVisible();
  await expect(page.getByTestId('gps-accuracy-warning')).toHaveCount(0);
  await page.getByTestId('button-find-nearby').click();
  await page.evaluate(() => window.resolveGps(2, undefined));
  await expect(page.getByTestId('gps-accuracy-warning')).toContainText('not been verified');
  await page.getByRole('button', { name: 'Browse walks by starting point' }).click();
  await expect(page.getByTestId('gps-accuracy-warning')).toHaveCount(0);
  await expect(page.getByTestId('card-tour-fixture-curated')).toBeVisible();
  state.assertClean();
});

test('curated route retry and tour-start fallback replace GPS state', async ({ page }) => {
  const state = await openApp(page);
  await page.route('**/routed-foot/route/**', route => {
    const points = new URL(route.request().url()).pathname.split('/').at(-1).split(';').map(p => p.split(',').map(Number));
    return route.fulfill({ json: { code: 'Ok', waypoints: points.map(location => ({ location })), routes: [{ distance: 500, duration: 550, geometry: { type: 'LineString', coordinates: points } }] } });
  });
  await page.getByTestId('card-tour-fixture-curated').click();
  await page.getByTestId('button-start-walking-route').click();
  await page.evaluate(() => window.resolveGps(0, 300));
  await expect(page.getByTestId('gps-accuracy-warning')).toContainText('300 metres');
  await expect(page.getByTestId('status-route-ready')).toContainText('your location');
  await expect(page.getByTestId('gps-accuracy-warning')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry location' })).toBeVisible();
  await expect(page.getByTestId('gps-accuracy-warning').getByRole('button', { name: 'Show walking route' })).toBeVisible();
  await page.getByRole('button', { name: 'Retry location' }).click();
  await page.evaluate(() => window.resolveGps(1, null));
  await expect(page.getByTestId('gps-accuracy-warning')).toContainText('not been verified');
  await page.getByTestId('gps-accuracy-warning').getByRole('button', { name: 'Show walking route' }).click();
  await expect(page.getByTestId('status-route-ready')).toContainText('the tour start');
  await expect(page.getByTestId('gps-accuracy-warning')).toHaveCount(0);
  state.assertClean();
});

test('GPS accuracy is optional, validated, and preserves the coordinates-only API', async ({ page }) => {
  await page.goto('/tests/walk-browser/gps-accuracy-fixture.html');
  const result = await page.evaluate(async () => {
    const { getPosition, getPositionWithAccuracy } = await import('/src/browser-helpers.ts');
    let accuracy;
    let options;
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
      getCurrentPosition(success, _error, opts) { options = opts; success({ coords: { latitude: 55.86, longitude: -4.25, accuracy } }); },
    } });
    const results = [];
    for (accuracy of [25, 0, undefined, -1, NaN, Infinity, 250]) results.push(await getPositionWithAccuracy());
    const plain = await getPosition();
    return { results, plain, options };
  });
  expect(result.results.map(p => p.accuracy)).toEqual([25, 0, null, null, null, null, 250]);
  expect(result.plain).toEqual({ lat: 55.86, lon: -4.25 });
  expect(result.options).toEqual({ enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
});

test('poor estimated accuracy offers retry and fixed-start actions', async ({ page }) => {
  await page.goto('/tests/walk-browser/gps-accuracy-fixture.html');
  const warning = page.getByTestId('gps-accuracy-warning');
  await expect(warning).toContainText('estimates');
  await expect(warning).toContainText('251 metres');
  await page.getByRole('button', { name: 'Choose a fixed start' }).click();
  await expect(page.locator('output')).toHaveText('fixed');
  await page.getByRole('button', { name: 'Retry location' }).click();
  await expect(page.locator('output')).toHaveText('retried');
  await expect(warning).toContainText('did not provide a usable accuracy estimate');
  const states = await page.evaluate(async () => {
    const { isGpsAccuracyPoor } = await import('/src/GpsAccuracyWarning.tsx');
    return [undefined, null, -1, NaN, Infinity, 0, 100, 100.1].map(isGpsAccuracyPoor);
  });
  expect(states).toEqual([false, false, false, false, false, false, false, true]);
});

test('nearby reranks refreshed walks without requesting location again', async ({ page }) => {
  const state = await openApp(page);
  await page.getByTestId('button-find-nearby').click();
  await page.evaluate(() => window.resolveGps(0, 20));
  await expect(page.getByTestId('nearby-tour-fixture-curated')).toBeVisible();
  state.refreshWalks = ([walk]) => [walk, {
    ...walk, id: 'new-walk', title: 'A closer walk',
    stops: [{ ...walk.stops[0], lat: 55.8625, lon: -4.249 }, walk.stops[1]],
  }];
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('.nearby-result').first()).toContainText('A closer walk');
  state.refreshWalks = () => [];
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByTestId('status-location')).toContainText('no curated walks');
  await expect(page.locator('.nearby-result')).toHaveCount(0);
  expect(await page.evaluate(() => window.gpsCalls.length)).toBe(1);
  state.assertClean();
});

test('curated route rejects missing duration before rendering metrics', async ({ page }) => {
  const state = await openApp(page);
  await page.route('**/routed-foot/route/**', route => route.fulfill({ json: {
    code: 'Ok', routes: [{ distance: 100, geometry: { type: 'LineString', coordinates: [[-4, 55], [-4, 56]] } }],
  } }));
  await page.getByTestId('card-tour-fixture-curated').click();
  await page.getByTestId('button-route-tour-start').click();
  await expect(page.getByTestId('status-route-error')).toBeVisible();
  await expect(page.getByTestId('status-route-ready')).toHaveCount(0);
  state.assertClean();
});
