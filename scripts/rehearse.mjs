import assert from 'node:assert/strict';
import worker from '../dist/autoguard_x/index.js';
import { seededLocalDatabase } from '../tests/worker-fixture.mjs';

const origin = 'https://autoguard.example';
const platform = await seededLocalDatabase();
const profile = [];
const sessionSecret = 'rehearsal-only-session-secret-for-fictional-data';
const retry = (value) => ({ ...value, idempotency_key: crypto.randomUUID() });

function measuredBinding(db, sample) {
  const originals = new WeakMap();
  function record(result) {
    if (typeof result.meta?.rows_read === 'number') sample.rowsRead += result.meta.rows_read;
    else sample.readMetadata = false;
    if (typeof result.meta?.rows_written === 'number') sample.rowsWritten += result.meta.rows_written;
    else sample.writeMetadata = false;
    return result;
  }
  function wrap(statement) {
    async function execute(method) {
      sample.dbCalls++;
      sample.statements++;
      return record(await statement[method]());
    }
    const proxy = {
      bind: (...args) => wrap(statement.bind(...args)),
      all: () => execute('all'),
      run: () => execute('run'),
      async first(column) {
        const row = (await execute('all')).results[0];
        return row === undefined ? null : column ? row[column] : row;
      },
    };
    originals.set(proxy, statement);
    return proxy;
  }
  return {
    prepare: (sql) => wrap(db.prepare(sql)),
    async batch(statements) {
      sample.dbCalls++;
      sample.statements += statements.length;
      return (await db.batch(statements.map((statement) => originals.get(statement)))).map(record);
    },
  };
}

async function request(step, path, { cookie, method = 'GET', payload, status = 200, common = false } = {}) {
  const headers = new Headers();
  if (cookie) headers.set('Cookie', cookie);
  if (method !== 'GET') headers.set('Origin', origin);
  if (payload !== undefined) headers.set('Content-Type', 'application/json');
  const sample = { step, dbCalls: 0, statements: 0, rowsRead: 0, rowsWritten: 0, readMetadata: true, writeMetadata: true };
  const before = process.cpuUsage();
  const response = await worker.fetch(new Request(`${origin}/api/v1${path}`, {
    method, headers, body: payload === undefined ? undefined : JSON.stringify(payload),
  }), { DB: measuredBinding(platform.env.DB, sample), APP_BASE_URL: origin, DEMO_MODE: 'true', SESSION_SECRET: sessionSecret });
  const cpu = process.cpuUsage(before);
  profile.push({
    step, D1Calls: sample.dbCalls, SQLStatements: sample.statements,
    rowsRead: sample.readMetadata ? sample.rowsRead : 'n/a',
    rowsWritten: sample.writeMetadata ? sample.rowsWritten : 'n/a',
    localNodeCpuMs: Math.round((cpu.user + cpu.system) / 100) / 10,
  });
  const body = await response.json();
  assert.equal(response.status, status, `${step}: ${JSON.stringify(body)}`);
  assert.ok(sample.statements <= 50, `${step}: D1 statement cap`);
  if (common) assert.ok(sample.statements <= 5, `${step}: common-route D1 target`);
  return { body, response };
}

const post = (step, path, cookie, payload, status = 200) => request(step, path, { cookie, method: 'POST', payload, status });
const patch = (step, path, cookie, payload) => request(step, path, { cookie, method: 'PATCH', payload });
async function signIn(account) {
  const { response } = await post(`Sign in as ${account}`, '/auth/demo', undefined, { account });
  return response.headers.getSetCookie()[0].split(';')[0];
}

try {
  const seller = await signIn('seller');
  const admin = await signIn('admin');
  const buyer = await signIn('buyer');
  const { body: draft } = await post('Save seller draft', '/seller/listings', seller, {
    title: 'Rehearsal Aster Metro', make: 'Aster', model: 'Metro', manufactureYear: 2022, fuelType: 'petrol',
    transmission: 'manual', odometerKm: 26500, city: 'Chennai', stateCode: 'TN', askingPricePaise: 59900000,
    rcAvailable: true, insuranceAvailable: true, serviceRecordAvailable: true, imagePaths: ['/images/aster-metro.webp'],
  }, 201);
  const { body: pending } = await post('Submit and generate evidence', `/seller/listings/${draft.id}/submit`, seller, { revision: draft.revision });
  await request('Unpublished detail is private', `/listings/${draft.id}`, { status: 404 });
  await post('Approve listing', `/admin/listings/${draft.id}/review`, admin, { revision: pending.revision, decision: 'published', reason: 'Fictional rehearsal listing.' });
  const { body: search } = await request('Browse as guest', '/listings?q=Rehearsal%20Aster', { common: true });
  assert.equal(search.items[0].id, draft.id);
  const { body: listing } = await request('Read public detail', `/listings/by-slug/${search.items[0].slug}`, { common: true });
  const { body: enquiry } = await post('Start enquiry', `/listings/${listing.id}/enquiries`, buyer, retry({ body: 'Could you tell me about the demo listing?' }), 201);
  const thread = `/conversations/${enquiry.conversationId}/messages`;
  await post('Seller replies', thread, seller, retry({ body: 'The listing is available for the capstone demo.' }), 201);
  const { body: history } = await request('Read buyer conversation', thread, { cookie: buyer, common: true });
  assert.equal(history.messages.length, 2);
  await request('Reject non-participant', thread, { cookie: admin, status: 404 });
  await post('Save car', `/listings/${listing.id}/save`, buyer, undefined, 201);
  const { body: shortlist } = await request('Read saved cars', '/saved-listings', { cookie: buyer, common: true });
  assert.ok(shortlist.items.some((item) => item.listing?.id === listing.id));
  await request('Compare two cars', `/listings/compare?ids=${listing.id},aster-metro-demo-1`, { cookie: buyer, common: true });
  const { body: evidence } = await request('Load evidence summary', `/listings/${listing.id}/ai-reports`, { cookie: buyer, common: true });
  assert.equal(evidence.state, 'available');
  await request('Read evidence findings', `/ai-reports/${evidence.report.id}`, { cookie: buyer, common: true });
  const { body: cost } = await post('Calculate ownership cost', '/tools/ownership-cost', buyer,
    { energy: 'fuel', distanceKm: 12000, efficiency: 15, energyPricePaise: 10000, insurancePaise: 1000000, maintenancePaise: 200000, otherPaise: 0 });
  assert.equal(cost.annualPaise, 9200000);
  const slot = (days) => ({
    start: new Date(Date.now() + days * 86400000).toISOString(),
    end: new Date(Date.now() + days * 86400000 + 1800000).toISOString(),
  });
  const { body: drive } = await post('Request test drive', `/listings/${listing.id}/test-drive-requests`, buyer, retry(slot(3)), 201);
  await patch('Propose alternate slot', `/test-drive-requests/${drive.id}`, seller, { action: 'propose', revision: 1, ...slot(4) });
  const { body: confirmed } = await patch('Confirm alternate slot', `/test-drive-requests/${drive.id}`, buyer, { action: 'accept', revision: 2 });
  assert.equal(confirmed.status, 'accepted');
  const { body: offer } = await post('Submit offer', `/listings/${listing.id}/offers`, buyer, retry({ amountPaise: 57500000 }), 201);
  await patch('Accept offer', `/offers/${offer.id}`, seller, { action: 'accept', revision: 1 });
  const { body: payment } = await post('Simulate successful payment', `/offers/${offer.id}/mock-payment`, buyer, retry({ outcome: 'success' }), 201);
  assert.equal(payment.status, 'succeeded');
  const { body: stillPublished } = await request('Confirm listing remains published', `/seller/listings/${listing.id}`, { cookie: seller });
  assert.equal(stillPublished.status, 'published');
  const { body: complaint } = await post('Submit listing complaint', '/complaints', buyer,
    { listingId: listing.id, category: 'other', description: 'Fictional rehearsal case.' }, 201);
  await patch('Resolve complaint', `/admin/complaints/${complaint.id}`, admin,
    { expectedStatus: 'open', status: 'resolved', resolutionNote: 'Reviewed for the rehearsal.' });
  const { body: mine } = await request('Check complaint as reporter', '/complaints', { cookie: buyer, common: true });
  assert.equal(mine.items[0].status, 'resolved');
  assert.ok(!('resolutionNote' in mine.items[0]));
  const { body: sold } = await post('Mark listing sold as seller', `/seller/listings/${listing.id}/status`, seller,
    { action: 'sold', revision: stillPublished.revision });
  assert.equal(sold.status, 'sold');
  await request('Sold detail is private', `/listings/by-slug/${listing.slug}`, { status: 404 });
  console.table(profile);
  console.log('Role rehearsal passed on disposable local D1. CPU figures describe the local Node process, distinct from hosted Worker CPU.');
} finally {
  await platform.dispose();
}
