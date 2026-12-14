import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

// Serve the checked-in production policy as a real response header, not a
// reconstructed policy or a meta tag. Remote image bytes are intercepted so
// this test never contacts a real Supabase project.
test('production CSP permits storage photos and blob previews but blocks unsafe scripts', async ({ page }) => {
  const headers = await readFile(new URL('../../public/_headers', import.meta.url), 'utf8');
  const matches = [...headers.matchAll(/^\s*Content-Security-Policy:\s*(.+)$/gmi)];
  expect(matches).toHaveLength(1);
  const policy = matches[0][1].trim();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64');
  const storageUrl = 'https://fixture.supabase.co/storage/v1/object/public/attraction-images/test.png';
  const tileUrl = 'https://tile.openstreetmap.org/12/2048/1364.png';
  let storageRequests = 0;
  let tileRequests = 0;
  await page.route(tileUrl, async route => {
    tileRequests++;
    await route.fulfill({ status: 200, contentType: 'image/png', body: png });
  });
  await page.route(storageUrl, async route => {
    storageRequests++;
    await route.fulfill({ status: 200, contentType: 'image/png', body: png });
  });
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': policy });
    response.end('<!doctype html><title>CSP fixture</title><script>window.unsafeInlineRan = true</script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await page.addInitScript(() => {
      window.cspViolations = [];
      document.addEventListener('securitypolicyviolation', event => window.cspViolations.push({ directive: event.effectiveDirective, blocked: event.blockedURI }));
    });
    const response = await page.goto(`http://127.0.0.1:${server.address().port}/`);
    expect(response.headers()['content-security-policy']).toBe(policy);
    const result = await page.evaluate(async ({ storageUrl, tileUrl, pngBase64 }) => {
      const bytes = Uint8Array.from(atob(pngBase64), c => c.charCodeAt(0));
      const blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
      const load = src => new Promise(resolve => {
        const image = new Image();
        image.onload = () => resolve(image.naturalWidth > 0);
        image.onerror = () => resolve(false);
        image.src = src;
        document.body.append(image);
      });
      try {
        const storage = await load(storageUrl);
        const tile = await load(tileUrl);
        const preview = await load(blobUrl);
        const unrelated = await load('https://unrelated.invalid/photo.png');
        let dynamicEvalBlocked = false;
        try { eval('1+1'); } catch (error) { dynamicEvalBlocked = error instanceof EvalError; }
        return { storage, tile, preview, unrelated, dynamicEvalBlocked, inlineRan: window.unsafeInlineRan === true };
      } finally { URL.revokeObjectURL(blobUrl); }
    }, { storageUrl, tileUrl, pngBase64: png.toString('base64') });
    expect(result).toEqual({ storage: true, tile: true, preview: true, unrelated: false, dynamicEvalBlocked: true, inlineRan: false });
    expect(storageRequests).toBe(1);
    expect(tileRequests).toBe(1);
    await expect.poll(() => page.evaluate(() => window.cspViolations)).toEqual(expect.arrayContaining([
      expect.objectContaining({ directive: 'script-src-elem', blocked: 'inline' }),
      expect.objectContaining({ directive: 'img-src', blocked: 'https://unrelated.invalid/photo.png' }),
    ]));
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
