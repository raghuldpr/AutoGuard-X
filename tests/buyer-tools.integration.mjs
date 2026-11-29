import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { seededLocalDatabase } from './worker-fixture.mjs';
import worker from '../dist/autoguard_x/index.js';

const origin = 'https://autoguard.example';
const metro = 'aster-metro-demo-1';
const trail = 'kestrel-trail-demo-1';
const hidden = 'aster-metro-demo-2';
let platform, env, buyer, seller, dual, admin;

function request(path, cookie, method = 'GET', input) {
  const headers = new Headers();
  if (method !== 'GET') headers.set('Origin', origin);
  if (cookie) headers.set('Cookie', cookie);
  if (input !== undefined) headers.set('Content-Type', 'application/json');
  return worker.fetch(new Request(`${origin}/api/v1${path}`, {
    method, headers, body: input === undefined ? undefined : JSON.stringify(input),
  }), env);
}
const post = (path, cookie, input) => request(path, cookie, 'POST', input);
const patch = (path, cookie, input) => request(path, cookie, 'PATCH', input);
const keyed = (input) => ({ ...input, idempotency_key: crypto.randomUUID() });

async function json(response, status = 200) {
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}

before(async () => {
  platform = await seededLocalDatabase();
  env = { DB: platform.env.DB, APP_BASE_URL: origin, DEMO_MODE: 'true', SESSION_SECRET: 'buyer-tools-fixtures-only-session-key' };
  [buyer, seller, dual, admin] = await Promise.all(['buyer', 'seller', 'buyer-seller', 'admin'].map(async (account) => {
    const response = await post('/auth/demo', undefined, { account });
    assert.equal(response.status, 200);
    return response.headers.getSetCookie()[0].split(';')[0];
  }));
});
after(async () => { await platform?.dispose(); });

test('saves are idempotent and buyer-scoped, and comparison exposes only three published DTOs', async () => {
  assert.equal((await post(`/listings/${hidden}/save`, buyer)).status, 404);
  assert.equal((await post(`/listings/${metro}/save`, seller)).status, 403);
  const saved = await json(await post(`/listings/${metro}/save`, buyer), 201);
  assert.deepEqual(await json(await post(`/listings/${metro}/save`, buyer)), saved);
  await json(await request(`/saved-listings/${saved.id}`, dual, 'DELETE'));
  assert.equal((await json(await request('/saved-listings', buyer))).items[0].listing.id, metro);
  assert.equal((await json(await request('/saved-listings?limit=1', dual))).items.length, 0);
  const batch = await json(await request(`/listings/compare?ids=${trail},${hidden},${metro}`, buyer));
  assert.equal(batch.items[0].listing.id, trail);
  assert.equal(batch.items[1].listing, null);
  assert.equal(batch.items[2].listing.id, metro);
  assert.ok(!('revision' in batch.items[2].listing));
  assert.equal((await request(`/listings/compare?ids=${trail},${hidden},${metro},sable-crest-demo-1`, buyer)).status, 400);
  await json(await request(`/saved-listings/${saved.id}`, buyer, 'DELETE'));
  assert.equal((await json(await request('/saved-listings', buyer))).items.length, 0);
});

test('evidence is generated at submit, shared across buyers, immutable and safely stale', async () => {
  const id = await json(await post('/seller/listings', seller, {
    title: 'Evidence fixture', make: 'Unknown', model: 'Unmatched', manufactureYear: 2022, fuelType: 'petrol',
    transmission: 'manual', odometerKm: 1000, city: 'Chennai', stateCode: 'TN', askingPricePaise: 50000000,
    rcAvailable: true, insuranceAvailable: false, serviceRecordAvailable: false, imagePaths: ['/images/aster-metro.webp'],
  }), 201);
  const path = `/listings/${id.id}/ai-reports`;
  assert.equal((await json(await request(path, seller))).state, 'unavailable');
  const submitted = await json(await post(`/seller/listings/${id.id}/submit`, seller, { revision: id.revision }));
  assert.equal((await request(path, buyer)).status, 404);
  const initial = (await json(await request(path, seller))).report;
  assert.equal(initial.estimate.status, 'insufficient_data');
  assert.equal(initial.estimate.lowPaise, null);
  assert.equal((await json(await post(path, seller))).id, initial.id);
  const published = await json(await post(`/admin/listings/${id.id}/review`, admin, { revision: submitted.revision, decision: 'published', reason: 'Synthetic test fixture.' }));
  assert.equal((await json(await request(path, buyer))).report.id, initial.id);
  assert.equal((await json(await request(path, dual))).report.id, initial.id);
  const snapshot = await json(await request(`/ai-reports/${initial.id}`, buyer));
  assert.ok(snapshot.findings.some((item) => item.verification === 'not_available'));
  assert.equal((await request(`/ai-reports/${initial.id}`)).status, 401);
  const paused = await json(await post(`/seller/listings/${id.id}/status`, seller, { revision: published.revision, action: 'pause' }));
  await json(await patch(`/seller/listings/${id.id}`, seller, { revision: paused.revision, make: 'Aster', model: 'Metro' }));
  assert.equal((await json(await request(path, seller))).state, 'stale');
  assert.equal((await request(`/ai-reports/${initial.id}`, seller)).status, 409);
  const [a, b] = await Promise.all([post(path, seller), post(path, seller)]).then((responses) => Promise.all(responses.map((response) => json(response))));
  assert.equal(a.id, b.id);
  assert.notEqual(a.id, initial.id);
  assert.equal((await json(await request(path, seller))).report.estimate.status, 'estimated');
});

test('ownership cost arithmetic uses the supplied values and rejects invalid efficiencies', async () => {
  const input = { energy: 'fuel', distanceKm: 12000, efficiency: 15, energyPricePaise: 10000, insurancePaise: 1000000, maintenancePaise: 200000, otherPaise: 0 };
  const value = await json(await post('/tools/ownership-cost', buyer, input));
  assert.equal(value.annualPaise, 9200000);
  assert.equal(value.monthlyPaise, 766667);
  assert.equal(value.rulesVersion, '1.0');
  assert.equal(new Date(value.calculatedAt).toISOString(), value.calculatedAt);
  assert.equal((await post('/tools/ownership-cost', buyer, { ...input, efficiency: 0 })).status, 422);
});

test('test-drive alternative times require buyer confirmation and block stale updates', async () => {
  const makeSlot = (days) => ({ start: new Date(Date.now() + days * 86400000).toISOString(), end: new Date(Date.now() + days * 86400000 + 1800000).toISOString() });
  const original = keyed({ ...makeSlot(4), buyerNote: '  Please confirm where to meet.  ' });
  const path = `/listings/${metro}/test-drive-requests`;
  const drive = await json(await post(path, buyer, original), 201);
  assert.equal((await json(await post(path, buyer, original))).id, drive.id);
  assert.equal((await post(path, buyer, { ...original, buyerNote: 'A different note.' })).status, 409);
  const sellerDrives = await json(await request('/test-drive-requests?role=seller', seller));
  assert.equal(sellerDrives.items.find(({ id }) => id === drive.id).buyerNote, 'Please confirm where to meet.');
  const otherDrives = await json(await request('/test-drive-requests?role=buyer', dual));
  assert.ok(!otherDrives.items.some(({ id }) => id === drive.id));
  assert.equal((await post(`/listings/${trail}/test-drive-requests`, dual, keyed(makeSlot(4)))).status, 403);
  const detail = `/test-drive-requests/${drive.id}`;
  assert.equal((await patch(detail, dual, { action: 'accept', revision: 1 })).status, 404);
  const alternative = makeSlot(5);
  const proposed = await json(await patch(detail, seller, { action: 'propose', revision: 1, ...alternative }));
  assert.equal(proposed.status, 'reschedule_proposed');
  const page = await json(await request('/test-drive-requests?role=buyer', buyer));
  assert.equal(page.items.find(({ id }) => id === drive.id).proposedStart, alternative.start);
  assert.equal((await patch(detail, buyer, { action: 'accept', revision: 1 })).status, 409);
  assert.equal((await json(await patch(detail, buyer, { action: 'accept', revision: 2 }))).status, 'accepted');
  assert.equal((await json(await patch(detail, seller, { action: 'cancel', revision: 3 }))).status, 'cancelled');
});

test('accepted offers support failure and retry-safe mock success without a listing state change', async () => {
  const path = `/listings/${metro}/offers`;
  const input = keyed({ amountPaise: 52000000, message: '  Subject to a test drive.  ' });
  const offer = await json(await post(path, buyer, input), 201);
  assert.equal((await json(await post(path, buyer, input))).id, offer.id);
  assert.equal((await post(path, buyer, { ...input, message: 'A different note.' })).status, 409);
  const url = `/offers/${offer.id}`;
  const pay = url + '/mock-payment';
  assert.equal((await json(await request(url, seller))).message, 'Subject to a test drive.');
  assert.equal((await request(url, dual)).status, 404);
  assert.equal((await post(pay, buyer, keyed({ outcome: 'success' }))).status, 409);
  const competitor = await json(await post(path, dual, keyed({ amountPaise: 50000000 })), 201);
  assert.equal((await json(await patch(url, seller, { action: 'accept', revision: 1 }))).status, 'accepted');
  assert.equal((await patch(`/offers/${competitor.id}`, seller, { action: 'accept', revision: 1 })).status, 409);
  assert.equal((await post(pay, dual, keyed({ outcome: 'success' }))).status, 404);
  assert.equal((await json(await post(pay, buyer, keyed({ outcome: 'failure' })), 201)).status, 'failed');
  const success = keyed({ outcome: 'success' });
  const attempts = await Promise.all([post(pay, buyer, success), post(pay, buyer, success)]);
  assert.deepEqual(attempts.map(({ status }) => status).sort(), [200, 201]);
  const [one, two] = await Promise.all(attempts.map((response) => response.json()));
  assert.deepEqual(one, two);
  assert.equal(one.amountPaise, input.amountPaise);
  assert.equal((await post(pay, buyer, keyed({ outcome: 'success' }))).status, 409);
  assert.equal((await json(await request(url, buyer))).paymentStatus, 'succeeded');
  assert.equal((await json(await request(`/seller/listings/${metro}`, seller))).status, 'published');
  await env.DB.prepare("UPDATE offers SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").bind(competitor.id).run();
  assert.equal((await json(await request(`/offers/${competitor.id}`, dual))).status, 'expired');
  assert.equal((await patch(`/offers/${competitor.id}`, dual, { action: 'withdraw', revision: 1 })).status, 409);
  const audit = await env.DB.prepare("SELECT id FROM audit_events WHERE entity_id=? AND action='mock_payment'").bind(offer.id).all();
  assert.equal(audit.results.length, 2);
});

test('complaint notes stay private to admin and resolution is traceable', async () => {
  const complaint = await json(await post('/complaints', buyer, { listingId: metro, category: 'other', description: 'Fixture complaint.' }), 201);
  assert.equal((await request('/admin/complaints', seller)).status, 403);
  const url = `/admin/complaints/${complaint.id}`;
  assert.equal((await patch(url, seller, { expectedStatus: 'open', status: 'resolved', resolutionNote: 'Denied.' })).status, 403);
  await json(await patch(url, admin, { expectedStatus: 'open', status: 'under_review', resolutionNote: 'Private review note.' }));
  await json(await patch(url, admin, { expectedStatus: 'under_review', status: 'resolved', resolutionNote: 'Private resolution note.' }));
  const mine = (await json(await request('/complaints', buyer))).items[0];
  assert.equal(mine.status, 'resolved');
  assert.ok(!('resolutionNote' in mine));
  assert.equal((await json(await request('/complaints', dual))).items.length, 0);
  const review = (await json(await request('/admin/complaints?status=resolved', admin))).items[0];
  assert.equal(review.resolutionNote, 'Private resolution note.');
  assert.equal(review.targetUserName, null);
});

test('a conversation report targets only the other participant and is visible only to the reporter and admin', async () => {
  const input = { conversationId: 'demo-metro-enquiry', category: 'other', description: 'Fictional conversation report.' };
  assert.equal((await post('/complaints', dual, input)).status, 404);
  assert.equal((await post('/complaints', buyer, { ...input, targetUserId: 'demo-admin' })).status, 422);
  assert.equal((await post('/complaints', buyer, { ...input, listingId: metro })).status, 422);
  const complaint = await json(await post('/complaints', buyer, input), 201);
  const mine = (await json(await request('/complaints', buyer))).items.find(({ id }) => id === complaint.id);
  assert.equal(mine.targetUserName, 'Demo Seller');
  assert.equal(mine.listingTitle, 'Aster Metro ZX');
  assert.ok(!(await json(await request('/complaints', seller))).items.some(({ id }) => id === complaint.id));
  const queue = await json(await request('/admin/complaints?status=open', admin));
  assert.ok(queue.items.some((item) => item.id === complaint.id && item.targetUserName === 'Demo Seller'));
});
