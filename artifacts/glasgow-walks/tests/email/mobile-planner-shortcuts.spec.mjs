import { test, expect } from '@playwright/test';
import { isolateEmail } from './network.mjs';

test('mobile shortcuts retain settings, planning and keyboard map access', async ({ page, baseURL }) => {
  const state = await isolateEmail(page, baseURL);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/tests/email/index.html');
  await page.getByTestId('button-mode-theme').click();
  const early = page.getByTestId('button-plan-route-early');
  await expect(early).toBeDisabled();
  await page.getByTestId('button-theme-history').click();
  await page.getByTestId('button-start-fixture-area').click();
  await page.getByTestId('button-radius-10').click();
  await page.getByTestId('button-stops-1').click();
  await expect(page.getByText(/Current settings:/)).toContainText('15 km maximum walk; Up to 1 stop');
  await expect(page.getByTestId('checkbox-step-free')).toBeVisible();
  await expect(page.getByTestId('text-privacy')).toContainText('never stored');
  await expect(early).toBeEnabled();
  await early.click();
  await expect(page.getByTestId('text-plan-summary')).toContainText('1 stops');
  await expect(page.getByTestId('stop-plan-fixture-stop-1')).toBeVisible();
  expect(state.routingRequests[0].points[0]).toEqual([-4.2501, 55.863]);
  const jumps = page.getByRole('link', { name: 'Skip to your walk map' });
  await expect(jumps).toHaveCount(2);
  for (const target of [jumps.nth(0), jumps.nth(1), page.getByRole('link', { name: 'Privacy and distance details' }), page.getByTestId('toggle-privacy-details')]) {
    await expect(target).toBeVisible();
    const box = await target.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  }
  const jump = page.getByRole('link', { name: 'Skip to your walk map' }).first();
  await jump.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#planned-walk-map')).toBeFocused();
  await expect(page.locator('#planned-walk-map')).toBeInViewport();
  await expect(page.getByTestId('text-plan-disclaimer')).toBeVisible();
  await expect(page.getByTestId('button-plan-route')).toBeEnabled();
  expect(await page.locator('body').evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(320);
  // A settings chip keeps the completed walk visible and announces that the
  // shown result still uses the old settings, instead of wiping it with no warning.
  await page.getByTestId('button-stops-2').click();
  const changed = page.getByTestId('status-planner-settings-changed');
  await expect(page.locator('[data-testid="button-plan-route-early"] + [data-testid="status-planner-settings-changed"]')).toHaveCount(1);
  await expect(changed).toHaveAttribute('role', 'status');
  await expect(changed).toContainText('settings have changed');
  await expect(changed).toContainText('plan again');
  await expect(page.getByTestId('result-plan')).toBeVisible();
  await expect(page.getByTestId('text-plan-summary')).toContainText('1 stops');
  await expect(jumps).toHaveCount(2);
  // Persistent, not a timed toast: another settings change keeps the notice.
  await page.getByTestId('button-radius-5').click();
  await expect(changed).toContainText('settings have changed');
  await expect(page.getByTestId('result-plan')).toBeVisible();
  // Only a successful new run replaces the result and clears the notice.
  await early.click();
  await expect(page.getByTestId('text-plan-summary')).toContainText('2 stops');
  await expect(changed).toHaveText('');
  state.assertClean();
});

for (const failFirst of [false, true]) {
  test(`early action shows delayed ${failFirst ? 'failure and recovery retry' : 'success'} on mobile`, async ({ page, baseURL }) => {
    const state = await isolateEmail(page, baseURL);
    let release;
    let reached;
    const pending = new Promise(resolve => { release = resolve; });
    const requestReached = new Promise(resolve => { reached = resolve; });
    let first = true;
    await page.route('https://routing.openstreetmap.de/**', async route => {
      if (!first) return route.fallback();
      first = false;
      reached();
      await pending;
      if (failFirst) return route.fulfill({ status: 503, body: 'Service unavailable' });
      return route.fallback();
    });
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('/tests/email/index.html');
    await page.getByTestId('button-mode-nearby').click();
    await page.getByTestId('button-start-fixture-area').click();
    const early = page.getByTestId('button-plan-route-early');
    await early.evaluate(el => el.scrollIntoView({ block: 'center' }));
    await early.click();
    await requestReached;
    const feedback = page.getByTestId('status-planner-early');
    await expect(feedback).toHaveAttribute('aria-live', 'polite');
    await expect(feedback).toContainText('Planning your walk');
    await expect(feedback).toBeInViewport();
    await expect(early).toBeDisabled();
    release();
    if (failFirst) {
      await expect(feedback).toContainText('View details and recovery options');
      await expect(feedback).toBeInViewport();
      const errorText = await page.getByTestId('status-planner-error').innerText();
      expect(errorText).toContain((await feedback.innerText()).replace('View details and recovery options', '').trim());
      const recoveryLink = feedback.getByRole('link', { name: 'View details and recovery options' });
      await recoveryLink.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('status-planner-error')).toBeFocused();
      await expect(page.getByTestId('panel-planner-recovery')).toBeInViewport();
      await page.getByTestId('button-planner-retry-recovery').click();
      await expect(page.getByTestId('result-plan')).toBeVisible();
      await expect(page.getByTestId('status-planner-error')).toHaveCount(0);
      await early.evaluate(el => el.scrollIntoView({ block: 'center' }));
    }
    await expect(feedback).toContainText('Your walk is ready');
    await expect(feedback).toBeInViewport();
    const resultLink = feedback.getByRole('link', { name: 'View your walk' });
    await resultLink.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('result-plan')).toBeFocused();
    await expect(page.getByTestId('result-plan')).toBeInViewport();
    await expect(page.getByTestId('stop-plan-fixture-stop-1')).toBeVisible();
    state.assertClean();
  });
}
