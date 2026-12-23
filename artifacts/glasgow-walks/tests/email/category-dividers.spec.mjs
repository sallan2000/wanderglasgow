import { test, expect } from '@playwright/test';
import { isolateEmail } from './network.mjs';
import { mkdirSync } from 'node:fs';

const names = ['History', 'Art', 'Architecture', 'Music', 'Parks', 'Food', 'Science'];
const widths = [1280, 869, 761, 760, 375, 320, 869]; // resize back across both breakpoints

for (const count of [1, 4, 5, 7]) {
  test(`${count} categories retain continuous separators on resize`, async ({ page }) => {
    const state = await isolateEmail(page);
    state.categories = names.slice(0, count).map(name => ({ name }));
    await page.goto('/tests/email/index.html');
    const list = page.locator('.theme-list');
    const buttons = list.locator('.theme-button');
    await expect(buttons).toHaveCount(count);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      const layout = await list.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const listStyle = getComputedStyle(el);
        return { rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
          overflow: listStyle.overflow, line: listStyle.borderTopColor,
          top: listStyle.borderTopWidth, bottom: listStyle.borderBottomWidth,
          items: [...el.children].map(button => {
            const r = button.getBoundingClientRect(), s = getComputedStyle(button);
            const v = getComputedStyle(button, '::before'), h = getComputedStyle(button, '::after');
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom,
              paddingLeft: parseFloat(s.paddingLeft), paddingRight: parseFloat(s.paddingRight),
              vertical: { content: v.content, left: v.left, width: v.width, color: v.backgroundColor, top: v.top, bottom: v.bottom },
              horizontal: { content: h.content, top: h.top, height: h.height, color: h.backgroundColor, left: h.left, width: h.width } };
          }) };
      });
      expect(layout.overflow).toBe('hidden');
      expect(layout.top).toBe('1px'); expect(layout.bottom).toBe('1px');
      for (const item of layout.items) {
        expect(item.left).toBeGreaterThanOrEqual(layout.rect.left - 0.1);
        expect(item.right).toBeLessThanOrEqual(layout.rect.right + 0.1);
        expect(item.paddingLeft).toBeGreaterThanOrEqual(14);
        expect(item.paddingRight).toBeGreaterThanOrEqual(10);
        expect(item.vertical).toEqual({ content: '""', left: '-1px', width: '1px', color: layout.line, top: '0px', bottom: '0px' });
        expect(item.horizontal).toEqual({ content: '""', top: '-1px', height: '1px', color: layout.line, left: '0px', width: `${width}px` });
      }
      // Each occupied cell after the first column/row gets exactly one rule;
      // outer-edge rules are clipped, including the incomplete final row.
      const firstTop = layout.items[0].top, firstLeft = layout.items[0].left;
      for (const item of layout.items) {
        if (item.left > firstLeft + 1) expect(layout.items.some(other => Math.abs(other.right - item.left) < 1 && Math.abs(other.top - item.top) < 1)).toBe(true);
        if (item.top > firstTop + 1) expect(layout.items.some(other => Math.abs(other.bottom - item.top) < 1 && Math.abs(other.left - item.left) < 1)).toBe(true);
      }
      expect(await page.locator('body').evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(width);
      if (count === 7 && (width === 869 || width === 375) && process.env.CATEGORY_SCREENSHOTS) {
        mkdirSync(process.env.CATEGORY_SCREENSHOTS, { recursive: true });
        await page.locator('#themes').screenshot({ path: `${process.env.CATEGORY_SCREENSHOTS}/after-${width}.png`, animations: 'disabled' });
      }
    }
    await buttons.first().focus();
    const selectedName = await buttons.first().locator('.theme-name').textContent();
    await page.keyboard.press('Enter');
    await expect(buttons.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#walks h2')).toHaveText(`${selectedName} walks.`);
    await page.getByTestId('button-clear-filter').click();
    await expect(buttons.first()).toHaveAttribute('aria-pressed', 'false');
    state.assertClean();
  });
}

test('divider color follows dark theme and active state', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const state = await isolateEmail(page);
  state.categories = names.map(name => ({ name }));
  await page.setViewportSize({ width: 375, height: 900 });
  await page.goto('/tests/email/index.html');
  await expect(page.locator('.theme-button')).toHaveCount(7);
  // The email fixture mounts App without the production ThemeProvider.
  await page.locator('html').evaluate(el => el.classList.add('dark'));
  const button = page.locator('.theme-button').nth(2);
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  const colors = await button.evaluate(el => ({ line: getComputedStyle(el).getPropertyValue('--line').trim(),
    divider: getComputedStyle(el, '::before').backgroundColor,
    horizontal: getComputedStyle(el, '::after').backgroundColor,
    background: getComputedStyle(el).backgroundColor }));
  expect(colors.line).toBe('#4a433a');
  expect(colors.divider).toBe('rgb(74, 67, 58)');
  expect(colors.horizontal).toBe(colors.divider);
  expect(colors.background).not.toBe(colors.divider);
  if (process.env.CATEGORY_SCREENSHOTS) await page.locator('#themes').screenshot({ path: `${process.env.CATEGORY_SCREENSHOTS}/after-375-dark.png`, animations: 'disabled' });
  state.assertClean();
});
