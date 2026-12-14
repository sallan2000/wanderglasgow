import { test, expect } from '@playwright/test';
const key = `attractions/${'a'.repeat(64)}/11111111-1111-4111-8111-111111111111.png`;
const initial = { images: [{ key, alt: 'Original photo', credit: '' }], id: 'legacy', name: 'A legacy sight', description: 'Original description about a Glasgow sight.', place: 'City centre', theme: 'History', categories: ['History'], latitude: 55.8642, longitude: -4.2518, published: true, updated_at: '2026-10-01T00:00:00Z', image_object_key: key, image_alt: 'Original photo', image_credit: '' };
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,PATCH,POST,DELETE,OPTIONS', 'Access-Control-Expose-Headers': 'Content-Range' };

async function fixture(page, portal = false, row = initial) {
  const state = { row: { ...row }, missing: false, uploads: 0, writes: [], deletes: 0, holdDelete: false, deleteHeld: null, deleteReleased: false, holdPatch: false, patchHeld: null, reloads: 0, holdReload: false, reloadHeld: null, writeAuthIsA: [], uploadMode: 'ok', patchMode: 'ok', holdList: false, held: null, heldDone: false, uploadHeld: null, uploadReleased: false, uploadAuthenticatedAsA: false, errors: [], unexpected: [] };
  state.confirmRefresh = true; state.confirmMessages = []; state.preflightFailure = false; state.preflights = 0;
  page.on('dialog', dialog => {
    state.confirmMessages.push(dialog.message());
    return state.confirmRefresh ? dialog.accept() : dialog.dismiss();
  });
  page.on('pageerror', e => state.errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('glasgow-walks-admin', JSON.stringify({ access_token: 'fixture-token-a', refresh_token: 'fixture-refresh-a', token_type: 'bearer', expires_at: 4102444800, expires_in: 3600, user: { id: 'fixture-admin-a', aud: 'authenticated', role: 'authenticated', email: 'a@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } })));
  await page.route('**/*', async route => {
    const u = new URL(route.request().url()), method = route.request().method();
    if (u.hostname === '127.0.0.1') return route.continue();
    if (u.hostname === 'supabase.fixture.invalid') {
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (u.pathname === '/rest/v1/rpc/is_attraction_admin') return route.fulfill({ headers: cors, json: true });
      if (u.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: cors });
      if (u.pathname === '/auth/v1/token') return route.fulfill({ headers: cors, json: { access_token: 'fixture-token-b', refresh_token: 'fixture-refresh-b', token_type: 'bearer', expires_at: 4102444800, expires_in: 3600, user: { id: 'fixture-admin-b', aud: 'authenticated', role: 'authenticated', email: 'b@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } } });
      if (u.pathname === '/rest/v1/glasgow_attraction_categories') return route.fulfill({ headers: { ...cors, 'Content-Range': '0-0/1' }, json: [{ name: 'History' }] });
      if (u.pathname === '/rest/v1/glasgow_attractions') {
        if (method === 'GET' && u.searchParams.get('select') === 'images') {
          state.preflights++;
          if (state.preflightFailure) return route.fulfill({ status: 400, headers: cors, json: { code: '42703', message: 'column glasgow_attractions.images does not exist' } });
          return route.fulfill({ headers: cors, json: [{ images: state.row.images }] });
        }
        if (method === 'DELETE') {
          state.deletes++;
          if (state.holdDelete) await new Promise(resolve => { state.deleteHeld = resolve; });
          state.deleteReleased = true;
          return route.fulfill({ headers: cors, json: [{ id: initial.id }] });
        }
        if (method === 'PATCH') {
          state.writeAuthIsA.push(route.request().headers().authorization === 'Bearer fixture-token-a');
          const payload = route.request().postDataJSON(); state.writes.push({ payload, token: u.searchParams.get('updated_at') });
          if (state.holdPatch) await new Promise(resolve => { state.patchHeld = resolve; });
          if (state.patchMode === 'conflict') return route.fulfill({ headers: cors, json: [] });
          if (state.patchMode === 'ambiguous') { state.row = { ...state.row, ...payload, updated_at: '2026-10-03T00:00:00Z' }; return route.abort('failed'); }
          if (u.searchParams.get('updated_at') !== `eq.${state.row.updated_at}`) return route.fulfill({ headers: cors, json: [] });
          state.row = { ...state.row, ...payload, updated_at: '2026-10-04T00:00:00Z' };
          return route.fulfill({ headers: cors, json: state.row });
        }
        const copy = { ...state.row };
        if (u.searchParams.has('id')) {
          state.reloads++;
          if (state.holdReload) await new Promise(resolve => { state.reloadHeld = resolve; });
        }
        if (state.missing && u.searchParams.has('id')) return route.fulfill({ headers: { ...cors, 'Content-Range': '*/0' }, json: [] });
        const held = state.holdList && !u.searchParams.has('id');
        if (held) {
          state.holdList = false;
          await new Promise(resolve => { state.held = resolve; });
        }
        await route.fulfill({ headers: { ...cors, 'Content-Range': '0-0/1' }, json: [copy] });
        if (held) state.heldDone = true;
        return;
      }
      if (u.pathname.startsWith('/storage/v1/object/attraction-images/') && method === 'POST') {
        state.uploads++;
        state.uploadAuthenticatedAsA = route.request().headers().authorization === 'Bearer fixture-token-a';
        if (state.uploadMode === 'hold') {
          await new Promise(resolve => { state.uploadHeld = resolve; });
          state.uploadReleased = true;
        }
        if (state.uploadMode === 'reject') return route.fulfill({ status: 403, headers: cors, json: { statusCode: '403', error: 'Forbidden', message: 'denied' } });
        if (state.uploadMode === 'ambiguous') return route.abort('failed');
        try { return await route.fulfill({ headers: cors, json: { Key: u.pathname } }); } catch { return; }
      }
      if (u.pathname.startsWith('/storage/v1/object/public/')) return route.fulfill({ status: 404, headers: cors });
      state.unexpected.push(`${method} ${u.pathname}`); return route.abort();
    }
    if (['overpass.private.coffee', 'overpass-api.de', 'overpass.osm.ch'].includes(u.hostname)) return route.fulfill({ headers: cors, json: { elements: [] } });
    if (['fonts.googleapis.com', 'unpkg.com'].includes(u.hostname)) return route.abort();
    state.unexpected.push(`${method} ${u.hostname}${u.pathname}`); return route.abort();
  });
  await page.goto(`/tests/attraction-image/index.html${portal ? '?portal' : ''}`);
  await page.getByTestId('button-edit-legacy').click();
  return state;
}
async function choosePng(page) {
  const previousCount = await page.locator('.adm-image-card').count();
  const bytes = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = c.height = 5;
    const blob = await new Promise(resolve => c.toBlob(resolve, 'image/png'));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await page.locator('#photo-file').setInputFiles({ name: 'image.png', mimeType: 'image/png', buffer: Buffer.from(bytes) });
  await expect(page.locator('.adm-image-card')).toHaveCount(previousCount + 1);
  await expect(page.locator('.adm-image-preview').last()).toHaveAttribute('src', /^blob:/);
  await page.getByLabel('Alternative text (required)').last().fill('New photo');
}

test('legacy metadata survives reordering and field edits while changed fields validate before upload', async ({ page }) => {
  const secondKey = `attractions/${'a'.repeat(64)}/22222222-2222-4222-8222-222222222222.png`;
  const legacy = { key, alt: '   ', credit: `  ${'😀'.repeat(249)}  ` };
  const unicode = { key: secondKey, alt: '😀'.repeat(250), credit: ' old credit ' };
  const state = await fixture(page, false, { ...initial, images: [legacy, unicode] });
  await page.locator('.adm-image-card').nth(1).getByRole('button', { name: 'Make main' }).click();
  await choosePng(page);
  const alts = page.getByLabel('Alternative text (required)');
  const credits = page.getByLabel('Photo credit (optional)');
  await alts.nth(2).fill('   ');
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.locator('.adm-image').getByRole('alert')).toContainText('alternative text');
  expect(state.uploads).toBe(0); expect(state.writes).toHaveLength(0);
  await alts.nth(2).fill('  New photo  ');
  await credits.nth(1).fill('x'.repeat(501));
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.locator('.adm-image').getByRole('alert')).toContainText('credit');
  expect(state.uploads).toBe(0); expect(state.writes).toHaveLength(0);
  await credits.nth(1).fill('  New credit  ');
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Photos saved' })).toBeVisible();
  expect(state.writes[0].payload.images.slice(0, 2)).toEqual([unicode, { ...legacy, credit: 'New credit' }]);
  expect(state.writes[0].payload.images[2].alt).toBe('New photo');
  expect(state.uploads).toBe(1); expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('modified legacy alternative text is strict and unicode length uses code points', async ({ page }) => {
  const state = await fixture(page, false, { ...initial, images: [{ key, alt: ' ', credit: ' legacy ' }] });
  const alt = page.getByLabel('Alternative text (required)');
  await alt.fill('  ');
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.locator('.adm-image').getByRole('alert')).toContainText('alternative text');
  await alt.fill('😀'.repeat(251));
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.locator('.adm-image').getByRole('alert')).toContainText('alternative text');
  expect(state.writes).toHaveLength(0);
  await alt.fill('😀'.repeat(250));
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Photos saved' })).toBeVisible();
  expect(state.writes[0].payload.images).toEqual([{ key, alt: '😀'.repeat(250), credit: ' legacy ' }]);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('refresh confirms discarding every photo draft while retaining ordinary fields', async ({ page }) => {
  const state = await fixture(page); state.uploadMode = 'ambiguous';
  await page.getByTestId('input-name').fill('Keep local name');
  await choosePng(page); await choosePng(page);
  await page.getByLabel('Alternative text (required)').nth(1).fill('First draft');
  await page.getByLabel('Alternative text (required)').nth(2).fill('Second draft');
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.getByRole('button', { name: 'Refresh attraction' })).toBeVisible();
  await expect(page.locator('.adm-image')).toContainText('discards all unsaved photo changes and drafts');
  state.confirmRefresh = false;
  await page.getByRole('button', { name: 'Refresh attraction' }).click();
  expect(state.confirmMessages.at(-1)).toContain('discard all unsaved photo changes');
  expect(state.reloads).toBe(0);
  await expect(page.locator('.adm-image-card')).toHaveCount(3);
  await expect(page.getByLabel('Alternative text (required)').nth(1)).toHaveValue('First draft');
  await expect(page.getByLabel('Alternative text (required)').nth(2)).toHaveValue('Second draft');
  await expect(page.getByTestId('input-name')).toHaveValue('Keep local name');
  state.confirmRefresh = true;
  await page.getByRole('button', { name: 'Refresh attraction' }).click();
  await expect(page.locator('.adm-image-card')).toHaveCount(1);
  await expect(page.getByTestId('input-name')).toHaveValue('Keep local name');
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('missing gallery schema prevents all uploads and preserves drafts', async ({ page }) => {
  const state = await fixture(page); state.preflightFailure = true;
  await page.getByTestId('input-name').fill('Keep local name');
  await choosePng(page); await choosePng(page);
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.locator('.adm-image').getByRole('alert')).toContainText('attraction-images-upgrade.sql');
  expect(state.preflights).toBe(1); expect(state.uploads).toBe(0); expect(state.writes).toHaveLength(0);
  await expect(page.locator('.adm-image-card')).toHaveCount(3);
  await expect(page.getByTestId('input-name')).toHaveValue('Keep local name');
  await expect(page.getByRole('button', { name: 'Save photos' })).toBeEnabled();
  state.preflightFailure = false;
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Photos saved' })).toBeVisible();
  expect(state.preflights).toBe(2); expect(state.uploads).toBe(2);
  await expect(page.getByTestId('input-name')).toHaveValue('Keep local name');
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('gallery adds multiple photos, validates metadata, changes main and removes', async ({ page }) => {
  const state = await fixture(page, true);
  await page.setViewportSize({ width: 390, height: 844 });
  const add = page.getByRole('button', { name: 'Add photos' });
  await expect(add).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await add.click();
  const picker = await chooser;
  expect(picker.isMultiple()).toBe(true);
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 5;
    return Array.from(new Uint8Array(await (await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))).arrayBuffer()));
  });
  await picker.setFiles(['one.png', 'two.png'].map(name => ({ name, mimeType: 'image/png', buffer: Buffer.from(bytes) })));
  await expect(page.locator('.adm-image-card')).toHaveCount(3);
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.locator('.adm-image').getByRole('alert')).toBeVisible();
  expect(state.uploads).toBe(0);
  await page.getByLabel('Alternative text (required)').nth(1).fill('First new view');
  await page.getByLabel('Photo credit (optional)').nth(1).fill('First photographer');
  await page.getByLabel('Alternative text (required)').nth(2).fill('Second new view');
  await page.getByLabel('Photo credit (optional)').nth(2).fill('Second photographer');
  await page.locator('.adm-image-card').nth(2).getByRole('button', { name: 'Make main' }).click();
  await page.locator('.adm-image-card').nth(1).getByRole('button', { name: 'Remove photo' }).click();
  await page.getByTestId('admin-tab-walks').dispatchEvent('click');
  await expect(page.getByTestId('dialog-discard-starting-area-section')).toBeVisible();
  await page.getByTestId('button-keep-starting-area-edits').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Photos saved' })).toBeVisible();
  expect(state.uploads).toBe(2);
  expect(state.writes[0].payload.images.map(({ alt, credit }) => ({ alt, credit }))).toEqual([
    { alt: 'Second new view', credit: 'Second photographer' },
    { alt: 'First new view', credit: 'First photographer' },
  ]);
  await expect(page.locator('.adm-image-card').first()).toContainText('Main photo');
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('definite upload rejection remains retryable and preserves other edits', async ({ page }) => {
  const state = await fixture(page); state.uploadMode = 'reject';
  await page.getByTestId('input-name').fill('Locally edited sight');
  await choosePng(page);
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.locator('.adm-image').getByRole('alert')).toContainText('upload was rejected');
  await expect(page.getByRole('button', { name: 'Save photos' })).toBeEnabled();
  await expect(page.getByTestId('input-name')).toHaveValue('Locally edited sight');
  state.uploadMode = 'ok';
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Photos saved' })).toBeVisible();
  expect(state.uploads).toBe(2); expect(state.writes).toHaveLength(1);
  await expect(page.getByTestId('input-name')).toHaveValue('Locally edited sight');
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('conflict refresh rebases untouched fields, retains local changes and requires review of overlap', async ({ page }) => {
  const state = await fixture(page); state.patchMode = 'conflict';
  await page.getByTestId('input-name').fill('Local name');
  await page.getByTestId('input-description').fill('A locally edited detailed description.');
  state.row = { ...state.row, name: 'Remote name', place: 'Remote location', updated_at: '2026-10-02T00:00:00Z' };
  await page.getByLabel('Alternative text (required)').first().fill('New caption');
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.getByRole('button', { name: 'Refresh attraction' })).toBeVisible();
  await expect(page.getByTestId('button-save-attraction')).toBeDisabled();
  await page.getByRole('button', { name: 'Refresh attraction' }).click();
  await expect(page.getByTestId('input-name')).toHaveValue('Local name');
  await expect(page.getByTestId('input-description')).toHaveValue('A locally edited detailed description.');
  await expect(page.getByTestId('input-place')).toHaveValue('Remote location');
  await expect(page.getByRole('alert').filter({ hasText: 'Another administrator changed' })).toContainText('Remote name');
  await expect(page.getByRole('alert').filter({ hasText: 'Another administrator changed' })).toContainText('Local name');
  await expect(page.getByTestId('button-save-attraction')).toBeDisabled();
  await page.getByRole('button', { name: 'Keep my edits for these fields' }).click();
  state.patchMode = 'ok';
  await page.getByTestId('button-save-attraction').click();
  await expect(page.getByTestId('status-admin-note')).toContainText('updated');
  expect(state.writes.at(-1).token).toBe('eq.2026-10-02T00:00:00Z');
  expect(state.row.place).toBe('Remote location'); expect(state.row.name).toBe('Local name');
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('ambiguous committed write recovers in place and stale list read cannot restore old photo or token', async ({ page }) => {
  const state = await fixture(page); state.patchMode = 'ambiguous';
  await page.getByTestId('input-description').fill('Unrelated unsaved local description.');
  state.holdList = true;
  await page.getByTestId('button-refresh').dispatchEvent('click');
  await expect.poll(() => !!state.held).toBe(true);
  await page.getByLabel('Alternative text (required)').first().fill('Committed caption');
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.getByRole('button', { name: 'Refresh attraction' })).toBeVisible();
  await page.getByRole('button', { name: 'Refresh attraction' }).click();
  await expect(page.getByLabel('Alternative text (required)').first()).toHaveValue('Committed caption');
  await expect(page.getByTestId('input-description')).toHaveValue('Unrelated unsaved local description.');
  state.held();
  await expect.poll(() => state.heldDone).toBe(true);
  await expect(page.getByTestId('button-save-attraction')).toBeEnabled();
  state.patchMode = 'ok';
  await page.getByTestId('button-save-attraction').click();
  await expect(page.getByTestId('status-admin-note')).toContainText('updated');
  expect(state.writes.at(-1).token).toBe('eq.2026-10-03T00:00:00Z');
  await page.getByTestId('button-edit-legacy').click();
  await expect(page.getByLabel('Alternative text (required)').first()).toHaveValue('Committed caption');
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('successful photo save invalidates an older list refresh', async ({ page }) => {
  const state = await fixture(page);
  state.holdList = true;
  await page.getByTestId('button-refresh').dispatchEvent('click');
  await expect.poll(() => !!state.held).toBe(true);
  await page.getByLabel('Alternative text (required)').first().fill('Latest caption');
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Photos saved' })).toBeVisible();
  state.held(); await expect.poll(() => state.heldDone).toBe(true);
  await page.getByTestId('button-cancel-editor').click();
  await page.getByTestId('button-edit-legacy').click();
  await expect(page.getByLabel('Alternative text (required)').first()).toHaveValue('Latest caption');
  await page.getByLabel('Alternative text (required)').first().fill('Another caption');
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Photos saved' })).toBeVisible();
  expect(state.writes.at(-1).token).toBe('eq.2026-10-04T00:00:00Z');
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('ambiguous upload and failed refresh keep edits and block stale saves', async ({ page }) => {
  const state = await fixture(page); state.uploadMode = 'ambiguous';
  await page.getByTestId('input-name').fill('Keep this local name');
  await choosePng(page);
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.locator('.adm-image').getByRole('alert')).toContainText('uncertain');
  expect(state.writes).toHaveLength(0);
  state.missing = true;
  await page.getByRole('button', { name: 'Refresh attraction' }).click();
  await expect(page.locator('.adm-image').getByRole('alert')).toContainText('no longer exists');
  await expect(page.getByTestId('input-name')).toHaveValue('Keep this local name');
  await expect(page.getByTestId('button-save-attraction')).toBeDisabled();
  state.missing = false;
  await page.getByRole('button', { name: 'Refresh attraction' }).click();
  await expect(page.getByTestId('input-name')).toHaveValue('Keep this local name');
  await expect(page.getByTestId('button-save-attraction')).toBeEnabled();
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('unresolved ordinary conflicts survive repeated photo errors and refreshes', async ({ page }) => {
  const state = await fixture(page); state.patchMode = 'conflict';
  await page.getByTestId('input-name').fill('Local name');
  state.row = { ...state.row, name: 'Remote name', updated_at: '2026-10-02T00:00:00Z' };
  for (const caption of ['First caption', 'Second caption']) {
    await page.getByLabel('Alternative text (required)').first().fill(caption);
    await page.getByRole('button', { name: 'Save photos' }).click();
    await page.getByRole('button', { name: 'Refresh attraction' }).click();
    const warning = page.getByRole('alert').filter({ hasText: 'Another administrator changed' });
    await expect(warning).toContainText('Remote name');
    await expect(warning).toContainText('Local name');
    await expect(page.getByTestId('button-save-attraction')).toBeDisabled();
    expect(state.row.name).toBe('Remote name');
  }
  expect(state.writes).toHaveLength(2);
  await page.getByTestId('input-name').fill('Updated local name');
  await expect(page.getByRole('alert').filter({ hasText: 'Another administrator changed' })).toContainText('Updated local name');
  await page.getByRole('button', { name: 'Use latest name' }).click();
  await expect(page.getByTestId('input-name')).toHaveValue('Remote name');
  await expect(page.getByRole('alert').filter({ hasText: 'Another administrator changed' })).toHaveCount(0);
  await page.getByTestId('input-description').fill('My unrelated edited description.');
  state.patchMode = 'ok';
  await page.getByTestId('button-save-attraction').click();
  await expect(page.getByTestId('status-admin-note')).toContainText('updated');
  expect(state.writes.at(-1).payload.name).toBe('Remote name');
  expect(state.row.name).toBe('Remote name');
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('removing photo persists an empty gallery with concurrency and preserves unsaved fields', async ({ page }) => {
  const state = await fixture(page);
  await page.getByTestId('input-description').fill('My unsaved description remains here.');
  await page.getByRole('button', { name: 'Remove photo' }).click();
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Photos saved' })).toBeVisible();
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toEqual({ token: 'eq.2026-10-01T00:00:00Z', payload: { images: [] } });
  await expect(page.getByTestId('input-description')).toHaveValue('My unsaved description remains here.');
  expect(await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })).toBe(true);
  await expect(page.getByRole('button', { name: 'Remove photo' })).toHaveCount(0);
  await page.getByTestId('button-save-attraction').click();
  await expect(page.getByTestId('status-admin-note')).toContainText('updated');
  expect(state.writes[1].token).toBe('eq.2026-10-04T00:00:00Z');
  expect(state.writes[1].payload).not.toHaveProperty('image_object_key');
  await page.getByTestId('button-edit-legacy').click();
  await expect(page.getByRole('button', { name: 'Remove photo' })).toHaveCount(0);
  await expect(page.getByTestId('input-description')).toHaveValue('My unsaved description remains here.');
  expect(state.row.images).toEqual([]);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('portal guards dirty navigation and sign-out and locks both during upload', async ({ page }) => {
  const state = await fixture(page, true);
  await page.getByTestId('input-name').fill('Unsaved name');
  await page.getByTestId('admin-tab-walks').dispatchEvent('click');
  await expect(page.getByTestId('dialog-discard-starting-area-section')).toContainText('attraction');
  await page.getByTestId('button-keep-starting-area-edits').click();
  await page.getByTestId('button-signout').dispatchEvent('click');
  await expect(page.getByTestId('dialog-discard-starting-area-section')).toContainText('Signing out');
  await page.getByTestId('button-keep-starting-area-edits').click();
  await expect(page.getByTestId('input-name')).toHaveValue('Unsaved name');
  state.uploadMode = 'hold';
  await choosePng(page);
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect.poll(() => !!state.uploadHeld).toBe(true);
  await expect(page.getByTestId('button-signout')).toBeDisabled();
  await expect(page.getByTestId('admin-tab-walks')).toBeDisabled();
  await page.getByTestId('overlay-editor').dispatchEvent('mousedown');
  await expect(page.getByTestId('form-attraction')).toBeVisible();
  expect(state.uploadAuthenticatedAsA).toBe(true);
  state.uploadHeld();
  await expect(page.getByRole('status').filter({ hasText: 'Photos saved' })).toBeVisible();
  await expect(page.getByTestId('input-name')).toHaveValue('Unsaved name');
  expect(state.writes).toHaveLength(1);
  expect(state.writeAuthIsA).toEqual([true]);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('account switch during delayed upload cannot write metadata as another user', async ({ page }) => {
  const state = await fixture(page, true); state.uploadMode = 'hold';
  await choosePng(page);
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect.poll(() => !!state.uploadHeld).toBe(true);
  expect(state.uploadAuthenticatedAsA).toBe(true);
  await page.evaluate(async () => {
    await window.fixtureAuth.signOut({ scope: 'local' });
    await window.fixtureAuth.signInWithPassword({ email: 'b@example.invalid', password: 'fixture-only' });
  });
  await expect(page.getByTestId('text-session-email')).toHaveText('b@example.invalid');
  state.uploadHeld();
  await expect.poll(() => state.uploadReleased).toBe(true);
  await page.waitForTimeout(300);
  expect(state.writes).toHaveLength(0);
  expect(state.row.image_alt).toBe('Original photo');
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('cross-tab session transition cancels a pending upload continuation', async ({ page, context }) => {
  const state = await fixture(page, true); state.uploadMode = 'hold';
  await choosePng(page);
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect.poll(() => !!state.uploadHeld).toBe(true);
  const other = await context.newPage();
  await other.route('**/*', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Other tab</title>' }));
  await other.goto('http://127.0.0.1:4196/other-tab');
  await other.evaluate(() => {
    const next = { access_token: 'fixture-token-b', refresh_token: 'fixture-refresh-b', token_type: 'bearer', expires_at: 4102444800, expires_in: 3600, user: { id: 'fixture-admin-b', aud: 'authenticated', role: 'authenticated', email: 'b@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } };
    localStorage.setItem('glasgow-walks-admin', JSON.stringify(next));
    const channel = new BroadcastChannel('glasgow-walks-admin');
    channel.postMessage({ event: 'SIGNED_IN', session: next });
    channel.close();
  });
  await expect(page.getByTestId('text-session-email')).toHaveText('b@example.invalid');
  state.uploadHeld(); await expect.poll(() => state.uploadReleased).toBe(true);
  await page.waitForTimeout(300);
  expect(state.writes).toHaveLength(0);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
  await other.close();
});

test('confirmed dirty attraction navigation discards only after confirmation', async ({ page }) => {
  const state = await fixture(page, true);
  await page.getByTestId('input-name').fill('Unsaved before navigation');
  await page.getByTestId('admin-tab-walks').dispatchEvent('click');
  await expect(page.getByTestId('dialog-discard-starting-area-section')).toBeVisible();
  await page.getByTestId('button-discard-starting-area-edits').click();
  await expect(page.getByTestId('admin-tab-walks')).toHaveAttribute('aria-pressed', 'true');
  expect(state.row.name).toBe(initial.name); expect(state.writes).toHaveLength(0);
});

test('unmount without an auth change cancels the pending upload continuation', async ({ page }) => {
  const state = await fixture(page); state.uploadMode = 'hold';
  await choosePng(page);
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect.poll(() => !!state.uploadHeld).toBe(true);
  await page.evaluate(() => window.fixtureUnmount());
  state.uploadHeld(); await expect.poll(() => state.uploadReleased).toBe(true);
  await page.waitForTimeout(300);
  expect(state.writes).toHaveLength(0);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('dirty attraction sign-out requires an explicit discard confirmation', async ({ page }) => {
  const state = await fixture(page, true);
  await page.getByTestId('input-name').fill('Unsaved before sign out');
  await page.getByTestId('button-signout').dispatchEvent('click');
  await expect(page.getByTestId('dialog-discard-starting-area-section')).toContainText('Signing out');
  await page.getByTestId('button-discard-starting-area-edits').click();
  await expect(page.getByTestId('button-submit-auth')).toBeVisible();
  expect(state.row.name).toBe(initial.name); expect(state.writes).toHaveLength(0);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('held attraction deletion locks navigation and sign-out through token refresh', async ({ page }) => {
  const state = await fixture(page, true); state.holdDelete = true;
  await page.getByTestId('button-cancel-editor').click();
  await page.getByTestId('button-delete-legacy').click();
  await page.getByTestId('button-confirm-delete').click();
  await expect.poll(() => !!state.deleteHeld).toBe(true);
  await expect(page.getByTestId('admin-tab-walks')).toBeDisabled();
  await expect(page.getByTestId('button-signout')).toBeDisabled();
  await page.evaluate(() => {
    window.fixtureAuth.onAuthStateChange(event => { if (event === 'TOKEN_REFRESHED') window.refreshObserved = true; });
    const session = JSON.parse(localStorage.getItem('glasgow-walks-admin'));
    session.access_token = 'fixture-token-a-refreshed';
    localStorage.setItem('glasgow-walks-admin', JSON.stringify(session));
    const channel = new BroadcastChannel('glasgow-walks-admin');
    channel.postMessage({ event: 'TOKEN_REFRESHED', session }); channel.close();
  });
  await expect.poll(() => page.evaluate(() => window.refreshObserved === true)).toBe(true);
  await expect(page.getByTestId('text-session-email')).toHaveText('a@example.invalid');
  await expect(page.getByTestId('admin-tab-walks')).toBeDisabled();
  await expect(page.getByTestId('button-signout')).toBeDisabled();
  state.deleteHeld();
  await expect(page.getByTestId('status-admin-note')).toContainText('was deleted');
  await expect(page.getByTestId('button-signout')).toBeEnabled();
  expect(state.deletes).toBe(1); expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

for (const action of ['section', 'signout']) {
  test(`open ${action} confirmation rechecks a synchronously started delete`, async ({ page }) => {
    const state = await fixture(page, true); state.holdDelete = true;
    await page.getByTestId('input-name').fill('Unsaved before the pending action');
    await page.getByTestId(action === 'section' ? 'admin-tab-walks' : 'button-signout').dispatchEvent('click');
    await expect(page.getByTestId('dialog-discard-starting-area-section')).toBeVisible();
    await page.getByTestId('button-delete-legacy').dispatchEvent('click');
    await expect(page.getByTestId('button-confirm-delete')).toBeVisible();
    // Invoke both handlers in the same JS turn, before React can repaint disabled controls.
    await page.evaluate(() => {
      document.querySelector('[data-testid="button-confirm-delete"]').click();
      document.querySelector('[data-testid="button-discard-starting-area-edits"]').click();
    });
    await expect.poll(() => !!state.deleteHeld).toBe(true);
    await expect(page.getByTestId('dialog-discard-starting-area-section')).toBeVisible();
    await expect(page.getByTestId('button-discard-starting-area-edits')).toBeDisabled();
    await expect(page.getByTestId('admin-tab-attractions')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('text-session-email')).toHaveText('a@example.invalid');
    expect(state.deletes).toBe(1);
    state.deleteHeld(); await expect.poll(() => state.deleteReleased).toBe(true);
    await expect(page.getByTestId('status-admin-note')).toContainText('was deleted');
    await expect(page.getByTestId('dialog-discard-starting-area-section')).toBeVisible();
    await page.getByTestId('button-keep-starting-area-edits').click();
    expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
  });
}

test('an open sign-out confirmation rechecks an upload started in the same turn', async ({ page }) => {
  const state = await fixture(page, true); state.uploadMode = 'hold';
  await page.getByTestId('input-name').fill('Keep my ordinary edits');
  await choosePng(page);
  await page.getByTestId('button-signout').dispatchEvent('click');
  await expect(page.getByTestId('dialog-discard-starting-area-section')).toBeVisible();
  await page.evaluate(() => {
    [...document.querySelectorAll('button')].find(button => button.textContent === 'Save photos').click();
    document.querySelector('[data-testid="button-discard-starting-area-edits"]').click();
  });
  await expect.poll(() => !!state.uploadHeld).toBe(true);
  await expect(page.getByTestId('button-discard-starting-area-edits')).toBeDisabled();
  await expect(page.getByTestId('text-session-email')).toHaveText('a@example.invalid');
  state.uploadHeld();
  await expect(page.getByRole('status').filter({ hasText: 'Photos saved' })).toBeVisible();
  await expect(page.getByTestId('dialog-discard-starting-area-section')).toBeVisible();
  await page.getByTestId('button-keep-starting-area-edits').click();
  await expect(page.getByTestId('input-name')).toHaveValue('Keep my ordinary edits');
  expect(state.writes).toHaveLength(1); expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('beforeunload warns synchronously for an in-flight attraction delete', async ({ page }) => {
  const state = await fixture(page, true); state.holdDelete = true;
  await page.getByTestId('button-cancel-editor').click();
  expect(await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })).toBe(false);
  await page.getByTestId('button-delete-legacy').click();
  const warned = await page.evaluate(() => {
    document.querySelector('[data-testid="button-confirm-delete"]').click();
    const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented;
  });
  expect(warned).toBe(true);
  await expect.poll(() => !!state.deleteHeld).toBe(true);
  state.deleteHeld(); await expect(page.getByTestId('status-admin-note')).toContainText('was deleted');
  expect(await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })).toBe(false);
});

test('beforeunload warns synchronously for a photo operation with no form edits', async ({ page }) => {
  const state = await fixture(page, true); state.holdPatch = true;
  expect(await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })).toBe(false);
  await page.getByRole('button', { name: 'Remove photo' }).click();
  const warned = await page.evaluate(() => {
    [...document.querySelectorAll('button')].find(button => button.textContent === 'Save photos').click();
    const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented;
  });
  expect(warned).toBe(true);
  await expect.poll(() => !!state.patchHeld).toBe(true);
  state.patchHeld(); await expect(page.getByRole('status').filter({ hasText: 'Photos saved' })).toBeVisible();
  expect(await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })).toBe(false);
});

test('same-turn photo saves are single-flight and cancellation cannot commit', async ({ page }) => {
  const state = await fixture(page, true); state.uploadMode = 'hold';
  await choosePng(page);
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('button')].find(b => b.textContent === 'Save photos');
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    [...document.querySelectorAll('button')].find(b => b.textContent === 'Remove photo').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await expect.poll(() => !!state.uploadHeld).toBe(true);
  expect(state.uploads).toBe(1);
  await expect(page.getByTestId('button-signout')).toBeDisabled();
  await page.evaluate(() => window.fixtureAuth.signOut({ scope: 'local' }));
  state.uploadHeld(); await expect.poll(() => state.uploadReleased).toBe(true);
  await page.waitForTimeout(300);
  expect(state.uploads).toBe(1); expect(state.writes).toHaveLength(0);
  expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});

test('same-turn refreshes are single-flight until the owning request finishes', async ({ page }) => {
  const state = await fixture(page, true); state.patchMode = 'conflict';
  await page.getByLabel('Alternative text (required)').first().fill('New caption');
  await page.getByRole('button', { name: 'Save photos' }).click();
  await expect(page.getByRole('button', { name: 'Refresh attraction' })).toBeVisible();
  state.holdReload = true;
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('button')].find(b => b.textContent === 'Refresh attraction');
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await expect.poll(() => !!state.reloadHeld).toBe(true);
  expect(state.reloads).toBe(1);
  await expect(page.getByTestId('button-signout')).toBeDisabled();
  state.reloadHeld();
  await expect(page.getByRole('status').filter({ hasText: 'Attraction refreshed' })).toBeVisible();
  await expect(page.getByTestId('button-signout')).toBeEnabled();
  expect(state.reloads).toBe(1); expect(state.errors).toEqual([]); expect(state.unexpected).toEqual([]);
});
