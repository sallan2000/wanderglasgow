// Exercise the production walk store and Supabase client against local PGlite.
// The small PostgREST adapter is in-process and never contacts a network service.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { createClient } from '@supabase/supabase-js';
import ts from 'typescript';

const dir = await mkdtemp(join(tmpdir(), 'walk-persistence-'));
const db = new PGlite();
try {
  const validator = await readFile('supabase/curated-walk-access.sql', 'utf8');
  const table = await readFile('supabase/curated-walks.sql', 'utf8');
  await db.exec('create role anon; create role authenticated;');
  await db.exec(validator);
  await db.exec(table.slice(0, table.indexOf('alter table public.glasgow_curated_walks')));
  await db.exec(`create function set_walk_timestamp() returns trigger language plpgsql as $$ begin new.updated_at = clock_timestamp(); return new; end $$;
    create trigger test_walk_timestamp before update on glasgow_curated_walks for each row execute function set_walk_timestamp();`);
  const calls = [];
  const transport = async (url, init = {}) => {
    const u = new URL(String(url));
    assert.equal(u.origin, 'http://fixture.invalid', 'No network traffic is allowed');
    assert.equal(u.pathname, '/rest/v1/glasgow_curated_walks');
    const method = init.method ?? 'GET';
    calls.push(method);
    const headers = new Headers(init.headers);
    const single = (headers.get('accept') ?? '').includes('application/vnd.pgrst.object+json');
    let rows;
    if (method === 'POST') {
      const row = JSON.parse(init.body);
      rows = (await db.query(`insert into glasgow_curated_walks (id,title,subtitle,theme,stops,distance_km,minutes,published)
        values ($1,$2,$3,$4,$5::jsonb,$6,$7,$8) returning *`,
      [row.id, row.title, row.subtitle, row.theme, JSON.stringify(row.stops), row.distance_km, row.minutes, row.published])).rows;
    } else if (method === 'PATCH') {
      const row = JSON.parse(init.body);
      assert(u.searchParams.get('id')?.startsWith('eq.'));
      assert(u.searchParams.get('updated_at')?.startsWith('eq.'));
      rows = (await db.query(`update glasgow_curated_walks set title=$1,subtitle=$2,theme=$3,stops=$4::jsonb,distance_km=$5,minutes=$6,published=$7
        where id=$8 and updated_at=$9::timestamptz returning *`,
      [row.title, row.subtitle, row.theme, JSON.stringify(row.stops), row.distance_km, row.minutes, row.published,
        u.searchParams.get('id').slice(3), u.searchParams.get('updated_at').slice(3)])).rows;
    } else if (method === 'GET') {
      const published = u.searchParams.get('published') === 'eq.true';
      rows = (await db.query(`select * from glasgow_curated_walks ${published ? 'where published = true' : ''} order by id`)).rows;
    } else throw new Error(`Unexpected method ${method}`);
    const responseHeaders = { 'Content-Type': 'application/json', 'Content-Range': `0-${Math.max(0, rows.length - 1)}/${rows.length}` };
    return new Response(JSON.stringify(single ? rows[0] ?? null : rows), { status: 200, headers: responseHeaders });
  };
  globalThis.walkPersistenceClient = createClient('http://fixture.invalid', 'test-only-key', {
    global: { fetch: transport }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  for (const name of ['tours', 'walk-validation', 'walk-store', 'access-details', 'route-snap']) {
    const source = await readFile(resolve('src', `${name}.ts`), 'utf8');
    const output = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
    await writeFile(join(dir, `${name}.mjs`), output.replace(/from '(\.\/[^']+)'/g, "from '$1.mjs'"));
  }
  await writeFile(join(dir, 'attraction-store.mjs'), 'export class CatalogueError extends Error {}\nexport const supabase = globalThis.walkPersistenceClient;\n');
  const load = name => import(pathToFileURL(join(dir, `${name}.mjs`)).href);
  const store = await load('walk-store');
  const { tours } = await load('tours');
  const ids = ['  ', '😀'.repeat(200), 'third-id'];
  const input = { ...tours[0], stops: tours[0].stops.slice(0, 3).map((s, i) => ({ ...s, attractionId: ids[i] })), published: true };
  for (const invalid of ['\u0000', '\ud800', '\udfff']) {
    const bad = { ...input, stops: [{ ...input.stops[0], attractionId: invalid }, ...input.stops.slice(1)] };
    await assert.rejects(store.saveWalk(bad), /invalid Unicode/);
    await assert.rejects(db.query('select $1::jsonb', [JSON.stringify({ attractionId: invalid })]));
  }
  assert.deepEqual(calls, [], 'Invalid IDs are rejected before transport');
  const inserted = await store.saveWalk(input);
  assert.deepEqual(inserted.stops.map(s => s.attractionId), ids);
  assert.deepEqual((await store.listManagedWalks())[0].stops.map(s => s.attractionId), ids);
  assert.deepEqual((await store.loadPublicWalks()).walks[0].stops.map(s => s.attractionId), ids);
  const reordered = [inserted.stops[2], inserted.stops[0], inserted.stops[1]];
  const updated = await store.saveWalk({ ...input, stops: reordered }, inserted);
  const expected = [ids[2], ids[0], ids[1]];
  assert.deepEqual(updated.stops.map(s => s.attractionId), expected);
  assert.deepEqual((await store.listManagedWalks())[0].stops.map(s => s.attractionId), expected);
  assert.deepEqual((await store.loadPublicWalks()).walks[0].stops.map(s => s.attractionId), expected);
  const stored = await db.query('select stops from glasgow_curated_walks where id=$1', [updated.id]);
  assert.deepEqual(stored.rows[0].stops.map(s => s.attractionId), expected);
  await assert.rejects(store.saveWalk(input, inserted), /changed or removed/);
  assert.deepEqual(calls, ['POST', 'GET', 'GET', 'PATCH', 'GET', 'GET', 'PATCH']);
  console.log('PGlite persistence passed: production saveWalk, Supabase client, actual stop constraint, managed/public readback, reorder and stale-write rejection.');
} finally {
  delete globalThis.walkPersistenceClient;
  await db.close();
  await rm(dir, { recursive: true, force: true });
}
