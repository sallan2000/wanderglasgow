import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import ts from 'typescript';
import { PGlite } from '@electric-sql/pglite';

// Only injected fake HTTP and isolated PostgreSQL. No owner credentials/network.
const temp = await mkdtemp(join(tmpdir(), 'walk-email-'));
const db = new PGlite();
let checks = 0;
const check = (value, message) => { assert(value, message); checks++; };
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
try {
  for (const name of ['contract', 'itinerary', 'handler']) {
    const source = await readFile(`supabase/functions/send-walk-email/${name}.ts`, 'utf8');
    await writeFile(join(temp, `${name}.mjs`), ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText.replaceAll('.ts\'', '.mjs\''));
  }
  const { createEmailHandler } = await import(pathToFileURL(join(temp, 'handler.mjs')).href);
  const { validEmail, validateEmailRequest, MAX_PLANNED_EMAIL_STOPS, MAX_EMAIL_REQUEST_BYTES } = await import(pathToFileURL(join(temp, 'contract.mjs')).href);
  const optimiser = ts.transpileModule(await readFile('src/efficient-walk-order.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  await writeFile(join(temp, 'optimiser.mjs'), optimiser);
  const { MAX_WALK_CANDIDATES } = await import(pathToFileURL(join(temp, 'optimiser.mjs')).href);
  assert.equal(MAX_PLANNED_EMAIL_STOPS, MAX_WALK_CANDIDATES, 'Email supports the full planner bound'); checks++;
  const env = { SUPABASE_URL: 'https://supabase.fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fake-service',
    RESEND_API_KEY: 'fake-resend', TURNSTILE_SECRET_KEY: 'fake-captcha', WALK_EMAIL_FROM: 'Wander Glasgow <walks@example.invalid>',
    WALK_EMAIL_HASH_SECRET: 'fixture-pepper-that-is-long-enough-12345', WALK_EMAIL_ALLOWED_ORIGINS: 'https://guide.fixture.invalid' };
  const attractions = [
    { id: 'first', name: 'First <script>alert(1)</script>', place: 'A & B', description: 'First published stop story.', latitude: 55.86, longitude: -4.25 },
    { id: 'last', name: 'Last stop', place: 'Glasgow', description: 'Second published stop story.', latitude: 55.87, longitude: -4.26 },
  ];
  const curated = { title: 'Curated Glasgow', subtitle: 'An editorial walk.', distance_km: 2.4, minutes: 33,
    stops: attractions.map(s => ({ name: s.name, place: s.place, story: s.description, lat: s.latitude, lon: s.longitude })) };
  let state;
  const reset = () => { state = { requests: [], accepted: new Map(), captcha: { success: true, action: 'walk-email', hostname: 'guide.fixture.invalid' },
    attempt: true, rate: true, sendStatus: 200, providerStatus: 200, providerBody: { id: 'fake-message' }, rows: attractions, curated: [curated], dbStatus: 200, providerThrows: false }; };
  let clock = Date.now();
  const fakeFetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    state.requests.push({ url: String(url), init, body });
    if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') return json(state.captcha);
    if (url === 'https://api.resend.com/emails') {
      if (state.providerThrows) throw new Error('fake upstream error with private content');
      if (state.providerStatus === 200) state.accepted.set(init.headers['Idempotency-Key'], body);
      return state.providerRaw === undefined ? json(state.providerBody, state.providerStatus) : new Response(state.providerRaw, { status: state.providerStatus });
    }
    const u = new URL(url);
    assert.equal(u.hostname, 'supabase.fixture.invalid', 'No unexpected external request');
    assert.equal(init.headers.apikey, 'fake-service');
    if (u.pathname.endsWith('/claim_walk_email_attempt')) {
      assert.deepEqual(body, {});
      return json(state.attempt, state.dbStatus);
    }
    if (u.pathname.endsWith('/claim_walk_email_send')) {
      clock += state.sendClaimDelay ?? 0;
      assert.match(body.recipient_hash, /^[0-9a-f]{64}$/);
      assert.deepEqual(Object.keys(body), ['recipient_hash']);
      return json(state.rate, state.sendStatus);
    }
    assert.equal(u.searchParams.get('published'), 'eq.true', 'Fetch published records only');
    if (u.pathname.endsWith('/glasgow_attractions')) {
      clock += state.lookupDelay ?? 0;
      const ids = u.searchParams.get('id').slice(4, -1).split(',');
      const limit = Number(u.searchParams.get('limit'));
      assert.equal(limit, ids.length, 'Lookup limit must cover the full requested batch');
      assert(ids.length <= 5, 'Catalogue request URL must remain bounded');
      return json(state.rows.filter(row => ids.includes(row.id)).slice(0, limit), state.dbStatus);
    }
    if (u.pathname.endsWith('/glasgow_curated_walks')) return json(state.curated, state.dbStatus);
    assert.fail(`Unexpected endpoint ${u.pathname}`);
  };
  const handler = createEmailHandler({ env: name => env[name], fetch: fakeFetch, now: () => clock });
  const planned = { kind: 'planned', origin: { lat: 55.859, lon: -4.251 }, stopIds: ['last', 'first'], distanceMeters: 1800, durationSeconds: 1500 };
  const input = { email: 'myself@example.invalid', requestId: '12345678-1234-4123-8123-123456789abc', token: 'fake-token', consent: true, walk: planned };
  const request = (body = input, overrides = {}) => {
    const headers = new Headers({ origin: 'https://guide.fixture.invalid', 'Content-Type': 'application/json' });
    for (const [key, value] of Object.entries(overrides)) headers.set(key, value);
    return new Request('https://function.fixture.invalid', { method: 'POST', headers, body: JSON.stringify(body) });
  };
  const outcome = async (body = input, headers) => {
    const response = await handler(request(body, headers));
    return { status: response.status, body: await response.json() };
  };
  const providerCalls = () => state.requests.filter(r => r.url === 'https://api.resend.com/emails');
  reset();
  assert.deepEqual(await outcome(), { status: 200, body: { status: 'accepted' } }); checks++;
  const message = providerCalls()[0].body;
  check(message.subject.includes('Calculated route'), 'Calculated route subject');
  check(message.text.includes('1. Last stop') && message.text.includes('2. First'), 'Exact requested stop order');
  check(message.text.includes('1.8 km') && message.text.includes('25 min'), 'Calculated metrics');
  check(message.text.includes('55.859000, -4.251000'), 'Explicitly consented precise origin');
  check(message.html.includes('&lt;script&gt;') && !message.html.includes('<script>'), 'HTML escaped');
  check(message.html.includes('A &amp; B'), 'Published address escaped');
  check(message.html.includes('max-width:600px') && message.text.includes('not turn-by-turn'), 'Mobile readable and honest itinerary');
  check(!('cc' in message) && !('bcc' in message) && message.to.length === 1, 'Single recipient only');
  await outcome({ ...input, token: 'new-single-use-token' });
  check(providerCalls().length === 2 && state.accepted.size === 1, 'Provider idempotency deduplicates retries');
  check(providerCalls()[0].init.headers['Idempotency-Key'] === providerCalls()[1].init.headers['Idempotency-Key'], 'Token excluded from idempotency reference');
  // Exercise the actual handler, lookup batching and rendering for both sides of
  // the old six-stop limit and the maximum planner count with long valid IDs.
  for (const count of [6, 7, MAX_PLANNED_EMAIL_STOPS]) {
    reset();
    state.rows = Array.from({ length: count }, (_, i) => ({
      id: count === MAX_PLANNED_EMAIL_STOPS ? `${String(i).padStart(2, '0')}${'x'.repeat(198)}` : `stop${i}`,
      name: `Stop ${i}`, place: 'Glasgow', description: `Story ${i}`, latitude: 55.86, longitude: -4.25,
    }));
    const stopIds = state.rows.map(row => row.id).reverse();
    const body = { ...input, email: `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`,
      token: '\u0000'.repeat(2048), walk: { ...planned, stopIds, origin: { lat: -89.99999999999999, lon: -179.99999999999997 }, distanceMeters: 15049.999999999998, durationSeconds: 599999.9999999999 } };
    check(Buffer.byteLength(JSON.stringify(body)) <= MAX_EMAIL_REQUEST_BYTES, 'Maximum valid payload fits byte limit');
    assert.deepEqual(await outcome(body), { status: 200, body: { status: 'accepted' } }); checks++;
    const calls = state.requests.filter(r => r.url.includes('/glasgow_attractions'));
    check(calls.length === Math.ceil(count / 5), 'Every lookup batch is fetched');
    check(calls.every(r => r.url.length < 2048), 'Long IDs do not create excessive lookup URLs');
    const sent = providerCalls()[0].body.text;
    check(stopIds.every((id, i) => sent.includes(`${i + 1}. Stop ${count - 1 - i}`)), 'All stops rendered in requested order');
  }
  reset();
  state.rows = Array.from({ length: 6 }, (_, i) => ({ id: `stop${i}`, name: `Stop ${i}`, place: 'Glasgow', description: 'Story', latitude: 55.86, longitude: -4.25 }));
  const missingLater = { ...input, walk: { ...planned, stopIds: Array.from({ length: 7 }, (_, i) => `stop${i}`) } };
  check((await outcome(missingLater)).body.code === 'unavailable_walk' && providerCalls().length === 0, 'Missing stop in later batch fails closed');
  reset(); state.rows = Array.from({ length: 50 }, (_, i) => ({ id: `stop${i}`, name: `Stop ${i}`, place: 'Glasgow', description: 'Story', latitude: 55.86, longitude: -4.25 }));
  state.lookupDelay = 4000;
  const slowWalk = { ...input, walk: { ...planned, stopIds: state.rows.map(row => row.id) } };
  check((await outcome(slowWalk)).body.code === 'service_unavailable' && providerCalls().length === 0, 'Slow batches cannot start a provider send after preparation deadline');
  reset(); state.sendClaimDelay = 28000;
  check((await outcome()).body.code === 'service_unavailable' && providerCalls().length === 0, 'Expired budget after quota claim cannot start send');
  reset();
  check((await outcome(input, { 'x-walk-email-deadline': 'bad' })).status === 200, 'Untrusted legacy deadline is ignored');
  reset();
  const streamed = new ReadableStream({ start(controller) {
    controller.enqueue(new Uint8Array(MAX_EMAIL_REQUEST_BYTES));
    controller.enqueue(new Uint8Array(1)); controller.close();
  } });
  const oversizedResponse = await handler(new Request('https://function.fixture.invalid', { method: 'POST',
    headers: { origin: 'https://guide.fixture.invalid', 'content-type': 'application/json' },
    body: streamed, duplex: 'half' }));
  check(oversizedResponse.status === 400 && state.requests.length === 0, 'Streamed body over the byte limit is rejected without content-length');
  let cancelled = false;
  const quickHandler = createEmailHandler({ env: name => env[name], fetch: fakeFetch, prepareBudgetMs: 50 });
  const stalled = () => new ReadableStream({ cancel() { cancelled = true; } });
  const stalledRequest = signal => new Request('https://function.fixture.invalid', { method: 'POST',
    headers: { origin: 'https://guide.fixture.invalid', 'content-type': 'application/json' },
    body: stalled(), duplex: 'half', signal });
  reset();
  let guard = setTimeout(() => {}, 1000);
  const timeoutResult = await quickHandler(stalledRequest());
  clearTimeout(guard);
  check(timeoutResult.status === 503 && cancelled && state.requests.length === 0, 'Real deadline cancels stalled inbound stream');
  cancelled = false;
  const controller = new AbortController();
  const abortedRequest = handler(stalledRequest(controller.signal));
  setTimeout(() => controller.abort(), 20);
  check((await abortedRequest).status === 503 && cancelled && state.requests.length === 0, 'Disconnect signal cancels stalled inbound stream');
  reset(); cancelled = false;
  let upstreamSignal;
  const stalledHandler = createEmailHandler({ env: name => env[name], prepareBudgetMs: 50, fetch: async (_url, init) => {
    upstreamSignal = init.signal;
    return new Response(stalled());
  } });
  guard = setTimeout(() => {}, 1000);
  const upstreamResult = await stalledHandler(request());
  clearTimeout(guard);
  check(upstreamResult.status === 503 && upstreamSignal.aborted && cancelled, 'Real deadline aborts upstream fetch signal and stalled response body');
  reset();
  let fetchAborted = false;
  const pendingHandler = createEmailHandler({ env: name => env[name], prepareBudgetMs: 50, fetch: (_url, init) =>
    new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => { fetchAborted = true; reject(new Error('aborted')); }, { once: true })) });
  guard = setTimeout(() => {}, 1000);
  const pendingResult = await pendingHandler(request());
  clearTimeout(guard);
  check(pendingResult.status === 503 && fetchAborted, 'Real deadline aborts pending upstream fetch');
  reset();
  await outcome({ ...input, walk: { kind: 'curated', walkId: 'current' } });
  const editorial = providerCalls()[0].body;
  check(editorial.subject.includes('Editorial curated walk') && editorial.text.includes('Curated Glasgow'), 'Curated email');
  check(editorial.text.includes('2.4 km') && editorial.text.includes('33 min') && !editorial.text.includes('55.859000'), 'Canonical curated origin/totals, no visitor GPS');
  for (const bad of [
    { ...input, email: 'first@example.invalid,other@example.invalid' }, { ...input, email: 'person@example.invalid\r\nBcc:evil@invalid.test' },
    { ...input, consent: false }, { ...input, token: '' }, { ...input, token: 'x'.repeat(2049) }, { ...input, email: ' '.repeat(255) + input.email },
    { ...input, requestId: 'not-a-uuid' }, { ...input, html: '<p>spam</p>' },
    { ...input, walk: { ...planned, stopIds: [] } }, { ...input, walk: { ...planned, stopIds: ['first', 'first'] } },
    { ...input, walk: { ...planned, stopIds: Array.from({ length: MAX_PLANNED_EMAIL_STOPS + 1 }, (_, i) => `${i}`) } },
    { ...input, walk: { ...planned, stopIds: ['bad,sql'] } }, { ...input, walk: { ...planned, distanceMeters: 15051 } },
    { ...input, walk: { ...planned, durationSeconds: -1 } }, { ...input, walk: { ...planned, origin: { lat: 91, lon: 0 } } },
    { ...input, walk: { ...planned, origin: { lat: 55, lon: 181 } } }, { ...input, walk: { kind: 'curated', walkId: 'x', subject: 'spam' } },
    { ...input, walk: { ...planned, geometry: {} } }, { ...input, huge: 'x'.repeat(MAX_EMAIL_REQUEST_BYTES + 1) },
  ]) {
    reset(); check((await outcome(bad)).status === 400, 'Malformed/oversized request rejected');
    check(state.requests.length === 0, 'Invalid request cannot reach any provider');
  }
  assert.throws(() => validateEmailRequest({ ...input, walk: { ...planned, distanceMeters: NaN } })); checks++;
  check(!validEmail('.first@domain.test') && !validEmail('a..b@domain.test') && validEmail('a+walk@domain.test'), 'Email validation');
  reset(); check((await outcome(input, { origin: 'https://evil.fixture.invalid' })).status === 403 && state.requests.length === 0, 'Origin blocked');
  const preflight = await handler(new Request('https://fixture.invalid', { method: 'OPTIONS', headers: { origin: 'https://guide.fixture.invalid' } }));
  check(preflight.status === 204 && preflight.headers.get('Access-Control-Allow-Origin') === 'https://guide.fixture.invalid', 'CORS preflight');
  reset(); check((await outcome(input, { 'content-type': 'text/plain' })).status === 400, 'Content type enforced');
  for (const captcha of [{ success: false }, { success: true, action: 'other', hostname: 'guide.fixture.invalid' },
    { success: true, action: 'walk-email', hostname: 'evil.fixture.invalid' }]) {
    reset(); state.captcha = captcha;
    check((await outcome()).body.code === 'verification_failed' && providerCalls().length === 0, 'Captcha success/action/hostname enforced');
  }
  reset(); state.attempt = false;
  check((await outcome()).status === 429 && state.requests.length === 2, 'Attempt denial blocks catalogue and provider');
  reset(); state.rate = false;
  check((await outcome()).status === 429 && providerCalls().length === 0, 'Limiter enforced');
  reset(); state.dbStatus = 404;
  check((await outcome()).body.code === 'setup_required' && providerCalls().length === 0, 'Missing attempt limiter fails closed');
  reset(); state.sendStatus = 404;
  check((await outcome()).body.code === 'setup_required' && providerCalls().length === 0, 'Missing send limiter fails closed');
  const sendClaims = () => state.requests.filter(r => r.url.endsWith('/claim_walk_email_send'));
  reset(); state.rows = [attractions[0]];
  check((await outcome()).body.code === 'unavailable_walk' && providerCalls().length === 0 && sendClaims().length === 0, 'Missing/unpublished planned stop does not consume send quota');
  reset(); state.curated = [];
  check((await outcome({ ...input, walk: { kind: 'curated', walkId: 'removed' } })).body.code === 'unavailable_walk' && sendClaims().length === 0, 'Removed curated walk does not consume send quota');
  for (const name of ['RESEND_API_KEY', 'TURNSTILE_SECRET_KEY', 'WALK_EMAIL_HASH_SECRET', 'WALK_EMAIL_FROM']) {
    reset(); const original = env[name]; delete env[name];
    check((await outcome()).body.code === 'setup_required' && state.requests.length === 0, 'Missing configuration fails closed');
    env[name] = original;
  }
  reset(); state.providerStatus = 422; state.providerBody = { message: 'fake private provider error' };
  const rejected = await outcome();
  check(rejected.status === 502 && rejected.body.code === 'provider_rejected' && !JSON.stringify(rejected).includes('private'), 'Provider rejection redacted, never accepted');
  reset(); state.providerThrows = true;
  check((await outcome()).body.code === 'delivery_unconfirmed', 'Uncertain provider send explained');
  reset(); state.providerBody = {};
  check((await outcome()).body.code === 'delivery_unconfirmed', 'No success without provider ID');
  for (const [providerBody, code, status] of [
    [{ name: 'concurrent_idempotent_requests', message: 'private upstream detail' }, 'send_in_progress', 409],
    [{ name: 'invalid_idempotent_request', message: 'private upstream detail' }, 'walk_changed', 409],
    [{ name: 'resource_locked', message: 'private upstream detail' }, 'delivery_unconfirmed', 502],
    [{}, 'delivery_unconfirmed', 502], [null, 'delivery_unconfirmed', 502],
  ]) {
    reset(); state.providerStatus = 409; state.providerBody = providerBody;
    const first = await outcome();
    check(first.status === status && first.body.code === code && !JSON.stringify(first).includes('private'), '409 classified and redacted');
    await outcome({ ...input, token: 'fresh-token' });
    check(providerCalls().length === 2 && providerCalls()[0].init.headers['Idempotency-Key'] === providerCalls()[1].init.headers['Idempotency-Key'], '409 retry preserves provider reference');
  }
  reset(); state.providerStatus = 409; state.providerRaw = '{malformed';
  check((await outcome()).body.code === 'delivery_unconfirmed', 'Malformed 409 is unconfirmed');
  reset(); state.providerStatus = 500;
  check((await outcome()).body.code === 'delivery_unconfirmed', 'Provider 5xx does not claim success');

  // Client transport and payload builders: use actual compiled code, fake fetch.
  let clientSource = await readFile('src/walk-email.ts', 'utf8');
  clientSource = clientSource.replaceAll('import.meta.env.VITE_SUPABASE_URL', JSON.stringify('https://supabase.fixture.invalid'))
    .replaceAll('import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY', JSON.stringify('sb_publishable_fixture'))
    .replaceAll('import.meta.env.VITE_TURNSTILE_SITE_KEY', JSON.stringify('public-fixture'));
  const clientJS = ts.transpileModule(clientSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
    .replace('../supabase/functions/send-walk-email/contract', './contract.mjs');
  await writeFile(join(temp, 'client.mjs'), clientJS);
  const client = await import(pathToFileURL(join(temp, 'client.mjs')).href);
  const originalFetch = globalThis.fetch;
  try {
    const sent = [];
    globalThis.fetch = async (url, init) => { sent.push({ url, init }); return json({ status: 'accepted' }); };
    await client.sendWalkEmail(planned, input.email, input.token, input.requestId);
    check(sent[0].url.endsWith('/functions/v1/send-walk-email') && JSON.parse(sent[0].init.body).consent === true, 'Real client endpoint/consent contract');
    check(!('Authorization' in sent[0].init.headers), 'No admin session credential sent');
    check(!('x-walk-email-deadline' in sent[0].init.headers), 'Client works with legacy CORS');
    clock = Date.now(); reset();
    globalThis.fetch = async (url, init) => handler(new Request(url, { ...init, headers: { ...init.headers, origin: 'https://guide.fixture.invalid' } }));
    await client.sendWalkEmail(planned, input.email, input.token, input.requestId);
    check(providerCalls().length === 1, 'Real client and handler interoperate');
    for (const [status, value, code] of [[422, { code: 'provider_rejected' }, 'provider_rejected'], [404, {}, 'setup_required'], [200, {}, 'delivery_unconfirmed']]) {
      globalThis.fetch = async () => json(value, status);
      await assert.rejects(client.sendWalkEmail(planned, input.email, input.token, input.requestId), e => e.code === code); checks++;
    }
    globalThis.fetch = async () => { throw new Error('Offline'); };
    await assert.rejects(client.sendWalkEmail(planned, input.email, input.token, input.requestId), e => e.code === 'delivery_unconfirmed'); checks++;
    // Loopback transport exercises native fetch's abort during response body consumption.
    let headersReceived;
    const responseReady = new Promise(resolve => { headersReceived = resolve; });
    const localServer = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.write('{');
    });
    await new Promise(resolve => localServer.listen(0, '127.0.0.1', resolve));
    try {
      globalThis.fetch = async (_url, init) => {
        const response = await originalFetch(`http://127.0.0.1:${localServer.address().port}/`, init);
        headersReceived();
        return response;
      };
      const aborter = new AbortController();
      const pending = client.sendWalkEmail(planned, input.email, input.token, input.requestId, aborter.signal);
      await responseReady;
      aborter.abort();
      await assert.rejects(pending, e => e.name === 'AbortError'); checks++;
    } finally { localServer.closeAllConnections(); await new Promise(resolve => localServer.close(resolve)); }
    const payload = client.plannedEmailWalk({ ...planned, theme: 'All', stops: [{ id: 'first' }], nearby: ['private'], geometry: { coordinates: [1] } });
    check(!('geometry' in payload) && !('nearby' in payload) && payload.stopIds[0] === 'first', 'Minimal planned payload');
    assert.deepEqual(client.curatedEmailWalk({ id: 'curated', stops: ['unused'], title: 'unused' }), { kind: 'curated', walkId: 'curated' }); checks++;
  } finally { globalThis.fetch = originalFetch; }

  // Real PostgreSQL privilege and limiter behavior, not a SQL text assertion.
  await db.exec('create role anon; create role authenticated; create role service_role;');
  const sql = await readFile('supabase/email-delivery.sql', 'utf8');
  await db.exec(sql);
  const hash = 'a'.repeat(64);
  const claim = async value => (await db.query('select public.claim_walk_email_send($1) as allowed', [value])).rows[0].allowed;
  const attempt = async () => (await db.query('select public.claim_walk_email_attempt() as allowed')).rows[0].allowed;
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`);
    await assert.rejects(claim(hash), e => e.code === '42501'); checks++;
    await assert.rejects(attempt(), e => e.code === '42501'); checks++;
    await assert.rejects(db.query('select * from glasgow_walks_private.walk_email_limits'), e => e.code === '42501'); checks++;
    await db.exec('reset role');
  }
  await db.exec('set role service_role');
  check(await claim(hash), 'Service role can claim'); check(await claim(hash), 'Second accepted'); check(await claim(hash), 'Third accepted');
  check(!await claim(hash), 'Fourth recipient attempt denied');
  for (let i = 0; i < 10; i++) check(!await claim(hash), 'Repeated recipient denial');
  await db.exec('reset role');
  check((await db.query("select attempts from glasgow_walks_private.walk_email_limits where bucket = 'global'")).rows[0].attempts === 3, 'Recipient denials do not charge global quota');
  await db.exec('set role service_role');
  check(await claim('b'.repeat(64)), 'Another recipient retains global capacity');
  check(await attempt(), 'Service role can claim lookup attempt');
  await assert.rejects(claim('raw@example.invalid'), e => e.code === '22023'); checks++;
  await db.exec('reset role');
  await db.exec(sql);
  check(!await claim(hash), 'Re-runnable setup preserves counters');
  const columns = (await db.query("select column_name from information_schema.columns where table_name='walk_email_limits' order by ordinal_position")).rows.map(x => x.column_name);
  assert.deepEqual(columns, ['bucket', 'started_at', 'attempts']); checks++;
  await db.exec('truncate glasgow_walks_private.walk_email_limits');
  const simultaneousClaims = await Promise.all(Array.from({ length: 20 }, () => claim(hash)));
  check(simultaneousClaims.filter(Boolean).length === 3, 'Recipient send limit holds across queued claims');
  await db.exec('truncate glasgow_walks_private.walk_email_limits');
  for (let i = 0; i < 100; i++) check(await claim(i.toString(16).padStart(64, '0')), 'Global accepted capacity');
  check(!await claim('b'.repeat(64)), 'Global 101st attempt denied');
  check((await db.query("select count(*)::int as n from glasgow_walks_private.walk_email_limits where bucket = $1", ['recipient:' + 'b'.repeat(64)])).rows[0].n === 0, 'Global denial does not charge recipient');
  await db.exec('truncate glasgow_walks_private.walk_email_limits');
  const attempts = await Promise.all(Array.from({ length: 320 }, () => attempt()));
  check(attempts.filter(Boolean).length === 300, 'Attempt budget has a hard 300 limit');
  await db.exec(sql);
  check(!await attempt(), 'Re-running setup preserves attempt budget');
  await db.exec("update glasgow_walks_private.walk_email_limits set started_at = now() - interval '3 hours'");
  check(await attempt(), 'Attempt budget resets after its window');
  await db.exec('truncate glasgow_walks_private.walk_email_limits');
  check(await claim('c'.repeat(64)), 'Seed old rate key');
  await db.exec("update glasgow_walks_private.walk_email_limits set started_at = now() - interval '3 hours'");
  check(await claim(hash), 'Expired capacity resets');
  check((await db.query('select count(*)::int as n from glasgow_walks_private.walk_email_limits')).rows[0].n === 2, 'Old rate keys pruned');
  console.log(`Walk email checks passed (${checks}); no real messages or owner data accessed.`);
} finally { await db.close(); await rm(temp, { recursive: true, force: true }); }