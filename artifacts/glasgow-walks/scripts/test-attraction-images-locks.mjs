import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

// Opt-in local integration test: no published port, no network or host volumes.
// Requires an already-downloaded postgres:17-alpine image and a Docker daemon.
const name = `glasgow-lock-test-${randomUUID()}`;
const docker = (args, options = {}) => execFileSync('docker', args, { encoding: 'utf8', timeout: 20000, ...options });
const base = ['exec', '-i', name, 'psql', '-X', '-q', '-t', '-A', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'];
const sql = text => docker(base, { input: text });
let holder;
try {
  docker(['run', '-d', '--rm', '--pull=never', '--name', name, '--network', 'none', '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', 'postgres:17-alpine']);
  let ready = false;
  for (let i = 0; i < 80; i++) {
    try { docker(['exec', name, 'pg_isready', '-U', 'postgres'], { stdio: 'pipe' }); ready = true; break; } catch { await delay(250); }
  }
  assert(ready, 'Disposable postgres did not become ready');
  sql(`create role anon noinherit; create role authenticated noinherit;
    create schema auth; create table auth.users(id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
    grant usage on schema auth to anon,authenticated;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));
    alter table storage.objects enable row level security;`);
  const setup = await readFile('public/setup.sql', 'utf8');
  sql(setup);
  const upgrade = await readFile('public/attraction-images-upgrade.sql', 'utf8');

  holder = spawn('docker', base, { stdio: ['pipe', 'pipe', 'pipe'] });
  let holderOut = '', holderErr = '';
  holder.stdout.on('data', x => { holderOut += x; });
  holder.stderr.on('data', x => { holderErr += x; });
  holder.stdin.write("begin; lock table public.glasgow_curated_walks in access exclusive mode; select 'LOCK_ACQUIRED';\n");
  for (let i = 0; i < 80 && !holderOut.includes('LOCK_ACQUIRED'); i++) await delay(100);
  assert(holderOut.includes('LOCK_ACQUIRED'), `Holder failed: ${holderErr}`);

  const migration = spawn('docker', ['exec', '-i', '-e', 'PGAPPNAME=glasgow-lock-migration', name, ...base.slice(3)], { stdio: ['pipe', 'pipe', 'pipe'] });
  let migrationErr = '';
  migration.stderr.on('data', x => { migrationErr += x; });
  const exited = new Promise((resolve, reject) => { migration.on('error', reject); migration.on('close', resolve); });
  migration.stdin.end(upgrade);
  let waiting = false;
  for (let i = 0; i < 40; i++) {
    const status = sql("select count(*) from pg_stat_activity where application_name='glasgow-lock-migration' and wait_event_type='Lock';").trim();
    if (status === '1') { waiting = true; break; }
    await delay(100);
  }
  assert(waiting, `Migration did not wait for the walk lock: ${migrationErr}`);
  // A third connection can lock Storage while the migration is waiting on walks.
  sql("begin; set local lock_timeout='1s'; lock table storage.objects in access exclusive mode; rollback;");
  const code = await exited;
  assert.notEqual(code, 0, 'Contended migration must fail');
  assert.match(migrationErr, /canceling statement due to lock timeout/);
  holder.stdin.end('rollback;\n');
  await new Promise(resolve => holder.on('close', resolve));
  holder = undefined;
  sql(upgrade);
  for (const [marker, shouldHoldStorage] of [
    ['-- Owner-run extension; requires the attraction schema and Supabase Storage.', false],
    ['\ncommit;\nnotify pgrst', true],
  ]) {
    // Pause setup after all seeds but before Storage, then again just before
    // commit. The pause is a test-only advisory lock, not shipped in SQL.
    holder = spawn('docker', base, { stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', errors = '';
    holder.stdout.on('data', x => { output += x; });
    holder.stderr.on('data', x => { errors += x; });
    holder.stdin.write("select pg_advisory_lock(829173); select 'READY';\n");
    for (let i = 0; i < 80 && !output.includes('READY'); i++) await delay(100);
    assert(output.includes('READY'), `Advisory holder failed: ${errors}`);
    assert(setup.includes(marker), `Missing setup marker ${marker}`);
    const pausedSetup = setup.replace(marker, `select pg_advisory_xact_lock(829173);\n${marker}`);
    const worker = spawn('docker', ['exec', '-i', '-e', 'PGAPPNAME=glasgow-lock-setup', name, ...base.slice(3)], { stdio: ['pipe', 'pipe', 'pipe'] });
    let err = '';
    worker.stdout.resume(); worker.stderr.on('data', x => { err += x; });
    const workerExited = new Promise((resolve, reject) => { worker.on('error', reject); worker.on('close', resolve); });
    worker.stdin.end(pausedSetup);
    let paused = false;
    for (let i = 0; i < 80; i++) {
      if (sql("select count(*) from pg_stat_activity where application_name='glasgow-lock-setup' and wait_event_type='Lock';").trim() === '1') { paused = true; break; }
      await delay(100);
    }
    assert(paused, `Setup did not reach pause: ${err}`);
    const probe = "begin; set local lock_timeout='1s'; lock table storage.objects in access exclusive mode; rollback;";
    if (shouldHoldStorage) {
      assert.throws(() => sql(probe), e => String(e.stderr).includes('lock timeout'), 'Storage lock remains held until commit');
    } else {
      sql(probe);
    }
    holder.stdin.end('select pg_advisory_unlock(829173);\n');
    await new Promise(resolve => holder.on('close', resolve)); holder = undefined;
    assert.equal(await workerExited, 0, `Setup failed: ${err}`);
    sql(probe);
  }
  console.log('Setup lock phases passed: Storage was free after seeding, held before commit, and released after commit.');
  console.log('Disposable PostgreSQL lock test passed: walk contention timed out, Storage remained unlocked, retry succeeded.');
} finally {
  if (holder) { holder.stdin.destroy(); holder.kill(); }
  try { docker(['rm', '-f', name], { stdio: 'ignore' }); } catch { /* already removed */ }
}
