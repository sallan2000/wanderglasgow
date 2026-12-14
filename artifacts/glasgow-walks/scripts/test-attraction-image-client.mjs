import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import ts from 'typescript';

const dir = await mkdtemp(join(tmpdir(), 'attraction-image-test-'));
let mode = 'ok', requests = [];
let row = { id: 'test-id', name: 'Test attraction', description: 'A long description', place: '', theme: 'Art', categories: ['Art'], latitude: 55, longitude: -4, published: true, updated_at: 'v1' };
globalThis.__imageClient = createClient('https://example.invalid', 'fixture', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (input, options) => {
  const url = new URL(input); requests.push({ url, options });
  if (mode === 'schema') return Response.json({ code: 'PGRST204', message: "Could not find the 'image_object_key' column" }, { status: 400 });
  if (mode === 'gallery-schema') return Response.json({ code: '42703', message: 'column glasgow_attractions.images does not exist' }, { status: 400 });
  if (mode === 'denied') return Response.json({ code: '42501', message: 'permission denied' }, { status: 403 });
  if (mode === 'missing') return Response.json([], { status: 200 });
  if (mode === 'conflict') return Response.json([], { status: 200 });
  if (options.method === 'GET') return Response.json([row], { headers: { 'content-range': '0-0/1' } });
  if (mode === 'gallery') {
    if (url.searchParams.get('updated_at') !== `eq.${row.updated_at}`) return Response.json([], { status: 200 });
    const body = JSON.parse(options.body);
    row = { ...row, ...body, updated_at: `v${Number(row.updated_at.slice(1)) + 1}` };
    return Response.json(row);
  }
  const data = { ...row, ...JSON.parse(options.body), updated_at: 'v2' };
  return Response.json(data);
} } });
try {
  for (const name of ['tours', 'attractions', 'access-details', 'attraction-store', 'attraction-image']) {
    let source = await readFile(`src/${name}.ts`, 'utf8');
    if (name === 'attraction-store') source = source.replace("import { createClient } from '@supabase/supabase-js';", 'const createClient = () => globalThis.__imageClient;').replaceAll('import.meta.env.VITE_SUPABASE_URL', '"https://example.invalid"').replaceAll('import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY', '"fixture"');
    const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText.replace(/from '(\.\/[^']+)'/g, "from '$1.mjs'");
    await writeFile(join(dir, `${name}.mjs`), output);
  }
  const store = await import(pathToFileURL(join(dir, 'attraction-store.mjs')));
  const images = await import(pathToFileURL(join(dir, 'attraction-image.mjs')));
  const key = await images.imageKey(row.id, 'png');
  assert.match(key, images.IMAGE_KEY_PATTERN);
  assert.equal(key.split('/')[1], createHash('sha256').update(row.id).digest('hex'));
  assert.deepEqual(images.validateImageMetadata({ key, alt: '  view  ', credit: '  credit ' }), { key, alt: 'view', credit: 'credit' });
  for (const bad of [{ key: '../bad', alt: 'x', credit: '' }, { key, alt: ' ', credit: '' }, { key, alt: 'x'.repeat(251), credit: '' }, { key, alt: 'x', credit: 'x'.repeat(501) }]) assert.throws(() => images.validateImageMetadata(bad));
  const old = (await store.listManagedAttractions())[0];
  assert.equal(old.image, undefined);
  const updated = await store.saveAttractionImage(old, { key, alt: ' view ', credit: ' c ' }, globalThis.__imageClient);
  assert.equal(updated.updatedAt, 'v2'); assert.deepEqual(updated.image, { key, alt: 'view', credit: 'c' });
  assert.equal(requests.at(-1).url.searchParams.get('updated_at'), 'eq.v1');
  const saved = await store.saveAttraction({ ...old, name: 'Changed name' }, old);
  const body = JSON.parse(requests.at(-1).options.body);
  assert.ok(!('image_object_key' in body)); assert.equal(saved.updatedAt, 'v2');
  await store.saveAttractionImage(updated, undefined, globalThis.__imageClient);
  assert.deepEqual(JSON.parse(requests.at(-1).options.body), { image_object_key: null, image_alt: null, image_credit: null });
  mode = 'schema'; await assert.rejects(store.saveAttractionImage(old, { key, alt: 'view', credit: '' }, globalThis.__imageClient), /attraction-images-upgrade.sql/);
  mode = 'conflict'; await assert.rejects(store.saveAttractionImage(old, { key, alt: 'view', credit: '' }, globalThis.__imageClient), /changed or removed/);
  mode = 'gallery';
  const second = { key: key.replace('.png', '.webp'), alt: 'Second', credit: 'Photographer' };
  const first = { key, alt: 'First', credit: '' };
  const gallery = await store.saveAttractionImages(old, [second, first], globalThis.__imageClient);
  assert.deepEqual(gallery.images, [second, first]); assert.deepEqual(gallery.image, second);
  assert.deepEqual((await store.listManagedAttractions())[0].images, [second, first]);
  await assert.rejects(store.saveAttractionImages(old, [first], globalThis.__imageClient), /changed or removed/);
  await assert.rejects(store.saveAttractionImages(gallery, [first, first], globalThis.__imageClient), /unique/);
  await assert.rejects(store.saveAttractionImages(gallery, Array(21).fill(first), globalThis.__imageClient), /20 photos/);
  const cleared = await store.saveAttractionImages(gallery, [], globalThis.__imageClient);
  assert.deepEqual(cleared.images, []); assert.equal(cleared.image, undefined);
  const legacy = { key, alt: '   ', credit: '  retained  ' };
  const unicode = { ...second, alt: '😀'.repeat(250), credit: '😀'.repeat(500) };
  row = { ...row, images: [legacy, unicode] };
  const loaded = (await store.listManagedAttractions())[0];
  assert.deepEqual(loaded.images, [legacy, unicode]);
  const retained = await store.saveAttractionImages(loaded, loaded.images, globalThis.__imageClient);
  assert.deepEqual(retained.images, [legacy, unicode]);
  assert.deepEqual(JSON.parse(requests.at(-1).options.body).images, [legacy, unicode]);
  row.images = [{ ...legacy, alt: '' }];
  await assert.rejects(store.listManagedAttractions(), /could not be read safely/);
  row.images = [legacy, unicode];
  await store.ensureAttractionGalleryAvailable(globalThis.__imageClient, row.id);
  assert.equal(requests.at(-1).options.method, 'GET');
  assert.equal(requests.at(-1).url.searchParams.get('select'), 'images');
  assert.equal(requests.at(-1).url.searchParams.get('id'), 'eq.test-id');
  mode = 'gallery-schema'; await assert.rejects(store.ensureAttractionGalleryAvailable(globalThis.__imageClient, row.id), /attraction-images-upgrade.sql/);
  mode = 'denied'; await assert.rejects(store.ensureAttractionGalleryAvailable(globalThis.__imageClient, row.id), /Permission denied/);
  mode = 'missing'; await assert.rejects(store.ensureAttractionGalleryAvailable(globalThis.__imageClient, row.id), /no longer exists/);
  console.log('Attraction image client checks passed: key/hash, metadata, legacy rows, optimistic writes, ordinary saves, removal, missing schema and conflicts.');
} finally { await rm(dir, { recursive: true, force: true }); delete globalThis.__imageClient; }
