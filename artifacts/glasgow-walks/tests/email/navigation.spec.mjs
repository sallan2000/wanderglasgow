import { test, expect } from '@playwright/test';
import { isolateEmail } from './network.mjs';

test('Open in Google Maps uses saved attraction coordinates', async ({ page }) => {
  const state = await isolateEmail(page);
  await page.goto('/tests/email/index.html');
  await page.getByTestId('card-tour-fixture-curated').click();
  await expect(page.getByTestId('section-itinerary-actions')).toHaveCount(0);
  await expect(page.getByTestId('dialog-tour-fixture-curated').locator('.google-maps-navigation')).toHaveCount(1);

  const navigationLinks = [
    page.getByTestId('button-open-tour-navigation'),
  ];
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    for (const link of navigationLinks) {
      await expect(link).toHaveAttribute(
        'href',
        /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1/,
      );
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      await expect(link).toHaveText('Open in Google Maps');

      const url = new URL(await link.getAttribute('href'));
      expect(url.hostname).toBe('www.google.com');
      expect(url.searchParams.get('origin')).toBe('55.864200,-4.251800');
      expect(url.searchParams.get('destination')).toBe('55.865100,-4.256000');
      expect(url.searchParams.get('travelmode')).toBe('walking');
      expect(url.searchParams.has('waypoints')).toBe(false);
    }
  }
  state.assertClean();
});

test('hero map identifies its dashed path as illustrative', async ({ page }) => {
  const state = await isolateEmail(page);
  await page.goto('/tests/email/index.html');
  await expect(page.locator('.hero-route-label')).toHaveText('Illustrative route');
  await expect(page.getByRole('img', { name: /dashed path is illustrative, not a pedestrian route/ })).toBeVisible();
  state.assertClean();
});

test('homepage refinement keeps navigation and map labels on desktop and mobile', async ({ page }) => {
  const state = await isolateEmail(page);
  await page.goto('/tests/email/index.html');
  for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 812 }]) {
    await page.setViewportSize(viewport);
    const heading = page.locator('.hero h1');
    await expect(heading).toHaveText('Glasgow isbetter on foot.');
    await expect(heading.locator('em')).toHaveCount(0);
    await expect(page.locator('.hero-route-label')).toBeVisible();
    await expect(page.locator('.hero-landmark-name')).toHaveCount(6);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    await page.getByTestId('button-explore-walks').click();
    await expect(page.locator('#walks h2')).toHaveText('Explore the walks.');
  }
  state.assertClean();
});

test('planner shows a live summary of the selected walking limits', async ({ page }) => {
  const state = await isolateEmail(page);
  await page.goto('/tests/email/index.html');
  await page.getByTestId('button-mode-nearby').click();
  const summary = page.getByTestId('text-walk-settings');
  await expect(summary).toContainText('My location');
  await expect(summary).toContainText('Within 2 km on foot');
  await expect(summary).toContainText('5 km total');
  await expect(summary).toContainText('Up to 3');

  await expect(page.getByTestId('button-start-fixture-area')).toBeVisible();
  await page.getByTestId('button-start-fixture-area').click();
  await page.getByTestId('button-radius-10').click();
  await page.getByTestId('button-stops-6plus').click();
  await expect(summary).toContainText('Fixture starting area');
  await expect(summary).toContainText('Up to 10 km on foot');
  await expect(summary).toContainText('15 km total');
  await expect(summary).toContainText('As many as fit (6+)');
  state.assertClean();
});

test('curated privacy is distinct while planned itinerary remains unchanged', async ({ page }) => {
  const state = await isolateEmail(page);
  await page.goto('/tests/email/index.html');
  await page.getByTestId('card-tour-fixture-curated').click();
  const dialog = page.getByTestId('dialog-tour-fixture-curated');
  await expect(dialog).toContainText('Your location is shared only if you choose it');
  await expect(dialog).not.toContainText('Download shows');
  await page.getByTestId('button-dismiss-detail').click();

  await page.getByTestId('button-mode-nearby').click();
  await page.getByTestId('button-plan-route').click();
  await expect(page.getByTestId('text-plan-summary')).toContainText('700 m');
  const plannedCopy = (await page.getByTestId('text-itinerary-privacy').innerText()).trim();
  expect(plannedCopy).toContain('which may include GPS');
  expect(plannedCopy).toContain('not your file or stop stories');
  state.assertClean();
});

test('curated walk details close with Escape or an explicit close button', async ({ page }) => {
  const state = await isolateEmail(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tests/email/index.html');
  await page.getByTestId('card-tour-fixture-curated').click();

  const drawer = page.getByTestId('dialog-tour-fixture-curated');
  await expect(drawer).toBeVisible();
  expect(await drawer.evaluate(element => element.getBoundingClientRect().width)).toBeCloseTo(900, 1);
  await expect(page.getByTestId('button-close-detail')).toHaveCount(0);

  await page.getByTestId('overlay-tour-detail').click({ position: { x: 10, y: 10 } });
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(page.getByTestId('card-tour-fixture-curated')).toBeFocused();

  await page.getByTestId('card-tour-fixture-curated').click();
  const reopenedDrawer = page.getByTestId('dialog-tour-fixture-curated');
  await expect(reopenedDrawer).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await reopenedDrawer.evaluate(element => element.getBoundingClientRect().width)).toBeCloseTo(390, 1);
  await reopenedDrawer.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const closeAtBottom = page.getByTestId('button-close-detail-bottom');
  await expect(closeAtBottom).toBeInViewport();
  await closeAtBottom.click();
  await expect(reopenedDrawer).toHaveCount(0);

  state.assertClean();
});

test('long mobile routes show ordered Google Maps segments instead of an unsupported full link', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile',
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/tests/email/navigation-fixture.html');

  await expect(page.getByTestId('route-navigation')).toHaveCount(0);

  const segmentLinks = [
    page.getByTestId('route-navigation-segment-1'),
    page.getByTestId('route-navigation-segment-2'),
  ];
  await expect(page.getByTestId('route-navigation-segments')).toContainText(
    'This route is split to fit Google Maps.',
  );
  await expect(page.getByText('Google Maps calculates its own walking route between these stops; it may differ from the route shown here.')).toBeVisible();
  await expect(segmentLinks[0]).toContainText('Starting point → Stop 4');
  await expect(segmentLinks[1]).toContainText('Stop 4 → Stop 6');
  for (const link of segmentLinks) {
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }

  const first = new URL(await segmentLinks[0].getAttribute('href'));
  expect(first.searchParams.get('origin')).toBe('55.860000,-4.250000');
  expect(first.searchParams.get('waypoints')).toBe('55.861000,-4.251000|55.862000,-4.252000|55.863000,-4.253000');
  expect(first.searchParams.get('destination')).toBe('55.864000,-4.254000');

  const second = new URL(await segmentLinks[1].getAttribute('href'));
  expect(second.searchParams.get('origin')).toBe('55.864000,-4.254000');
  expect(second.searchParams.get('waypoints')).toBe('55.865000,-4.255000');
  expect(second.searchParams.get('destination')).toBe('55.866000,-4.256000');
  expect(await page.locator('body').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390);
});

test('mobile routes with three waypoints stay a single direct Google Maps link', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile',
    });
  });
  await page.goto('/tests/email/navigation-fixture.html?points=5');

  const directLink = page.getByTestId('route-navigation');
  await expect(directLink).toHaveAttribute('href', /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1/);
  await expect(page.getByTestId('route-navigation-segments')).toHaveCount(0);
  const url = new URL(await directLink.getAttribute('href'));
  expect(url.searchParams.get('waypoints')).toBe('55.861000,-4.251000|55.862000,-4.252000|55.863000,-4.253000');
  expect(url.searchParams.get('destination')).toBe('55.864000,-4.254000');
  await expect(page.getByText('Google Maps calculates its own walking route between these stops; it may differ from the route shown here.')).toBeVisible();
});

test('desktop routes use one Google Maps link up to nine waypoints', async ({ page }) => {
  await page.goto('/tests/email/navigation-fixture.html');

  const directLink = page.getByTestId('route-navigation');
  await expect(directLink).toHaveAttribute('href', /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1/);
  await expect(page.getByTestId('route-navigation-segments')).toHaveCount(0);
  expect(new URL(await directLink.getAttribute('href')).searchParams.get('waypoints'))
    .toBe('55.861000,-4.251000|55.862000,-4.252000|55.863000,-4.253000|55.864000,-4.254000|55.865000,-4.255000');
});

test('desktop routes exceeding nine waypoints are split into supported parts', async ({ page }) => {
  await page.goto('/tests/email/navigation-fixture.html?points=12');

  await expect(page.getByTestId('route-navigation')).toHaveCount(0);
  const segments = page.getByTestId('route-navigation-segments');
  await expect(segments).toBeVisible();
  const first = new URL(await page.getByTestId('route-navigation-segment-1').getAttribute('href'));
  const second = new URL(await page.getByTestId('route-navigation-segment-2').getAttribute('href'));
  expect(first.searchParams.get('waypoints').split('|')).toHaveLength(9);
  expect(first.searchParams.get('destination')).toBe('55.870000,-4.260000');
  expect(second.searchParams.get('origin')).toBe('55.870000,-4.260000');
  expect(second.searchParams.get('destination')).toBe('55.871000,-4.261000');
});
