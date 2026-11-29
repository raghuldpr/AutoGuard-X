import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { demoListings } from '../scripts/fixtures.mjs';
import { seededLocalDatabase } from './worker-fixture.mjs';
import worker from '../dist/autoguard_x/index.js';

const origin = 'https://autoguard.example';
const root = '/listings';
const published = demoListings.filter((listing) => listing.status === 'published');
let platform;
let env;

before(async () => {
  platform = await seededLocalDatabase();
  env = { DB: platform.env.DB, APP_BASE_URL: origin, DEMO_MODE: 'true', SESSION_SECRET: 'marketplace-test-only-session-secret' };
});

after(async () => { await platform?.dispose(); });

function request(path, { method = 'GET', cookie, bindings = env, payload } = {}) {
  const headers = new Headers();
  if (method !== 'GET') headers.set('Origin', origin);
  if (cookie) headers.set('Cookie', cookie);
  if (payload !== undefined) headers.set('Content-Type', 'application/json');
  return worker.fetch(new Request(`${origin}/api/v1${path}`, {
    method, headers, body: payload === undefined ? undefined : JSON.stringify(payload),
  }), bindings);
}

async function json(response, status = 200) {
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}

async function browse(params = {}, bindings) {
  return json(await request(`${root}?${new URLSearchParams(params)}`, { bindings }));
}

test('guests can page published listings without skips or duplicates across ties', async () => {
  const first = await browse();
  assert.equal(first.items.length, 12);
  assert.equal(first.hasMore, true);
  const entire = await browse({ limit: '20' });
  assert.equal(entire.hasMore, false);
  assert.equal(entire.nextCursor, null);
  assert.deepEqual(new Set(entire.items.map((listing) => listing.id)), new Set(published.map((listing) => listing.id)));
  assert.deepEqual(Object.keys(entire.items[0]).sort(),
    ['city', 'fuel', 'id', 'image', 'odometerKm', 'pricePaise', 'publishedAt', 'slug', 'title', 'transmission', 'year'].sort());
  for (const sort of ['latest', 'price-asc', 'price-desc']) {
    const expected = [...published].sort((a, b) => {
      const byPrice = a.pricePaise - b.pricePaise;
      const byId = a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      return sort === 'latest' ? -byId : sort === 'price-asc' ? byPrice || byId : -byPrice || -byId;
    });
    const seen = [];
    let cursor;
    do {
      const result = await browse({ sort, limit: '2', ...(cursor ? { cursor } : {}) });
      seen.push(...result.items.map((listing) => listing.id));
      assert.equal(result.hasMore, Boolean(result.nextCursor));
      cursor = result.nextCursor;
    } while (cursor);
    assert.deepEqual(seen, expected.map((listing) => listing.id));
  }
});

test('search matches combined filters and rejects malformed queries', async () => {
  const result = await browse({
    q: 'ZX metro', make: 'aster', model: 'METRO', city: 'chennai', year: '2021',
    fuel: 'petrol', transmission: 'manual', minPricePaise: '54800000', maxPricePaise: '54800000',
  });
  assert.deepEqual(result.items.map((listing) => listing.id), ['aster-metro-demo-1']);
  assert.deepEqual(await browse({ q: 'no vehicle matches here' }), { items: [], hasMore: false, nextCursor: null });
  assert.deepEqual(await browse({ make: "x' or 1=1" }), { items: [], hasMore: false, nextCursor: null });
  const { nextCursor } = await browse({ limit: '2' });
  for (const query of [
    'limit=21', 'limit=0', 'year=0', 'sort=score', 'status=draft', 'fuel=steam', 'transmission=unknown',
    'city=chennai&city=pune', 'minPricePaise=100&maxPricePaise=50', 'minPricePaise=1.5', 'cursor=invalid',
    `sort=price-asc&cursor=${encodeURIComponent(nextCursor)}`,
  ]) {
    assert.equal((await json(await request(`${root}?${query}`), 400)).error.code, 'INVALID_MARKETPLACE_QUERY');
  }
});

test('public details exclude private metadata and follow the moderation state', async () => {
  const seed = published.find((item) => item.id === 'aster-metro-demo-1');
  await env.DB.prepare('UPDATE listings SET registration_number_masked = ? WHERE id = ?').bind('example-private-registration', seed.id).run();
  await env.DB.prepare("UPDATE users SET phone_e164 = ? WHERE id = 'demo-seller'").bind('+910000000000').run();
  const detail = await json(await request(`${root}/by-slug/${seed.slug}`));
  assert.deepEqual(await json(await request(`${root}/${seed.id}`)), detail);
  assert.equal(detail.seller.verification, 'unverified');
  assert.equal(detail.rcAvailable, true);
  assert.deepEqual(detail.imagePaths, [seed.image]);
  assert.deepEqual(Object.keys(detail.seller).sort(), ['businessName', 'type', 'verification']);
  for (const key of ['sellerId', 'sellerName', 'history', 'privateNote', 'revision', 'phone', 'email', 'registrationNumberMasked']) {
    assert.ok(!(key in detail), key);
  }
  const afterLogin = await request('/auth/demo', { method: 'POST', payload: { account: 'admin' } });
  assert.equal(afterLogin.status, 200);
  const cookie = afterLogin.headers.getSetCookie()[0].split(';')[0];
  const invisible = demoListings.filter((listing) => listing.status !== 'published');
  for (const { id, slug } of invisible) {
    assert.equal((await request(`${root}/by-slug/${slug}`)).status, 404);
    assert.equal((await request(`${root}/${id}`, { cookie })).status, 404);
  }
  const pending = invisible.find((item) => item.status === 'pending_review');
  const decision = await json(await request(`/admin/listings/${pending.id}/review`, {
    method: 'POST', cookie, payload: { revision: 1, decision: 'published', reason: 'Approved.', privateNote: 'Moderation only.' },
  }));
  const live = await json(await request(`${root}/by-slug/${pending.slug}`));
  assert.ok(!JSON.stringify(live).includes('Moderation only.'));
  assert.ok((await browse({ limit: '20' })).items.some((item) => item.id === pending.id));
  const sellerLogin = await request('/auth/demo', { method: 'POST', payload: { account: 'seller' } });
  const sellerCookie = sellerLogin.headers.getSetCookie()[0].split(';')[0];
  await json(await request(`/seller/listings/${pending.id}/status`, {
    method: 'POST', cookie: sellerCookie, payload: { revision: decision.revision, action: 'pause' },
  }));
  assert.equal((await request(`${root}/by-slug/${pending.slug}`)).status, 404);
  assert.ok(!(await browse({ limit: '20' })).items.some((item) => item.id === pending.id));
});

test('marketplace uses bounded indexed reads and reports D1 failures separately from no results', async () => {
  const cases = [
    [{}, 'listings_status_published_at'],
    [{ make: 'aster', model: 'metro' }, 'listings_status_make_model'],
    [{ sort: 'price-asc', maxPricePaise: '60000000' }, 'listings_status_price'],
  ];
  for (const [params, index] of cases) {
    const reads = [];
    const db = { prepare(sql) {
      return { bind(...args) {
        reads.push({ sql, args });
        return env.DB.prepare(sql).bind(...args);
      } };
    } };
    await browse(params, { ...env, DB: db });
    assert.equal(reads.length, 1);
    assert.equal(reads[0].args.at(-1), 13);
    const plan = await env.DB.prepare(`EXPLAIN QUERY PLAN ${reads[0].sql}`).bind(...reads[0].args).all();
    assert.ok(plan.results.some((step) => step.detail.includes(index)), JSON.stringify(plan.results));
  }
  const DB = { prepare() { throw new Error('private D1 error details'); } };
  for (const path of [root, `${root}/by-slug/aster-metro-demo-1`]) {
    const response = await request(path, { bindings: { ...env, DB } });
    const result = await json(response, 503);
    assert.equal(result.error.code, 'MARKETPLACE_UNAVAILABLE');
    assert.equal(result.items, undefined);
    assert.equal(result.error.requestId, response.headers.get('X-Request-Id'));
    assert.ok(!JSON.stringify(result).includes('private D1 error details'));
  }
});
