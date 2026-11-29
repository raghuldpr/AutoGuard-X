import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { seededLocalDatabase } from './worker-fixture.mjs';
import worker from '../dist/autoguard_x/index.js';

const origin = 'https://autoguard.example';
const sellerPath = '/seller/listings';
const adminPath = '/admin/listings';
const queuePath = `${adminPath}/review-queue`;
const photos = ['/images/aster-metro.webp', '/images/kestrel-trail.webp', '/images/sable-crest.webp'];
const fields = {
  title: 'Fictional Metro', make: 'Aster', model: 'Metro', manufactureYear: 2021,
  fuelType: 'petrol', transmission: 'manual', odometerKm: 0, city: 'Chennai', stateCode: 'tn',
  askingPricePaise: 52_500_025, rcAvailable: true, insuranceAvailable: false,
  serviceRecordAvailable: true, imagePaths: photos.slice(0, 2),
};
let platform;
let env;
let seller;
let otherSeller;
let admin;
let buyer;

before(async () => {
  platform = await seededLocalDatabase();
  env = { DB: platform.env.DB, APP_BASE_URL: origin, DEMO_MODE: 'true', SESSION_SECRET: 'worker-test-only-32-byte-session-secret' };
  [seller, otherSeller, admin, buyer] = await Promise.all(['seller', 'buyer-seller', 'admin', 'buyer'].map(async (account) => {
    const login = await request('/auth/demo', { method: 'POST', body: { account } });
    assert.equal(login.status, 200);
    return login.headers.getSetCookie()[0].split(';')[0];
  }));
});

after(async () => { await platform?.dispose(); });

function request(path, { method = 'GET', cookie, source = origin, body } = {}) {
  const headers = new Headers();
  if (method !== 'GET') headers.set('Origin', source);
  if (cookie) headers.set('Cookie', cookie);
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  return worker.fetch(new Request(`${origin}/api/v1${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  }), env);
}

async function bodyOf(response, expected = 200) {
  const result = await response.json();
  assert.equal(response.status, expected, JSON.stringify(result));
  return result;
}

const write = (path, cookie, body, method = 'POST') => request(path, { method, cookie, body });
const get = (path, cookie) => request(path, { cookie }).then((response) => bodyOf(response));
const create = (values = fields) => write(sellerPath, seller, values).then((response) => bodyOf(response, 201));
const edit = (listing, values) => write(`${sellerPath}/${listing.id}`, seller, { ...values, revision: listing.revision }, 'PATCH');
const submit = (listing) => write(`${sellerPath}/${listing.id}/submit`, seller, { revision: listing.revision });
const decide = (listing, decision, reason, privateNote) =>
  write(`${adminPath}/${listing.id}/review`, admin, { revision: listing.revision, decision, reason, privateNote });

test('seller drafts are private, bounded in inventory, and retry-safe', async () => {
  assert.equal((await request(sellerPath)).status, 401);
  assert.equal((await request(queuePath, { cookie: buyer })).status, 403);
  assert.equal((await request(sellerPath, { cookie: buyer })).status, 403);
  assert.equal((await request(sellerPath, { method: 'POST', cookie: seller, body: fields, source: 'https://other.example' })).status, 403);
  const draftKey = crypto.randomUUID();
  const first = await bodyOf(await write(sellerPath, seller, { draftKey }), 201);
  assert.deepEqual(await bodyOf(await write(sellerPath, seller, { draftKey })), { ...first, replayed: true });
  const detail = await get(`${sellerPath}/${first.id}`, seller);
  assert.equal(detail.history.length, 1);
  assert.deepEqual(detail.imagePaths, []);
  assert.equal(detail.title, null);
  assert.equal((await request(`${sellerPath}/${first.id}`, { cookie: otherSeller })).status, 404);
  assert.equal((await write(`${sellerPath}/${first.id}`, otherSeller, { revision: first.revision, title: 'Cross-seller edit' }, 'PATCH')).status, 404);
  assert.equal((await write(`${sellerPath}/${first.id}/submit`, otherSeller, { revision: first.revision })).status, 404);
  const incomplete = await bodyOf(await submit(first), 422);
  assert.ok(incomplete.error.fieldErrors.imagePaths);
  assert.ok(incomplete.error.fieldErrors.insuranceAvailable);
  assert.equal((await edit(first, { status: 'published' })).status, 400);
  assert.equal((await edit(first, { imagePaths: ['https://example.com/car.webp'] })).status, 422);

  const page = await get(`${sellerPath}?limit=2`, seller);
  assert.equal(page.items.length, 2);
  assert.equal(page.hasMore, true);
  const second = await get(`${sellerPath}?limit=2&cursor=${encodeURIComponent(page.nextCursor)}`, seller);
  assert.ok(second.items.every((item) => !page.items.some((previous) => previous.id === item.id)));
  assert.equal((await request(`${sellerPath}?limit=21`, { cookie: seller })).status, 400);
});

test('request changes, resubmit and publish preserve history and private admin notes', async () => {
  const draft = await create();
  const ownerPath = `${sellerPath}/${draft.id}`;
  const pending = await bodyOf(await submit(draft));
  const queue = await get(queuePath, admin);
  assert.ok(queue.items.some((item) => item.id === draft.id));
  assert.ok(queue.items.every((item) => item.status === 'pending_review'));
  assert.equal((await submit(draft)).status, 409);
  assert.equal((await decide(pending, 'published', '   ')).status, 422);
  assert.equal((await write(`${adminPath}/${draft.id}/review`, buyer, { revision: pending.revision, decision: 'published', reason: 'Unauthorized' })).status, 403);
  const returned = await bodyOf(await decide(pending, 'changes_requested', 'Clarify service availability.', 'Internal note.'));
  const sellerView = await get(ownerPath, seller);
  assert.equal(sellerView.history[0].reason, 'Clarify service availability.');
  assert.equal(sellerView.history[0].status, 'changes_requested');
  assert.ok(!JSON.stringify(sellerView).includes('Internal note.'));
  const adminView = await get(`${adminPath}/${draft.id}`, admin);
  assert.equal(adminView.history[0].privateNote, 'Internal note.');
  assert.equal(adminView.history[0].actorName, 'Demo Admin');
  assert.equal(adminView.odometerKm, 0);
  assert.equal(adminView.insuranceAvailable, false);
  assert.equal(adminView.askingPricePaise, fields.askingPricePaise);
  assert.equal(adminView.stateCode, 'TN');

  const amended = await bodyOf(await edit(returned, { conditionClaim: 'Seller says service book is available.' }));
  const resubmitted = await bodyOf(await submit(amended));
  const published = await bodyOf(await decide(resubmitted, 'published', 'Listing can be published.'));
  assert.equal(published.status, 'published');
  const publishedView = await get(ownerPath, seller);
  assert.ok(publishedView.publishedAt);
  assert.deepEqual(publishedView.history.map((event) => event.status), ['published', 'pending_review', 'changes_requested', 'pending_review', 'draft']);
  assert.ok(!(await get(queuePath, admin)).items.some((item) => item.id === draft.id));
  assert.equal((await edit(published, { title: 'Changed public title' })).status, 409);
  const paused = await bodyOf(await write(`${ownerPath}/status`, seller, { revision: published.revision, action: 'pause' }));
  const updated = await bodyOf(await edit(paused, { title: 'Corrected title' }));
  const submittedAgain = await bodyOf(await submit(updated));
  const withdrawn = await bodyOf(await write(`${ownerPath}/status`, seller, { revision: submittedAgain.revision, action: 'withdraw' }));
  assert.equal(withdrawn.status, 'draft');
  const lastSubmission = await bodyOf(await submit(withdrawn));
  const republished = await bodyOf(await decide(lastSubmission, 'published', 'Reviewed corrected title.'));
  const sold = await bodyOf(await write(`${ownerPath}/status`, seller, { revision: republished.revision, action: 'sold' }));
  assert.equal(sold.status, 'sold');
  const archived = await bodyOf(await write(`${ownerPath}/status`, seller, { revision: sold.revision, action: 'archive' }));
  assert.equal(archived.status, 'archived');
});

test('concurrent edits and moderation produce one winner, with matching media and audit records', async () => {
  const draft = await create();
  const edits = await Promise.all([
    edit(draft, { imagePaths: [photos[1]] }), edit(draft, { imagePaths: [photos[2]] }),
  ]);
  assert.deepEqual(edits.map((response) => response.status).sort(), [200, 409]);
  const winningEdit = edits.findIndex((response) => response.status === 200);
  const edited = await bodyOf(edits[winningEdit]);
  assert.deepEqual((await get(`${sellerPath}/${draft.id}`, seller)).imagePaths, [photos[winningEdit + 1]]);
  const pending = await bodyOf(await submit(edited));
  const reviews = await Promise.all([
    decide(pending, 'rejected', 'Decision one.'), decide(pending, 'rejected', 'Decision two.'),
  ]);
  assert.deepEqual(reviews.map((response) => response.status).sort(), [200, 409]);
  const result = await get(`${sellerPath}/${draft.id}`, seller);
  assert.equal(result.status, 'rejected');
  assert.equal(result.history.filter((event) => event.status === 'rejected').length, 1);
  assert.equal(result.history[0].reason, reviews[0].status === 200 ? 'Decision one.' : 'Decision two.');
  const records = await env.DB.prepare(`
    SELECT r.status_event_id AS eventId, a.request_id AS requestId
    FROM listing_reviews AS r JOIN audit_events AS a ON a.entity_id = r.listing_id
      AND json_extract(a.metadata_json, '$.eventId') = r.status_event_id AND a.action = 'moderation'
    WHERE r.listing_id = ?
  `).bind(draft.id).all();
  assert.equal(records.results.length, 1);
  assert.equal(records.results[0].eventId, result.history[0].id);
  assert.equal(records.results[0].requestId, reviews.find((response) => response.status === 200).headers.get('X-Request-Id'));
});
