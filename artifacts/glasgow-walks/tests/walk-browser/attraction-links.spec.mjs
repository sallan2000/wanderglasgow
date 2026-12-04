import { test, expect } from '@playwright/test';

async function open(page) {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
  await page.goto('/tests/walk-browser/link-fixture.html');
}

test('validation keeps optional IDs and rejects malformed values', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(() => {
    const { walk, validateWalk } = window.linkFixture;
    const run = id => {
      const input = structuredClone(walk);
      if (id === undefined) delete input.stops[0].attractionId;
      else input.stops[0].attractionId = id;
      try { return { stop: validateWalk(input).stops[0] }; }
      catch (error) { return { error: error.message }; }
    };
    return [undefined, 'x', 'a'.repeat(200), ' ', '😀'.repeat(200), '', 'a'.repeat(201), '😀'.repeat(201), 123, null, '\u0000', '\ud800', '\udfff', 'a\ud800b'].map(run);
  });
  expect(result[0].stop).not.toHaveProperty('attractionId');
  expect(result[1].stop.attractionId).toBe('x');
  expect(result[2].stop.attractionId).toHaveLength(200);
  expect(result[3].stop.attractionId).toBe(' ');
  expect(result[4].stop.attractionId).toBe('😀'.repeat(200));
  for (const r of result.slice(5)) expect(r.error).toContain('attraction ID');
});

test('explicit linking preserves snapshot, route metrics and missing links until saved', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('walk-link-suggestion-0')).toContainText('cat-id');
  await expect(page.getByTestId('walk-link-suggestion-2')).toHaveCount(0);
  await expect(page.getByTestId('walk-link-status-1')).toContainText('missing-id is missing');
  await expect(page.getByTestId('walk-select-link-0')).toHaveValue('');
  expect(await page.evaluate(() => window.linkFixture.state.saves)).toBe(0);
  await page.getByTestId('walk-select-link-0').selectOption('other-id');
  await expect(page.getByTestId('walk-link-status-0')).toContainText('Different place');
  await expect(page.getByTestId('walk-status-metrics')).toContainText('2.4 km · 32 min');
  await page.getByTestId('walk-input-snap-reviewed').check();
  await page.getByTestId('walk-button-publish').click();
  const saved = await page.evaluate(() => window.linkFixture.state.saveInputs[0]);
  expect(saved.stops[0]).toEqual({ name: '  Cathedral ', place: 'Original address', lat: 55.862, lon: -4.234, story: 'Original cathedral story', access: { stepFree: 'yes', accessibleToilet: 'no', seating: 'unknown', notes: 'Keep access' }, attractionId: 'other-id' });
  expect(saved.stops[1].attractionId).toBe('missing-id');
  const validated = await page.evaluate(input => window.linkFixture.validateWalk(input), saved);
  expect(validated.stops[0]).toEqual({ ...saved.stops[0], name: 'Cathedral' });
  expect(validated.stops[1].attractionId).toBe('missing-id');
  expect(saved.distanceKm).toBe(2.4);
  expect(saved.minutes).toBe(32);
  expect(await page.evaluate(() => window.linkFixture.state.requests.length)).toBe(0);
});

test('unlink and adding a catalogue stop updates only the chosen identifiers', async ({ page }) => {
  await open(page);
  await page.getByTestId('walk-select-link-1').selectOption('');
  await expect(page.getByTestId('walk-link-status-1')).toContainText('Not linked');
  await page.getByTestId('walk-button-add-stop-other-id').click();
  await expect(page.getByTestId('walk-select-link-3')).toHaveValue('other-id');
  await page.getByTestId('walk-button-save-draft').click();
  const saved = await page.evaluate(() => window.linkFixture.state.saveInputs[0]);
  expect(saved.stops[1]).not.toHaveProperty('attractionId');
  expect(saved.stops[3].attractionId).toBe('other-id');
});

test('unlink works during catalogue outage without changing snapshot or metrics', async ({ page }) => {
  await open(page);
  await page.goto('/tests/walk-browser/link-fixture.html?outage');
  await expect(page.getByTestId('walk-select-link-1')).toBeDisabled();
  await expect(page.getByTestId('walk-link-status-1')).toContainText('catalogue unavailable');
  await page.getByTestId('walk-button-unlink-1').click();
  await expect(page.getByTestId('walk-link-status-1')).toContainText('Not linked');
  await expect(page.getByTestId('walk-status-metrics')).toContainText('2.4 km · 32 min');
  await page.getByTestId('walk-input-snap-reviewed').check();
  await page.getByTestId('walk-button-publish').click();
  const saved = await page.evaluate(() => window.linkFixture.state.saveInputs[0]);
  expect(saved.stops[1]).toEqual({ name: 'Square', place: 'Square', lat: 55.86, lon: -4.25, story: 'Original square story' });
  expect(saved.stops[0].access.notes).toBe('Keep access');
  expect(saved.distanceKm).toBe(2.4);
  expect(saved.minutes).toBe(32);
});

test('stale locations are advisory until explicitly updated and remeasured', async ({ page }) => {
  await open(page);
  await page.getByTestId('walk-select-link-0').selectOption('cat-id');
  await expect(page.getByTestId('walk-location-warning-0')).toHaveCount(0);
  await page.getByTestId('walk-select-link-0').selectOption('other-id');
  await expect(page.getByTestId('walk-location-warning-0')).toContainText('55.862, -4.234');
  await expect(page.getByTestId('walk-location-warning-0')).toContainText('55.8, -4.1');
  await page.getByTestId('walk-button-update-location-0').click();
  await expect(page.getByTestId('walk-location-warning-0')).toHaveCount(0);
  await expect(page.getByTestId('walk-status-metrics')).toContainText('Not measured');
  await page.getByTestId('walk-button-publish').click();
  await expect.poll(() => page.evaluate(() => window.linkFixture.state.requests.length)).toBe(1);
  expect(await page.evaluate(() => window.linkFixture.state.saves)).toBe(0);
  const measuredStop = await page.evaluate(() => window.linkFixture.state.requests[0].stops[0]);
  expect(measuredStop).toMatchObject({ lat: 55.8, lon: -4.1, story: 'Original cathedral story', place: 'Original address', access: { notes: 'Keep access' } });
  await page.evaluate(() => window.linkFixture.state.requests[0].reject(new Error('offline')));
  await expect(page.getByTestId('walk-status-save-error')).toContainText('could not be measured');
  expect(await page.evaluate(() => window.linkFixture.state.saves)).toBe(0);
  await page.getByTestId('walk-button-publish').click();
  await expect.poll(() => page.evaluate(() => window.linkFixture.state.requests.length)).toBe(2);
  await page.evaluate(() => window.linkFixture.state.requests[1].resolve({ distanceKm: 3.1, minutes: 41, geometry: null, snapAssessment: { maxDistanceMeters: 0, distantIndices: [], unverifiedIndices: [] } }));
  await expect.poll(() => page.evaluate(() => window.linkFixture.state.saves)).toBe(1);
  const saved = await page.evaluate(() => window.linkFixture.state.saveInputs[0]);
  expect(saved.stops[0]).toMatchObject({ lat: 55.8, lon: -4.1, story: 'Original cathedral story', place: 'Original address', access: { notes: 'Keep access' } });
  expect([saved.distanceKm, saved.minutes]).toEqual([3.1, 41]);
});

test('draft updates clear metrics; unpublished and unavailable links are handled explicitly', async ({ page }) => {
  await open(page);
  await page.getByTestId('walk-select-link-0').selectOption('draft-other');
  await expect(page.getByTestId('walk-link-status-0')).toContainText('unpublished');
  await expect(page.getByTestId('walk-location-warning-0')).toContainText('unpublished');
  await page.getByTestId('walk-button-update-location-0').click();
  await page.getByTestId('walk-button-save-draft').click();
  const saved = await page.evaluate(() => window.linkFixture.state.saveInputs[0]);
  expect([saved.distanceKm, saved.minutes]).toEqual([0, 0]);
  expect(saved.stops[0]).toMatchObject({ lat: 55.81, lon: -4.11, story: 'Original cathedral story' });
  for (const status of ['outage', 'loading']) {
    await page.goto(`/tests/walk-browser/link-fixture.html?linked&${status}`);
    await expect(page.getByTestId('walk-link-status-0')).toContainText('catalogue unavailable');
    await expect(page.getByTestId('walk-button-update-location-0')).toHaveCount(0);
    await expect(page.getByTestId('walk-status-metrics')).toContainText('2.4 km');
  }
});

test('reorder and real validation preserve each stop ID through a round trip', async ({ page }) => {
  await open(page);
  await page.getByTestId('walk-select-link-0').selectOption('cat-id');
  await page.getByTestId('walk-button-down-0').click();
  await page.getByTestId('walk-button-save-draft').click();
  const result = await page.evaluate(() => {
    const input = window.linkFixture.state.saveInputs[0];
    const once = window.linkFixture.validateWalk(input);
    return window.linkFixture.validateWalk(JSON.parse(JSON.stringify(once)));
  });
  expect(result.stops.map(stop => stop.attractionId)).toEqual(['missing-id', 'cat-id', undefined]);
  expect(result.stops[1].name).toBe('Cathedral');
  expect(result.stops[1].story).toBe('Original cathedral story');
  expect(result.stops[1].access.notes).toBe('Keep access');
});
