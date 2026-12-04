import { test, expect } from '@playwright/test';

test('category photo save, conflict recovery, and removal preserve drafts', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('glasgow-walks-admin', JSON.stringify({ access_token: 'fixture-token-a', refresh_token: 'fixture-refresh-a', token_type: 'bearer', expires_at: 4102444800, expires_in: 3600, user: { id: 'fixture-admin-a', aud: 'authenticated', role: 'authenticated', email: 'a@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } })));
  const cors = { 'Access-Control-Allow-Origin': 'http://127.0.0.1:4185', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS', 'Content-Type': 'application/json' };
  let row = { name: 'Art', image_key: null, image_alt: null, image_credit: null, image_version: 'v1' };
  let conflict = false, missingSchema = true; const writes = []; const uploads = []; const unexpected = [];
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    if (url.hostname === '127.0.0.1') return route.continue();
    if (url.hostname === 'fonts.googleapis.com') return route.abort();
    if (url.hostname !== 'supabase.fixture.invalid') { unexpected.push(url.href); return route.abort(); }
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (url.pathname.endsWith('/rpc/list_attraction_category_usage')) return route.fulfill({ headers: cors, json: [{ category_name: 'Art', attraction_count: 1, curated_walk_count: 0 }, { category_name: 'History', attraction_count: 0, curated_walk_count: 0 }, { category_name: 'Sport', attraction_count: 0, curated_walk_count: 0 }] });
    if (url.pathname.startsWith('/storage/v1/object/attraction-images/') && method === 'POST') { uploads.push(url.pathname); return route.fulfill({ headers: cors, json: { Key: url.pathname } }); }
    if (url.pathname === '/rest/v1/glasgow_attraction_categories') {
      if (method === 'GET') {
        if (missingSchema) { missingSchema = false; return route.fulfill({ status: 400, headers: cors, json: { code: '42703', message: 'column image_key does not exist' } }); }
        return route.fulfill({ headers: cors, json: [row] });
      }
      if (method === 'PATCH') {
        writes.push({ version: url.searchParams.get('image_version'), body: request.postDataJSON() });
        if (conflict) { conflict = false; row = { ...row, image_alt: 'Other editor', image_version: 'v3' }; return route.fulfill({ headers: cors, json: [] }); }
        row = { ...row, ...request.postDataJSON(), image_version: `v${writes.length + 1}` };
        return route.fulfill({ headers: cors, json: [row] });
      }
    }
    if (url.pathname.startsWith('/storage/v1/object/public/')) return route.fulfill({ status: 404, headers: cors });
    unexpected.push(`${method} ${url.pathname}`); return route.abort();
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/tests/category-removal/index.html');
  await page.getByRole('button', { name: 'Edit Art photo' }).click();
  const editor = page.getByRole('region', { name: 'Photo for Art' });
  await expect(editor.getByRole('alert')).toContainText('category-images-upgrade.sql');
  await editor.getByRole('button', { name: 'Refresh photo and retry' }).click();
  await expect(editor.getByLabel('Alternative text (required)')).toBeVisible();
  expect(await editor.evaluate(el => el.getBoundingClientRect().right <= innerWidth)).toBe(true);
  const png = await page.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 2; return canvas.toDataURL('image/png').split(',')[1]; });
  await editor.getByLabel('Choose photo').setInputFiles({ name: 'image.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(editor.locator('img')).toBeVisible();
  await editor.getByRole('button', { name: 'Save photo' }).click();
  await expect(editor.getByRole('alert')).toContainText('Alternative text is required');
  expect(uploads).toHaveLength(0);
  await editor.getByLabel('Alternative text (required)').fill('A painting');
  await editor.getByLabel('Photo credit (optional)').fill('Artist');
  await editor.getByRole('button', { name: 'Save photo' }).click();
  await expect(editor.getByText('Photo saved.')).toBeVisible();
  expect(uploads[0]).toMatch(/categories\/[a-f0-9]{64}\/[a-f0-9-]+\.png$/);
  expect(writes[0].version).toBe('eq.v1');
  conflict = true;
  await editor.getByLabel('Alternative text (required)').fill('My draft');
  await editor.getByRole('button', { name: 'Save photo' }).click();
  await expect(editor.getByRole('alert')).toContainText('changed');
  await editor.getByRole('button', { name: 'Refresh photo and retry' }).click();
  await expect(editor.getByText('Other editor', { exact: false })).toBeVisible();
  await expect(editor.getByLabel('Alternative text (required)')).toHaveValue('My draft');
  await editor.getByRole('button', { name: 'Keep my draft against latest version' }).click();
  await editor.getByRole('button', { name: 'Save photo' }).click();
  await expect(editor.getByText('Photo saved.')).toBeVisible();
  expect(writes.at(-1).version).toBe('eq.v3');
  page.once('dialog', dialog => dialog.accept());
  await editor.getByRole('button', { name: 'Remove photo' }).click();
  await expect(editor.getByText('Photo removed.')).toBeVisible();
  expect(writes.at(-1).body).toEqual({ image_key: null, image_alt: null, image_credit: null });
  expect(unexpected).toEqual([]);
});
