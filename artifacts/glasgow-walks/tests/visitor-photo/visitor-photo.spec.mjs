import { test, expect } from '@playwright/test';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64');
async function open(page, query = '') {
  await page.route('**/*', route => { const u = new URL(route.request().url()); if (u.hostname === 'photos.example.test') return route.fulfill({ status: 200, contentType:'image/png', body:png }); return u.hostname === '127.0.0.1' ? route.continue() : route.abort(); });
  await page.goto('/tests/visitor-photo/fixture.html' + query);
}
for (const planner of [false, true]) test(`carousel navigation and failure recovery in ${planner ? 'planner' : 'curated walk'}`, async ({page}) => {
  await page.setViewportSize({width:320,height:800});
  await open(page, planner ? '?planner' : '');
  await page.evaluate(() => { const f = window.photoFixture; const main = f.fixtureAttractions[0].image; f.state.rows = [{...f.fixtureAttractions[0], images:[main, {key:f.key('c'),alt:'Another view',credit:'Photo by C'}, {key:f.key('d'),alt:'Third view',credit:'Photo by D'}]}, f.fixtureAttractions[1]]; });
  if (planner) {
    await page.getByTestId('button-mode-nearby').click(); await page.getByTestId('button-start-centre').click(); await page.getByTestId('button-plan-route').click();
  } else await page.evaluate(() => window.photoFixture.refresh());
  const id = await page.evaluate(() => window.photoFixture.fixtureAttractions[0].id);
  const first = page.getByTestId(planner ? `stop-plan-${id}` : 'stop-photo-walk-1');
  await expect(first.getByAltText('First photo')).toBeVisible(); await expect(first).toContainText('Photo by A');
  const announcement = first.locator('[aria-live="polite"]');
  await expect(announcement).toHaveText('1 / 3: First photo — Photo by A');
  const next = first.getByRole('button', {name:'Next photo'}), previous = first.getByRole('button', {name:'Previous photo'});
  await next.focus(); await page.keyboard.press('Enter');
  await expect(first.getByAltText('Another view')).toBeVisible(); await expect(first).toContainText('Photo by C'); await expect(first).not.toContainText('Photo by A');
  await expect(announcement).toHaveText('2 / 3: Another view — Photo by C');
  await previous.click(); await expect(first.getByAltText('First photo')).toBeVisible();
  await previous.click(); await expect(first.getByAltText('Third view')).toBeVisible(); await expect(first).toContainText('Photo by D');
  const fit = await first.locator('figure').evaluate(e => ({right:e.getBoundingClientRect().right, width:document.documentElement.clientWidth})); expect(fit.right).toBeLessThanOrEqual(fit.width);
  await first.locator('img').evaluate(e => e.dispatchEvent(new Event('error')));
  await expect(first.getByAltText('First photo')).toBeVisible();
  await first.locator('img').evaluate(e => e.dispatchEvent(new Event('error')));
  await expect(first.getByAltText('Another view')).toBeVisible(); await expect(next).toHaveCount(0);
  await first.locator('img').evaluate(e => e.dispatchEvent(new Event('error')));
  await expect(first.locator('figure')).toHaveCount(0);
  await page.evaluate(() => window.photoFixture.refresh());
  await expect(first.getByAltText('First photo')).toBeVisible(); await expect(next).toBeVisible();
  if (planner) await expect(page.getByTestId(`stop-plan-${await page.evaluate(() => window.photoFixture.fixtureAttractions[1].id)}`).getByRole('button',{name:'Next photo'})).toHaveCount(0);
  else await expect(page.getByTestId('stop-photo-walk-2').getByRole('button',{name:'Next photo'})).toHaveCount(0);
});

for (const planner of [false, true]) test(`focus refresh preserves carousel while loading in ${planner ? 'planner' : 'curated walk'}`, async ({page}) => {
  await open(page, planner ? '?planner' : '');
  await page.evaluate(() => {
    const f = window.photoFixture;
    f.state.rows = [{...f.fixtureAttractions[0], images:[f.fixtureAttractions[0].image, {key:f.key('c'), alt:'Another view', credit:'Photo by C'}]}];
  });
  if (planner) {
    await page.getByTestId('button-mode-nearby').click(); await page.getByTestId('button-start-centre').click(); await page.getByTestId('button-plan-route').click();
  } else await page.evaluate(() => window.photoFixture.refresh());
  const id = await page.evaluate(() => window.photoFixture.fixtureAttractions[0].id);
  const first = page.getByTestId(planner ? `stop-plan-${id}` : 'stop-photo-walk-1');
  const next = first.getByRole('button', {name:'Next photo'});
  await next.click(); await next.focus();
  await expect(first.getByAltText('Another view')).toBeVisible();
  await page.evaluate(() => { window.photoFixture.state.defer = true; window.dispatchEvent(new Event('focus')); });
  await expect(next).toBeFocused(); await expect(first.getByAltText('Another view')).toBeVisible();
  await page.evaluate(() => {
    const f = window.photoFixture;
    f.state.pending[0].resolve({attractions:[{...f.fixtureAttractions[0], images:[f.fixtureAttractions[0].image, {key:f.key('d'),alt:'Updated view',credit:'Updated credit'}]}]});
  });
  await expect(first.getByAltText('Updated view')).toBeVisible(); await expect(next).toBeFocused();
  await expect(first.locator('[aria-live="polite"]')).toHaveText('2 / 2: Updated view — Updated credit');
  await page.evaluate(() => {
    const f=window.photoFixture; window.dispatchEvent(new Event('focus'));
    f.state.pending[1].resolve({attractions:[{...f.fixtureAttractions[0], images:[f.fixtureAttractions[0].image, {key:f.key('d'),alt:'Uncredited view',credit:''}]}]});
  });
  await expect(first.locator('[aria-live="polite"]')).toHaveText('2 / 2: Uncredited view');
  await page.evaluate(() => { const f=window.photoFixture; window.dispatchEvent(new Event('focus')); f.state.pending[2].resolve({attractions:[]}); });
  await expect(first.locator('figure')).toHaveCount(0);
  await page.evaluate(() => { const s=window.photoFixture.state; s.defer=false; window.dispatchEvent(new Event('focus')); });
  await expect(first.getByAltText('Another view')).toBeVisible();
  await page.evaluate(() => { const s=window.photoFixture.state; s.defer=false; s.fail=true; window.dispatchEvent(new Event('focus')); });
  await expect(first.locator('figure')).toHaveCount(0);
});

test('curated uses exact published catalogue links and refreshes independently', async ({page}) => {
  const untrustedRequests = [];
  page.on('request', request => { if (request.url().includes('evil.example')) untrustedRequests.push(request.url()); });
  await page.setViewportSize({width:360,height:800}); await open(page);
  const dialog = page.getByTestId('dialog-tour-photo-walk');
  const first = page.getByTestId('stop-photo-walk-1');
  await expect(first.getByAltText('First photo')).toBeVisible();
  await expect(first).toContainText('Photo by A');
  await expect(page.getByTestId('stop-photo-walk-2').locator('img')).toHaveCount(0);
  await expect(page.getByTestId('stop-photo-walk-3').locator('img')).toHaveCount(0);
  await expect(dialog.getByAltText('Second photo')).toHaveCount(0);
  expect(await page.evaluate(() => window.photoFixture.state.loads)).toBe(1);
  const fit = await first.locator('figure').evaluate(e => ({w:e.getBoundingClientRect().width, parent:e.parentElement.getBoundingClientRect().width})); expect(fit.w).toBeLessThanOrEqual(fit.parent);
  await page.evaluate(() => { const f = window.photoFixture; f.state.rows = [{...f.fixtureAttractions[0], image: {key:f.key('c'),alt:'Updated photo',credit:'New credit'}}]; window.dispatchEvent(new Event('focus')); });
  await expect(first.getByAltText('Updated photo')).toBeVisible(); await expect(first).toContainText('New credit');
  await page.evaluate(async () => { const f = window.photoFixture; f.state.rows = [{...f.fixtureAttractions[0], image: {key:'https://evil.example/image.jpg',alt:'Unsafe photo',credit:'Bad'}}]; await f.refresh(); });
  await expect(first.locator('img')).toHaveCount(0);
  expect(untrustedRequests).toEqual([]);
  await page.evaluate(async () => { const f = window.photoFixture; f.state.rows = []; await f.refresh(); });
  await expect(first.locator('img')).toHaveCount(0);
  await expect(dialog).toContainText('Linked stop');
  await page.evaluate(async () => { const f = window.photoFixture; f.state.fail = true; await f.refresh(); });
  await expect(first.locator('img')).toHaveCount(0); await expect(dialog).toContainText('Photo walk');
});
test('planned stop uses its own metadata and failed photos do not affect walk', async ({page}) => {
  await open(page, '?planner');
  await page.getByTestId('button-mode-nearby').click();
  await page.getByTestId('button-start-centre').click();
  await page.getByTestId('button-plan-route').click();
  await expect(page.getByTestId('result-plan')).toBeVisible();
  const ids = await page.evaluate(() => window.photoFixture.fixtureAttractions.map(x => x.id));
  const first = page.getByTestId(`stop-plan-${ids[0]}`), second = page.getByTestId(`stop-plan-${ids[1]}`);
  await expect(first.getByAltText('First photo')).toBeVisible(); await expect(first).toContainText('Photo by A');
  await expect(second.getByAltText('Second photo')).toBeVisible(); await expect(first.getByAltText('Second photo')).toHaveCount(0);
  await first.locator('img').evaluate(e => e.dispatchEvent(new Event('error'))); await expect(first.locator('img')).toHaveCount(0);
  await page.evaluate(async () => { const f = window.photoFixture; f.state.fail = true; await f.refresh(); });
  await expect(second.locator('img')).toHaveCount(0); await expect(page.getByTestId('result-plan')).toBeVisible();
});
test('planned photos use a fresh catalogue after routing, not the routing snapshot', async ({page}) => {
  await open(page, '?planner');
  await page.evaluate(() => { const f = window.photoFixture; f.state.afterFirstRows = [{...f.fixtureAttractions[0], image:{key:f.key('c'),alt:'Fresh photo',credit:'Fresh credit'}}]; });
  await page.getByTestId('button-mode-nearby').click(); await page.getByTestId('button-start-centre').click(); await page.getByTestId('button-plan-route').click();
  await expect(page.getByTestId('result-plan')).toBeVisible();
  await expect(page.getByAltText('Fresh photo')).toBeVisible();
  await expect(page.getByAltText('First photo')).toHaveCount(0); await expect(page.getByAltText('Second photo')).toHaveCount(0);
  expect(await page.evaluate(() => window.photoFixture.state.loads)).toBe(2);
});
test('initial planned photo refresh failure leaves the route without stale photos', async ({page}) => {
  await open(page, '?planner');
  await page.evaluate(() => { window.photoFixture.state.failAfterFirst = true; });
  await page.getByTestId('button-mode-nearby').click(); await page.getByTestId('button-start-centre').click(); await page.getByTestId('button-plan-route').click();
  await expect(page.getByTestId('result-plan')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.photoFixture.state.loads)).toBe(2);
  await expect(page.getByAltText('First photo')).toHaveCount(0); await expect(page.getByAltText('Second photo')).toHaveCount(0);
});
test('image network failure retries once after a successful catalogue refresh', async ({page}) => {
  let requests = 0;
  await page.route('**/*', route => { const url = new URL(route.request().url()); if (url.hostname === 'photos.example.test') { requests++; return requests === 1 ? route.abort('failed') : route.fulfill({status:200,contentType:'image/png',body:png}); } return url.hostname === '127.0.0.1' ? route.continue() : route.abort(); });
  await page.goto('/tests/visitor-photo/fixture.html');
  await expect.poll(() => requests).toBe(1);
  await expect(page.getByAltText('First photo')).toHaveCount(0);
  await page.waitForTimeout(200); expect(requests).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByAltText('First photo')).toBeVisible(); expect(requests).toBe(2);
});
test('superseded and unmounted requests are aborted and cannot publish stale photos', async ({page}) => {
  await open(page); await expect(page.getByAltText('First photo')).toBeVisible();
  await page.evaluate(() => { const s=window.photoFixture.state; s.defer=true; window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('focus')); });
  expect(await page.evaluate(() => window.photoFixture.state.pending[0].signal.aborted)).toBe(true);
  await page.evaluate(() => { const f=window.photoFixture; f.state.pending[1].resolve({attractions:[{...f.fixtureAttractions[0],image:{key:f.key('c'),alt:'Latest',credit:'Latest'}}]}); });
  await expect(page.getByAltText('Latest')).toBeVisible();
  await page.evaluate(() => { const f=window.photoFixture; f.state.pending[0].resolve({attractions:f.fixtureAttractions}); });
  await expect(page.getByAltText('Latest')).toBeVisible(); await expect(page.getByAltText('First photo')).toHaveCount(0);
  await page.evaluate(() => { window.dispatchEvent(new Event('focus')); window.photoFixture.unmount(); });
  expect(await page.evaluate(() => window.photoFixture.state.pending[2].signal.aborted)).toBe(true);
  await page.evaluate(() => { const f=window.photoFixture; f.state.pending[2].resolve({attractions:f.fixtureAttractions}); window.dispatchEvent(new Event('focus')); });
  expect(await page.evaluate(() => window.photoFixture.state.pending.length)).toBe(3); await expect(page.locator('figure.attraction-image')).toHaveCount(0);
});
test('real public catalogue requests published rows and handles transport failure', async ({page}) => {
  await open(page);
  let query;
  await page.route('https://photos.example.test/rest/v1/glasgow_attractions**', route => {
    query = new URL(route.request().url());
    const rows = [{id:'published',name:'Public',description:'Public description',place:'Glasgow',theme:'History',latitude:55.86,longitude:-4.25,published:true,image_object_key:`attractions/${'a'.repeat(64)}/12345678-1234-1234-1234-123456789abc.jpg`,image_alt:'Public photo',image_credit:'Credit'}, {id:'draft',name:'Draft',description:'Draft description',place:'Glasgow',theme:'History',latitude:55.86,longitude:-4.25,published:false}];
    const filtered = query.searchParams.get('published') === 'eq.true' ? rows.filter(r => r.published) : rows;
    return route.fulfill({status:200,headers:{'content-range':`0-${filtered.length - 1}/${filtered.length}`,'access-control-allow-origin':'*','access-control-expose-headers':'content-range'},json:filtered});
  });
  const result = await page.evaluate(() => window.photoFixture.loadRealPublicCatalogue());
  expect(query.searchParams.get('published')).toBe('eq.true'); expect(result.attractions.map(x => x.id)).toEqual(['published']); expect(result.attractions[0].image.alt).toBe('Public photo');
  await page.unroute('https://photos.example.test/rest/v1/glasgow_attractions**');
  await page.route('https://photos.example.test/rest/v1/glasgow_attractions**', route => route.abort('failed'));
  const failure = await page.evaluate(async () => { try { await window.photoFixture.loadRealPublicCatalogue(); return 'unexpected success'; } catch (e) { return e.name; } });
  expect(failure).toBe('CatalogueError');
});
