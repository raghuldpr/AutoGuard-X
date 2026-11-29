import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { seededLocalDatabase } from './worker-fixture.mjs';
import worker from '../dist/autoguard_x/index.js';

const origin = 'https://autoguard.example';
const messages = (id) => `/conversations/${id}/messages`;
const enquiry = (id) => `/listings/${id}/enquiries`;
const message = (body) => ({ body, idempotency_key: crypto.randomUUID() });
let platform;
let env;
let buyer;
let seller;
let dual;
let admin;

function request(path, { method = 'GET', cookie, payload, requestOrigin = origin } = {}) {
  const headers = new Headers();
  if (method !== 'GET') headers.set('Origin', requestOrigin);
  if (cookie) headers.set('Cookie', cookie);
  if (payload !== undefined) headers.set('Content-Type', 'application/json');
  return worker.fetch(new Request(`${origin}/api/v1${path}`, {
    method, headers, body: payload === undefined ? undefined : JSON.stringify(payload),
  }), env);
}

const post = (path, cookie, payload) => request(path, { method: 'POST', cookie, payload });

async function json(response, status = 200) {
  const value = await response.json();
  assert.equal(response.status, status, JSON.stringify(value));
  return value;
}

before(async () => {
  platform = await seededLocalDatabase();
  env = { DB: platform.env.DB, APP_BASE_URL: origin, DEMO_MODE: 'true', SESSION_SECRET: 'enquiries-tests-only-session-secret' };
  [buyer, seller, dual, admin] = await Promise.all(['buyer', 'seller', 'buyer-seller', 'admin'].map(async (account) => {
    const response = await post('/auth/demo', undefined, { account });
    assert.equal(response.status, 200);
    return response.headers.getSetCookie()[0].split(';')[0];
  }));
});

after(async () => { await platform?.dispose(); });

test('a seller can publish a vehicle through moderation, receive a buyer enquiry and reply', async () => {
  const title = 'P0 integration Metro';
  const draft = await json(await post('/seller/listings', seller, {
    title, make: 'Aster', model: 'Metro', manufactureYear: 2022, fuelType: 'petrol', transmission: 'manual',
    odometerKm: 32000, city: 'Chennai', stateCode: 'TN', askingPricePaise: 51000000,
    rcAvailable: true, insuranceAvailable: false, serviceRecordAvailable: true, imagePaths: ['/images/aster-metro.webp'],
  }), 201);
  const pending = await json(await post(`/seller/listings/${draft.id}/submit`, seller, { revision: draft.revision }));
  assert.equal((await post(enquiry(draft.id), buyer, message('Too early.'))).status, 404);
  await json(await post(`/admin/listings/${draft.id}/review`, admin, { revision: pending.revision, decision: 'published', reason: 'Capstone fixture.' }));
  const page = await json(await request('/listings?q=P0%20integration%20Metro'));
  assert.equal(page.items[0].title, title);
  const { id } = await json(await request(`/listings/by-slug/${page.items[0].slug}`));
  const initial = message('Hello, is this car still available?');
  const sent = await json(await post(enquiry(id), buyer, initial), 201);
  const leadPage = await json(await request('/conversations?role=seller', { cookie: seller }));
  assert.equal(leadPage.items[0].id, sent.conversationId);
  const reply = await json(await post(messages(sent.conversationId), seller, message('Yes, it is available.')), 201);
  const thread = await json(await request(messages(sent.conversationId), { cookie: buyer }));
  assert.equal(thread.conversation.listingSlug, page.items[0].slug);
  assert.deepEqual(thread.messages.map(({ id: key, sentByMe }) => [key, sentByMe]),
    [[sent.message.id, true], [reply.message.id, false]]);
  assert.equal(thread.conversation.role, 'buyer');
  assert.equal(thread.messages[1].body, 'Yes, it is available.');
});

test('only participants can read or write, and buyer accounts can enquire only on other published listings', async () => {
  const seededPath = messages('demo-metro-enquiry');
  assert.equal((await request(seededPath)).status, 401);
  for (const stranger of [dual, admin]) {
    assert.equal((await request(seededPath, { cookie: stranger })).status, 404);
    assert.equal((await post(seededPath, stranger, message('I am not in this conversation.'))).status, 404);
  }
  assert.equal((await request('/conversations?role=seller', { cookie: buyer })).status, 403);
  assert.equal((await post(enquiry('kestrel-trail-demo-1'), dual, message('Self enquiry.'))).status, 403);
  assert.equal((await post(enquiry('aster-metro-demo-1'), seller, message('Seller-only enrolment.'))).status, 403);
  assert.equal((await post(enquiry('aster-metro-demo-2'), dual, message('Not public.'))).status, 404);
  const other = await json(await post(enquiry('aster-metro-demo-1'), dual, message('Is the Metro still available?')), 201);
  const buyerView = await json(await request('/conversations?role=buyer', { cookie: dual }));
  const sellerView = await json(await request('/conversations?role=seller', { cookie: dual }));
  assert.ok(buyerView.items.some(({ id }) => id === other.conversationId));
  assert.ok(sellerView.items.some(({ id }) => id === 'demo-trail-enquiry'));
  assert.ok(!sellerView.items.some(({ id }) => id === other.conversationId));
  assert.equal((await request(seededPath, { method: 'POST', cookie: seller, payload: message('Invalid origin.'), requestOrigin: 'https://another.example' })).status, 403);
  assert.equal((await post(seededPath, seller, message(' '.repeat(8)))).status, 422);
  assert.equal((await post(seededPath, seller, message('a'.repeat(2001)))).status, 422);
  assert.equal((await post(seededPath, seller, { body: 'Text', idempotency_key: 'bad' })).status, 400);
});

test('concurrent retries return one message and reuse the same listing thread', async () => {
  const endpoint = enquiry('sable-crest-demo-1');
  const initial = message('Hi, is the Crest available?');
  const results = await Promise.all([post(endpoint, buyer, initial), post(endpoint, buyer, initial)]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 201]);
  const [first, second] = await Promise.all(results.map((response) => response.json()));
  assert.equal(first.conversationId, second.conversationId);
  assert.equal(first.message.id, second.message.id);
  assert.equal(Number(Boolean(first.replayed)) + Number(Boolean(second.replayed)), 1);
  assert.equal((await post(endpoint, buyer, { ...initial, body: 'Different text.' })).status, 409);
  const next = await json(await post(endpoint, buyer, message('I’d also like to ask about the service record.')), 201);
  assert.equal(next.conversationId, first.conversationId);

  const text = message('Thank you for your enquiry.');
  const replies = await Promise.all([post(messages(next.conversationId), seller, text), post(messages(next.conversationId), seller, text)]);
  assert.deepEqual(replies.map(({ status }) => status).sort(), [200, 201]);
  const thread = await json(await request(messages(next.conversationId), { cookie: buyer }));
  assert.equal(thread.messages.length, 3);
  assert.equal(thread.messages.filter(({ body }) => body === text.body).length, 1);
  assert.ok(thread.messages.every((entry) => !('idempotency_key' in entry) && !('sender_user_id' in entry)));

  await json(await post('/seller/listings/sable-crest-demo-1/status', seller, { revision: 1, action: 'pause' }));
  const previous = await json(await post(endpoint, buyer, initial));
  assert.equal(previous.replayed, true);
  assert.equal((await post(endpoint, buyer, message('Opening a new enquiry after pause.'))).status, 404);
  const pausedThread = await json(await request(messages(next.conversationId), { cookie: buyer }));
  assert.equal(pausedThread.conversation.listingSlug, null);
  assert.equal(pausedThread.conversation.listingTitle, thread.conversation.listingTitle);
  assert.equal((await post(messages(next.conversationId), buyer, message('Thanks for your reply.'))).status, 201);
});

test('inbox and message pages have bounded cursors, and reads do not mutate the thread', async () => {
  const seededId = 'demo-metro-enquiry';
  const db = env.DB;
  const ids = Array.from({ length: 22 }, (_, index) => `test-history-${String(index).padStart(2, '0')}`);
  await db.batch(ids.map((id) => db.prepare(`
    INSERT INTO messages (id, idempotency_key, conversation_id, sender_user_id, body, created_at)
    VALUES (?, ?, ?, 'demo-seller', ?, '2026-11-28T09:21:00.000Z')
  `).bind(id, crypto.randomUUID(), seededId, id)));
  const snapshot = () => db.prepare('SELECT updated_at, status FROM conversations WHERE id = ?').bind(seededId).first();
  const beforeRead = await snapshot();
  const latest = await json(await request(messages(seededId), { cookie: buyer }));
  assert.equal(latest.messages.length, 12);
  assert.ok(latest.hasMore);
  const older = await json(await request(`${messages(seededId)}?limit=20&cursor=${encodeURIComponent(latest.nextCursor)}`, { cookie: buyer }));
  assert.equal(older.hasMore, false);
  assert.ok(older.messages.every((item) => !latest.messages.some(({ id }) => id === item.id)));
  assert.equal(older.messages.length + latest.messages.length, 24);
  assert.deepEqual(await snapshot(), beforeRead);

  const first = await json(await request('/conversations?role=buyer&limit=1', { cookie: buyer }));
  assert.ok(first.hasMore);
  const second = await json(await request(`/conversations?role=buyer&limit=1&cursor=${encodeURIComponent(first.nextCursor)}`, { cookie: buyer }));
  assert.notEqual(first.items[0].id, second.items[0].id);
  assert.equal((await request(`${messages(seededId)}?limit=21`, { cookie: buyer })).status, 400);
  assert.equal((await request('/conversations?cursor=invalid', { cookie: buyer })).status, 400);
  await db.prepare("UPDATE conversations SET status = 'closed' WHERE id = ?").bind(seededId).run();
  assert.equal((await post(messages(seededId), buyer, message('Closed thread.'))).status, 409);
  assert.equal((await request(messages(seededId), { cookie: buyer })).status, 200);
});
