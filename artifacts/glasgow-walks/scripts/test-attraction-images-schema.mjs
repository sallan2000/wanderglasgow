import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { PGlite } from '@electric-sql/pglite';

// Storage tables are fixtures, not the Supabase Storage API or its upload limits.
const root = process.cwd();
const temp = await mkdtemp(join(tmpdir(), 'glasgow-image-schema-'));
const db = new PGlite(), fresh = new PGlite(), legacy = new PGlite(), gallery = new PGlite();
const admin = '11111111-1111-4111-8111-111111111111';
const visitor = '22222222-2222-4222-8222-222222222222';
let checks = 0;
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks++; };
const rejects = async (p, code) => { await assert.rejects(p, e => e.code === code); checks++; };
const rows = async (d, q, args = []) => (await d.query(q, args)).rows;
const as = async (role, user = '') => {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  await db.exec(`set role ${role}`);
};
const bootstrap = async d => d.exec(`
  create role anon noinherit; create role authenticated noinherit;
  create schema auth; create table auth.users(id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  grant usage on schema auth to anon, authenticated;
  insert into auth.users values ('${admin}','admin@example.invalid'), ('${visitor}','visitor@example.invalid');
  create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects(bucket_id text, name text, primary key(bucket_id,name));
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated;
  grant select, insert, update, delete on storage.objects to anon, authenticated;
  create policy fixture_read on storage.objects for select to anon, authenticated using (true);
`);
try {
  // Generate in an isolated working directory, leaving public/ untouched.
  for (const name of ['src', 'supabase', 'scripts', 'node_modules']) await symlink(resolve(root, name), join(temp, name), 'dir');
  execFileSync(process.execPath, [resolve('scripts/export-supabase-setup.mjs')], { cwd: temp, stdio: 'pipe' });
  const generated = (await readdir(join(temp, 'public'))).filter(name => name.endsWith('.sql')).sort();
  assert(generated.length > 0, 'No generated SQL found'); checks++;
  for (const name of generated) {
    const actual = await readFile(join(root, 'public', name), 'utf8').catch(error => {
      if (error.code === 'ENOENT') throw new Error(`Missing checked-in public/${name}; run pnpm run setup:export and commit it`);
      throw error;
    });
    eq(actual, await readFile(join(temp, 'public', name), 'utf8'), `Generated SQL drift in public/${name}; run pnpm run setup:export`);
  }
  const setup = await readFile(join(temp, 'public/setup.sql'), 'utf8');
  const upgrade = await readFile(join(temp, 'public/attraction-images-upgrade.sql'), 'utf8');
  const categoryUpgrade = await readFile(join(temp, 'public/category-images-upgrade.sql'), 'utf8');
  const curatedUpgrade = await readFile(join(temp, 'public/curated-walks-upgrade.sql'), 'utf8');
  for (const [name, sql] of [['setup', setup], ['category images', categoryUpgrade], ['curated walks', curatedUpgrade]]) {
    const walkLock = sql.indexOf('lock table public.glasgow_curated_walks');
    const categories = sql.indexOf('do $setup_categories$');
    assert(walkLock >= 0 && categories > walkLock, `${name}: walk lock must precede category DDL`); checks++;
  }
  const ordered = ['begin;', 'do $walk_attraction_id_preflight$', 'create schema if not exists glasgow_walks_private',
    'create table public.glasgow_attraction_categories', 'create table if not exists public.glasgow_starting_areas',
    'create table if not exists public.glasgow_curated_walks', 'do $walk_seed$', 'do $seed$',
    '-- Owner-run extension; requires the attraction schema and Supabase Storage.', 'commit;'];
  let previous = -1;
  for (const marker of ordered) {
    const index = setup.indexOf(marker, previous + 1);
    assert(index > previous, `Missing or misordered setup section: ${marker}`); checks++;
    previous = index;
  }
  assert.match(setup, /select set_config\('lock_timeout', current_setting\('glasgow_walks\.image_previous_lock_timeout'\), true\);\s*commit;\s*notify pgrst, 'reload schema';\s*$/); checks++;
  for (const sql of [setup, upgrade]) {
    assert(sql.indexOf('create or replace function public.glasgow_valid_walk_stops') < sql.indexOf('drop policy if exists "Attraction admins insert images"')); checks++;
    assert(sql.indexOf('lock table public.glasgow_curated_walks') < sql.indexOf('insert into storage.buckets')); checks++;
  }
  await bootstrap(db); await bootstrap(fresh);
  await db.exec((await readFile('supabase/schema.sql', 'utf8')) + '\ncommit;');
  await db.exec(`insert into glasgow_walks_private.admin_users values ('${admin}');
    insert into public.glasgow_attractions(id,name,description,theme,latitude,longitude) values
    ('odd / ü','Old attraction','A preserved description','History',55,-4),
    ('second','Second attraction','A preserved description','History',55,-4);`);
  const before = await rows(db, 'select id,name,description,updated_at from public.glasgow_attractions order by id');
  await db.exec("insert into storage.buckets values ('attraction-images','attraction-images',false,1,array['image/gif']), ('other','other',false,100,array['image/gif']); insert into storage.objects values ('attraction-images','private-existing.jpg')");
  const privateBucket = await rows(db, "select * from storage.buckets where id='attraction-images'");
  const privateObjects = await rows(db, "select * from storage.objects where bucket_id='attraction-images'");
  await assert.rejects(db.exec(upgrade), e => e.message.includes('existing attraction-images bucket has incompatible')); checks++;
  await db.exec('rollback');
  eq(await rows(db, "select * from storage.buckets where id='attraction-images'"), privateBucket, 'private bucket remains unchanged');
  eq(await rows(db, "select * from storage.objects where bucket_id='attraction-images'"), privateObjects, 'private objects remain unchanged');
  eq((await rows(db, "select count(*)::int as n from information_schema.columns where table_schema='public' and table_name='glasgow_attractions' and column_name='image_object_key'"))[0].n, 0, 'conflict rolls back schema');
  // Public buckets with conflicting size or MIME limits must also abort unchanged.
  for (const settings of ["true,1,array['image/jpeg','image/png','image/webp']", "true,5242880,array['image/gif']", "true,5242880,null"]) {
    const [isPublic, size, ...mime] = settings.split(',');
    await db.exec(`update storage.buckets set public=${isPublic}, file_size_limit=${size}, allowed_mime_types=${mime.join(',')} where id='attraction-images'`);
    const conflicting = await rows(db, "select * from storage.buckets where id='attraction-images'");
    await assert.rejects(db.exec(upgrade), e => e.message.includes('existing attraction-images bucket has incompatible')); checks++;
    await db.exec('rollback');
    eq(await rows(db, "select * from storage.buckets where id='attraction-images'"), conflicting);
    eq(await rows(db, "select * from storage.objects where bucket_id='attraction-images'"), privateObjects);
  }
  await db.exec("delete from storage.objects where bucket_id='attraction-images'; delete from storage.buckets where id='attraction-images'");
  await db.exec(upgrade); await db.exec(upgrade);
  eq(await rows(db, 'select id,name,description,updated_at from public.glasgow_attractions order by id'), before, 'legacy rows unchanged');
  eq((await rows(db, 'select image_object_key,image_alt,image_credit from public.glasgow_attractions'))[0], { image_object_key: null, image_alt: null, image_credit: null });
  eq((await rows(db, "select public,file_size_limit,allowed_mime_types from storage.buckets where id='attraction-images'"))[0], { public: true, file_size_limit: 5242880, allowed_mime_types: ['image/jpeg','image/png','image/webp'] });
  eq((await rows(db, "select public,file_size_limit,allowed_mime_types from storage.buckets where id='other'"))[0], { public: false, file_size_limit: 100, allowed_mime_types: ['image/gif'] });
  eq((await rows(db, "select contype from pg_constraint where conrelid='public.glasgow_attractions'::regclass and conname='glasgow_attractions_image_object_key_unique'"))[0].contype, 'u');
  const hash = createHash('sha256').update('odd / ü').digest('hex');
  const key = `attractions/${hash}/12345678-1234-1234-1234-123456789abc.jpg`;
  await db.query("update public.glasgow_attractions set image_object_key=$1,image_alt='Image',image_credit='' where id='odd / ü'", [key]);
  for (const assignment of ["image_alt=null", "image_alt=''", "image_alt=repeat('x',251)", "image_credit=repeat('x',501)", "image_object_key=null", "image_object_key='bad'", "image_object_key=replace(image_object_key,'.jpg','.gif')", "image_object_key=replace(image_object_key,'attractions/','other/')"]) {
    await rejects(db.exec(`update public.glasgow_attractions set ${assignment} where id='odd / ü'`), '23514');
  }
  await rejects(db.query("update public.glasgow_attractions set image_object_key=$1,image_alt='Image' where id='second'", [key]), '23514');
  await db.exec("update public.glasgow_attractions set image_alt=repeat('x',250),image_credit=repeat('y',500) where id='odd / ü'");
  const saved = await rows(db, 'select * from public.glasgow_attractions order by id');
  await db.exec(upgrade); eq(await rows(db, 'select * from public.glasgow_attractions order by id'), saved, 'rerun preserves image edits');
  const stop = { name: 'Stop', place: '', story: 'A long enough story', lat: 55, lon: -4 };
  for (const [value, valid] of [[undefined,true],['x',true],['x'.repeat(200),true],['',false],['x'.repeat(201),false],[null,false],[3,false]]) {
    const s = { ...stop }; if (value !== undefined) s.attractionId = value;
    eq((await rows(db, 'select public.glasgow_valid_walk_stops($1::jsonb) as valid', [JSON.stringify([s])]))[0].valid, valid);
  }
  await as('anon');
  await rejects(db.query('insert into storage.objects values ($1,$2)', ['attraction-images', key]), '42501');
  await as('authenticated', visitor);
  await rejects(db.query('insert into storage.objects values ($1,$2)', ['attraction-images', key]), '42501');
  await as('authenticated', admin);
  await rejects(db.query('insert into storage.objects values ($1,$2)', ['other', key]), '42501');
  await rejects(db.query('insert into storage.objects values ($1,$2)', ['attraction-images', 'bad']), '42501');
  await db.query('insert into storage.objects values ($1,$2)', ['attraction-images', key]);
  await rejects(db.query('update storage.objects set name=$1 where name=$2', ['bad', key]), '42501');
  await rejects(db.query('update storage.objects set bucket_id=$1 where name=$2', ['other', key]), '42501');
  const newKey = key.replace('.jpg', '.webp');
  eq((await rows(db, 'update storage.objects set name=$1 where name=$2 returning name', [newKey,key])).length, 1);
  await as('authenticated', visitor);
  eq((await rows(db, 'delete from storage.objects where name=$1 returning name', [newKey])).length, 0);
  eq((await rows(db, 'update storage.objects set name=$1 where name=$2 returning name', [key,newKey])).length, 0);
  await as('authenticated', admin);
  eq((await rows(db, 'delete from storage.objects where name=$1 returning name', [newKey])).length, 1);
  await db.exec('reset role');
  // A permissive catch-all must not bypass the bucket-scoped restrictive gates.
  await db.exec("create policy broad_fixture on storage.objects for all to public using (true) with check (true)");
  await db.query('insert into storage.objects values ($1,$2), ($3,$4), ($5,$6)', ['attraction-images',key, 'attraction-images','malformed', 'other','other-name']);
  await as('anon', admin);
  await rejects(db.query('insert into storage.objects values ($1,$2)', ['attraction-images', newKey]), '42501');
  eq((await rows(db, 'delete from storage.objects where bucket_id=$1 returning name', ['attraction-images'])).length, 0);
  await as('authenticated', visitor);
  await rejects(db.query('insert into storage.objects values ($1,$2)', ['attraction-images', newKey]), '42501');
  eq((await rows(db, 'update storage.objects set bucket_id=$1 where bucket_id=$2 returning name', ['other','attraction-images'])).length, 0);
  await rejects(db.query('update storage.objects set bucket_id=$1,name=$2 where bucket_id=$3', ['attraction-images',newKey,'other']), '42501');
  eq((await rows(db, 'delete from storage.objects where bucket_id=$1 returning name', ['attraction-images'])).length, 0);
  eq((await rows(db, 'update storage.objects set name=$1 where bucket_id=$2 returning name', ['other-renamed','other'])).length, 1, 'other bucket remains writable');
  await as('authenticated', admin);
  await rejects(db.query('insert into storage.objects values ($1,$2)', ['attraction-images', 'bad']), '42501');
  eq((await rows(db, 'delete from storage.objects where name=$1 returning name', ['malformed'])).length, 0, 'malformed existing object cannot bypass old-row gate');
  await rejects(db.query('update storage.objects set name=$1 where name=$2', ['bad',key]), '42501');
  await rejects(db.query('update storage.objects set bucket_id=$1,name=$2 where bucket_id=$3', ['attraction-images','bad','other']), '42501');
  eq((await rows(db, 'update storage.objects set name=$1 where name=$2 returning name', [newKey,key])).length, 1);
  eq((await rows(db, 'delete from storage.objects where name=$1 returning name', [newKey])).length, 1);
  await db.exec('reset role');

  // The generated upgrade must abort without modifying legacy data or validator.
  await bootstrap(legacy);
  await legacy.exec((await readFile('supabase/schema.sql', 'utf8')) + '\ncommit;');
  await legacy.exec(`create function public.glasgow_valid_walk_stops(value jsonb) returns boolean language sql immutable as $$select true$$;
    create table public.glasgow_curated_walks(id text primary key, stops jsonb not null check (public.glasgow_valid_walk_stops(stops)));
    insert into public.glasgow_curated_walks values ('legacy', '[{"attractionId":null}]');`);
  const legacyBefore = await rows(legacy, 'select * from public.glasgow_curated_walks');
  await assert.rejects(legacy.exec(upgrade), e => e.message.includes('existing curated walk stops contain an invalid attractionId')); checks++;
  await legacy.exec('rollback');
  eq(await rows(legacy, 'select * from public.glasgow_curated_walks'), legacyBefore, 'legacy data unchanged');
  eq((await rows(legacy, "select public.glasgow_valid_walk_stops('[{\"attractionId\":null}]'::jsonb) as valid"))[0].valid, true, 'legacy validator unchanged');
  eq((await rows(legacy, "select count(*)::int as n from information_schema.columns where table_schema='public' and table_name='glasgow_attractions' and column_name='image_object_key'"))[0].n, 0, 'failed upgrade rolls back schema changes');
  eq((await rows(legacy, "select count(*)::int as n from storage.buckets where id='attraction-images'"))[0].n, 0, 'failed upgrade rolls back bucket changes');
  await assert.rejects(legacy.exec(curatedUpgrade), e => e.message.includes('existing curated walk stops contain an invalid attractionId')); checks++;
  await legacy.exec('rollback');
  eq(await rows(legacy, 'select * from public.glasgow_curated_walks'), legacyBefore, 'curated preflight preserves legacy data');
  eq((await rows(legacy, "select to_regclass('public.glasgow_attraction_categories') as categories"))[0].categories, null, 'curated preflight precedes category DDL');
  await legacy.exec("update public.glasgow_curated_walks set stops='[]'");
  await legacy.exec(upgrade);
  eq((await rows(legacy, "select public.glasgow_valid_walk_stops('[{\"attractionId\":null}]'::jsonb) as valid"))[0].valid, false, 'repaired data permits upgrade');
  // Exercise the timeout inside each critical section and verify restoration in
  // the caller's still-open transaction, not just after COMMIT.
  const walkSql = (await readFile('supabase/curated-walk-access.sql', 'utf8')).replace(
    'lock table public.glasgow_curated_walks in access exclusive mode;',
    "if current_setting('lock_timeout') <> '5s' then raise exception 'unbounded walk lock'; end if;\n    lock table public.glasgow_curated_walks in access exclusive mode;");
  const imageSql = (await readFile('supabase/attraction-images.sql', 'utf8')).replace(
    "set local lock_timeout = '5s';",
    () => "set local lock_timeout = '5s';\ndo $$begin if current_setting('lock_timeout') <> '5s' then raise exception 'unbounded image lock'; end if; end$$;");
  await legacy.exec("begin; set local lock_timeout='1234ms';");
  await legacy.exec(walkSql);
  eq((await rows(legacy, "select current_setting('lock_timeout') as timeout"))[0].timeout, '1234ms', 'walk timeout restored');
  await legacy.exec(imageSql);
  eq((await rows(legacy, "select current_setting('lock_timeout') as timeout"))[0].timeout, '1234ms', 'image timeout restored');
  await legacy.exec('rollback');
  await fresh.exec("insert into storage.buckets values ('attraction-images','attraction-images',false,5242880,array['image/jpeg','image/png','image/webp']); insert into storage.objects values ('attraction-images','private.jpg')");
  const freshPrivate = await rows(fresh, 'select * from storage.buckets');
  await assert.rejects(fresh.exec(setup), e => e.message.includes('existing attraction-images bucket has incompatible')); checks++;
  await fresh.exec('rollback');
  eq(await rows(fresh, 'select * from storage.buckets'), freshPrivate, 'fresh install preserves private bucket');
  eq(await rows(fresh, 'select * from storage.objects'), [{ bucket_id: 'attraction-images', name: 'private.jpg' }], 'fresh install preserves private object');
  eq((await rows(fresh, "select to_regclass('public.glasgow_attractions') as attractions, to_regclass('public.glasgow_curated_walks') as walks"))[0], { attractions: null, walks: null }, 'late failure rolls back all setup schema and seeds');
  await fresh.exec("delete from storage.objects; delete from storage.buckets");
  await fresh.exec(setup); await fresh.exec(setup);
  // Category images use the same bucket but a name-bound key and their own
  // server-owned concurrency token. Exercise the generated upgrade twice.
  await fresh.exec(`insert into glasgow_walks_private.admin_users values ('${admin}');`);
  const categoryKey = `categories/${createHash('sha256').update('Art').digest('hex')}/12345678-1234-1234-1234-123456789abc.png`;
  const firstVersion = (await rows(fresh, "select image_version from public.glasgow_attraction_categories where name='Art'"))[0].image_version;
  await fresh.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${admin}',false);`);
  await fresh.query("update public.glasgow_attraction_categories set image_key=$1,image_alt='Art image',image_credit='Credit' where name='Art'", [categoryKey]);
  const savedCategory = (await rows(fresh, "select * from public.glasgow_attraction_categories where name='Art'"))[0];
  assert.notEqual(savedCategory.image_version, firstVersion); checks++;
  await fresh.exec("update public.glasgow_attraction_categories set image_alt=image_alt where name='Art'");
  const secondVersion = (await rows(fresh, "select image_version from public.glasgow_attraction_categories where name='Art'"))[0].image_version;
  assert.notEqual(secondVersion, savedCategory.image_version); checks++;
  eq((await rows(fresh, "update public.glasgow_attraction_categories set image_alt='stale' where name='Art' and image_version=$1 returning name", [firstVersion])).length, 0, 'stale version cannot update');
  await fresh.exec('begin');
  await fresh.exec("update public.glasgow_attraction_categories set image_alt='rolled back' where name='Art'");
  await fresh.exec('rollback');
  eq((await rows(fresh, "select image_version from public.glasgow_attraction_categories where name='Art'"))[0].image_version, secondVersion, 'rollback preserves version');
  await rejects(fresh.exec("update public.glasgow_attraction_categories set name='New name' where name='Art'"), '42501');
  await rejects(fresh.exec("update public.glasgow_attraction_categories set image_version=gen_random_uuid() where name='Art'"), '42501');
  for (const assignment of ["image_alt=null", "image_alt=''", "image_key='bad'", "image_key=replace(image_key,'.png','.gif')", "image_key=replace(image_key,'categories/','attractions/')"]) {
    await rejects(fresh.exec(`update public.glasgow_attraction_categories set ${assignment} where name='Art'`), '23514');
  }
  await fresh.query('insert into storage.objects values ($1,$2)', ['attraction-images', categoryKey]);
  await fresh.exec('reset role');
  await fresh.exec(categoryUpgrade); await fresh.exec(categoryUpgrade); await fresh.exec(upgrade);
  eq((await rows(fresh, "select image_key,image_version from public.glasgow_attraction_categories where name='Art'"))[0], { image_key: categoryKey, image_version: secondVersion }, 'upgrades preserve category image and version');
  // A previously downloaded script has no way to know the new namespace. It
  // overwrites the shared restrictive policies; the new upgrade must recover.
  const oldUpgrade = upgrade.replaceAll('^(attractions|categories)/', '^attractions/');
  assert.notEqual(oldUpgrade, upgrade); checks++;
  await fresh.exec(oldUpgrade);
  await fresh.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${admin}',false);`);
  await rejects(fresh.query('insert into storage.objects values ($1,$2)', ['attraction-images', categoryKey.replace('.png','.jpg')]), '42501');
  await fresh.exec('reset role');
  await fresh.exec(categoryUpgrade);
  eq((await rows(fresh, "select image_key,image_version from public.glasgow_attraction_categories where name='Art'"))[0], { image_key: categoryKey, image_version: secondVersion }, 'old upgrade recovery preserves metadata');
  // Both old category-containing upgrades revoke table privileges without
  // re-granting image columns. Model that revoke and verify actual recovery.
  await fresh.exec('revoke all on public.glasgow_attraction_categories from public, anon, authenticated; grant select on public.glasgow_attraction_categories to anon, authenticated; grant insert on public.glasgow_attraction_categories to authenticated;');
  await fresh.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${admin}',false);`);
  await rejects(fresh.exec("update public.glasgow_attraction_categories set image_alt='new' where name='Art'"), '42501');
  await fresh.exec('reset role');
  await fresh.exec(categoryUpgrade);
  await fresh.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${admin}',false);`);
  eq((await rows(fresh, "update public.glasgow_attraction_categories set image_alt='Art image' where name='Art' returning name")).length, 1, 'category upgrade restores image update grant');
  await fresh.exec('reset role');
  await fresh.exec(`create policy broad_categories on public.glasgow_attraction_categories for update to public using (true) with check (true);
    create policy broad_storage on storage.objects for all to public using (true) with check (true);`);
  await fresh.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${visitor}',false);`);
  eq((await rows(fresh, "update public.glasgow_attraction_categories set image_alt='bad' where name='Art' returning name")).length, 0);
  await rejects(fresh.query('insert into storage.objects values ($1,$2)', ['attraction-images', categoryKey.replace('.png','.webp')]), '42501');
  await fresh.exec('reset role; set role anon');
  eq((await rows(fresh, "select image_key from public.glasgow_attraction_categories where name='Art'"))[0].image_key, categoryKey);
  await rejects(fresh.query('insert into storage.objects values ($1,$2)', ['attraction-images', categoryKey.replace('.png','.jpg')]), '42501');
  await fresh.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${admin}',false);`);
  for (const ext of ['jpg','webp']) await fresh.query('insert into storage.objects values ($1,$2)', ['attraction-images', categoryKey.replace('.png',`.${ext}`)]);
  await rejects(fresh.query('insert into storage.objects values ($1,$2)', ['attraction-images', categoryKey.replace('.png','.gif')]), '42501');
  eq((await rows(fresh, 'delete from storage.objects where name=$1 returning name', [categoryKey])).length, 1);
  await fresh.exec('reset role');
  eq((await rows(fresh, 'select count(*)::int as n from public.glasgow_attractions where image_object_key is not null'))[0].n, 0);
  eq((await rows(fresh, "select count(*)::int as n from storage.buckets where id='attraction-images'"))[0].n, 1);
  // Rehearse a genuinely old single-image installation, including deletion and replay.
  await bootstrap(gallery);
  await gallery.exec((await readFile('supabase/schema.sql', 'utf8')) + '\ncommit;');
  await gallery.exec(`alter table public.glasgow_attractions add column image_object_key text, add column image_alt text, add column image_credit text;
    insert into public.glasgow_attractions(id,name,description,theme,latitude,longitude,image_object_key,image_alt,image_credit)
    values ('odd / ü','Old attraction','A preserved description','History',55,-4,'${key}','   ',repeat('😀',500));
    insert into glasgow_walks_private.admin_users values ('${admin}');`);
  await gallery.exec(upgrade);
  const legacyPhoto = { key, alt: '   ', credit: '😀'.repeat(500) };
  eq((await rows(gallery, "select images from public.glasgow_attractions where id='odd / ü'"))[0].images, [legacyPhoto]);
  const otherPhoto = { key: key.replace('.jpg','.webp'), alt: 'Second', credit: 'Other' };
  await gallery.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${admin}',false);`);
  const version = (await rows(gallery, "select updated_at from public.glasgow_attractions where id='odd / ü'"))[0].updated_at;
  await gallery.query("update public.glasgow_attractions set images=$1::jsonb where id='odd / ü'", [JSON.stringify([otherPhoto,legacyPhoto])]);
  eq((await rows(gallery, "select image_object_key from public.glasgow_attractions where id='odd / ü'"))[0].image_object_key, otherPhoto.key);
  eq((await rows(gallery, "update public.glasgow_attractions set images='[]' where id='odd / ü' and updated_at=$1 returning id", [version])).length, 0, 'stale gallery version rejected');
  for (const bad of [[legacyPhoto, legacyPhoto], [{...legacyPhoto,key:'bad'}], [{...legacyPhoto,alt:''}], Array(21).fill(legacyPhoto)]) {
    await rejects(gallery.query("update public.glasgow_attractions set images=$1::jsonb where id='odd / ü'", [JSON.stringify(bad)]), '23514');
  }
  await gallery.exec("update public.glasgow_attractions set image_alt='Legacy editor' where id='odd / ü'");
  eq((await rows(gallery, "select images from public.glasgow_attractions where id='odd / ü'"))[0].images, [{...otherPhoto,alt:'Legacy editor'},legacyPhoto]);
  await gallery.exec('begin');
  await gallery.exec("update public.glasgow_attractions set images='[]' where id='odd / ü'");
  await gallery.exec('rollback');
  eq((await rows(gallery, "select jsonb_array_length(images) as n from public.glasgow_attractions where id='odd / ü'"))[0].n, 2);
  await gallery.exec("update public.glasgow_attractions set image_object_key=null,image_alt=null,image_credit=null where id='odd / ü'");
  eq((await rows(gallery, "select images,image_object_key,image_alt,image_credit from public.glasgow_attractions where id='odd / ü'"))[0], {images: [], image_object_key: null, image_alt: null, image_credit: null}, 'legacy clear removes entire gallery');
  await gallery.query("update public.glasgow_attractions set images=$1::jsonb where id='odd / ü'", [JSON.stringify([otherPhoto,legacyPhoto])]);
  await gallery.exec("update public.glasgow_attractions set images='[]' where id='odd / ü'; reset role;");
  await gallery.exec(upgrade);
  eq((await rows(gallery, "select images,image_object_key from public.glasgow_attractions where id='odd / ü'"))[0], {images: [], image_object_key: null}, 'replay preserves gallery deletion');
  await gallery.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${visitor}',false);`);
  eq((await rows(gallery, "update public.glasgow_attractions set images='[]' where id='odd / ü' returning id")).length, 0, 'non-admin cannot update gallery');
  console.log(`Attraction image schema: ${checks} checks passed (PGlite fixture; no actual Supabase Storage API tested).`);
} finally {
  await db.close(); await fresh.close(); await legacy.close(); await gallery.close(); await rm(temp, { recursive: true, force: true });
}
