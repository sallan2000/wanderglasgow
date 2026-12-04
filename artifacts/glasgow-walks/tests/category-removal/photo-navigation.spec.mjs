import { test, expect } from '@playwright/test';

async function setup(page, user = 'fixture-admin-a') {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS', 'Content-Type': 'application/json', 'Content-Range': '0-0/1', 'Access-Control-Expose-Headers': 'Content-Range' };
  const state = { hold: false, release: null, writes: 0, logout: 0, unexpected: [] };
  await page.addInitScript(user => localStorage.setItem('glasgow-walks-admin', JSON.stringify({ access_token: 'fixture-token-a', refresh_token: 'fixture-refresh-a', token_type: 'bearer', expires_at: 4102444800, expires_in: 3600, user: { id: user, aud: 'authenticated', role: 'authenticated', email: 'a@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } })), user);
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url()), method = req.method();
    if (url.hostname === '127.0.0.1') return route.continue();
    if (url.hostname !== 'supabase.fixture.invalid') { if (!['fonts.googleapis.com', 'unpkg.com'].includes(url.hostname)) state.unexpected.push(url.href); return route.abort(); }
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (url.pathname.endsWith('/rpc/is_attraction_admin')) return route.fulfill({ headers: cors, json: true });
    if (url.pathname.endsWith('/rpc/list_attraction_category_usage')) return route.fulfill({ headers: cors, json: [{ category_name: 'Art', attraction_count: 0, curated_walk_count: 0 }] });
    if (url.pathname === '/auth/v1/logout') { state.logout++; return route.fulfill({ status: 204, headers: cors }); }
    if (url.pathname === '/auth/v1/token') return route.fulfill({ headers: cors, json: { access_token: 'fixture-token-b', refresh_token: 'fixture-refresh-b', token_type: 'bearer', expires_at: 4102444800, expires_in: 3600, user: { id: 'fixture-admin-b', aud: 'authenticated', role: 'authenticated', email: 'b@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } } });
    if (url.pathname.startsWith('/storage/v1/object/public/')) return route.fulfill({ status: 404, headers: cors });
    if (url.pathname === '/rest/v1/glasgow_attractions') return route.fulfill({ headers: cors, json: [] });
    if (url.pathname === '/rest/v1/glasgow_attraction_categories') {
      if (method === 'PATCH') { state.writes++; return route.fulfill({ headers: cors, json: [] }); }
      if (url.searchParams.get('select')?.includes('image_key')) {
        if (state.hold) await new Promise(resolve => { state.release = resolve; });
        try { return await route.fulfill({ headers: cors, json: [{ name: 'Art', image_key: `categories/${'a'.repeat(64)}/11111111-1111-4111-8111-111111111111.png`, image_alt: 'Original', image_credit: null, image_version: 'v1' }] }); } catch { return; }
      }
      return route.fulfill({ headers: cors, json: [{ name: 'Art' }] });
    }
    state.unexpected.push(`${method} ${url.pathname}`); return route.abort();
  });
  return state;
}
const unload = page => page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
async function open(page, query = '?portal') {
  await page.goto(`/tests/category-removal/index.html${query}`);
  await page.getByTestId('button-manage-categories').click();
  await page.getByRole('button', { name: 'Edit Art photo' }).click();
}

test('draft guards toggle, section, signout and beforeunload; styles do not collide', async ({ page }) => {
  const state = await setup(page);
  await open(page);
  const editor = page.getByRole('region', { name: 'Photo for Art' });
  await expect(editor.getByLabel('Alternative text (required)')).toBeVisible();
  expect(await unload(page)).toBe(false);
  await editor.getByLabel('Alternative text (required)').fill('Draft caption');
  expect(await unload(page)).toBe(true);
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByTestId('button-manage-categories').click();
  await expect(editor.getByLabel('Alternative text (required)')).toHaveValue('Draft caption');
  for (const action of ['admin-tab-walks', 'button-signout']) {
    await page.getByTestId(action).click();
    await expect(page.getByTestId('dialog-discard-starting-area-section')).toContainText('category photo');
    await page.getByTestId('button-keep-starting-area-edits').click();
    await expect(editor.getByLabel('Alternative text (required)')).toHaveValue('Draft caption');
  }
  expect(state.logout).toBe(0);
  expect(await editor.evaluate(el => getComputedStyle(el).position)).not.toBe('relative');
  page.once('dialog', dialog => dialog.accept());
  await page.getByTestId('button-manage-categories').click();
  await expect(editor).toHaveCount(0);
  expect(await unload(page)).toBe(false);
  expect(state.unexpected).toEqual([]);
});

for (const action of ['admin-tab-walks', 'button-signout']) {
  test(`confirming discard permits ${action}`, async ({ page }) => {
    const state = await setup(page);
    await open(page);
    await page.getByLabel('Alternative text (required)').fill('Draft');
    await page.getByTestId(action).click();
    await page.getByTestId('button-discard-starting-area-edits').click();
    if (action === 'button-signout') await expect.poll(() => state.logout).toBe(1);
    else await expect(page.getByTestId('admin-tab-walks')).toHaveAttribute('aria-pressed', 'true');
  });
}

test('in-flight load blocks navigation, signout, toggle and unload', async ({ page }) => {
  const state = await setup(page); state.hold = true;
  await open(page);
  await expect.poll(() => !!state.release).toBe(true);
  await expect(page.getByTestId('admin-tab-walks')).toBeDisabled();
  await expect(page.getByTestId('button-signout')).toBeDisabled();
  expect(await unload(page)).toBe(true);
  await page.getByTestId('button-manage-categories').click();
  await expect(page.getByRole('region', { name: 'Photo for Art' })).toBeVisible();
  state.release();
  await expect(page.getByLabel('Alternative text (required)')).toBeVisible();
  await expect(page.getByTestId('admin-tab-walks')).toBeEnabled();
  expect(await unload(page)).toBe(false);
  expect(state.unexpected).toEqual([]);
});

test('editor refuses a different current account from its owner', async ({ page }) => {
  const state = await setup(page, 'fixture-admin-b');
  await open(page, '?attractions');
  const editor = page.getByRole('region', { name: 'Photo for Art' });
  await expect(editor.getByRole('alert')).toContainText('session changed');
  await expect(editor.getByLabel('Alternative text (required)')).toHaveCount(0);
  expect(state.writes).toBe(0);
  expect(state.unexpected).toEqual([]);
});

test('account transition after editing cannot write under the new account', async ({ page }) => {
  const state = await setup(page);
  await open(page, '?attractions');
  const editor = page.getByRole('region', { name: 'Photo for Art' });
  await editor.getByLabel('Alternative text (required)').fill('Original owner draft');
  await page.evaluate(async () => {
    await window.fixtureAuth.signOut({ scope: 'local' });
    await window.fixtureAuth.signInWithPassword({ email: 'b@example.invalid', password: 'fixture-only' });
  });
  await editor.getByRole('button', { name: 'Save photo' }).click();
  await expect(editor.getByRole('alert')).toContainText('session changed');
  await expect(editor.getByLabel('Alternative text (required)')).toHaveValue('Original owner draft');
  expect(state.writes).toBe(0);
  expect(state.unexpected).toEqual([]);
});
