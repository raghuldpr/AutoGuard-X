import assert from 'node:assert/strict';
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';

const origin = new URL(process.argv[2] ?? 'http://127.0.0.1:5173');
assert.ok(['http:', 'https:'].includes(origin.protocol), 'Use an HTTP or HTTPS application origin.');
const get = origin.protocol === 'https:' ? httpsGet : httpGet;
const navigate = { 'Sec-Fetch-Mode': 'navigate', Accept: 'text/html' };

function request(path, headers) {
  return new Promise((resolve, reject) => {
    const call = get(new URL(path, origin), { headers, timeout: 5000 }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => resolve({
        statusCode: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(chunks),
      }));
    });
    call.on('timeout', () => call.destroy(new Error(`Timed out requesting ${path}`)));
    call.on('error', reject);
  });
}

for (const path of ['/', '/cars/aster-metro-demo-1', '/seller/listings/new', '/admin/reviews/example',
  '/buyer/enquiries', '/seller/leads/demo-metro-enquiry', '/buyer/saved', '/compare', '/reports/example',
  '/buyer/ownership-cost', '/seller/test-drives', '/buyer/offers/example/pay', '/admin/complaints']) {
  const response = await request(path, navigate);
  assert.equal(response.statusCode, 200, path);
  assert.match(response.headers['content-type'] ?? '', /text\/html/);
  assert.equal(response.headers['x-request-id'], undefined, path);
  assert.match(response.body.toString(), /<title>Autoguard X<\/title>/);
}

for (const image of ['hero', 'aster-metro', 'kestrel-trail', 'sable-crest']) {
  const response = await request(`/images/${image}.webp`);
  assert.equal(response.statusCode, 200, image);
  assert.match(response.headers['content-type'] ?? '', /image\/webp/);
  assert.equal(response.headers['x-request-id'], undefined);
  assert.ok(response.body.byteLength > 0);
}

const health = await request('/api/v1/health', navigate);
assert.equal(health.statusCode, 200);
assert.match(health.headers['content-type'] ?? '', /application\/json/);
assert.equal(health.headers['cache-control'], 'no-store');
const result = JSON.parse(health.body.toString());
assert.equal(result.status, 'ok');
assert.match(result.requestId, /^[0-9a-f-]{36}$/);
assert.equal(result.requestId, health.headers['x-request-id']);

const missing = await request('/api/v1/does-not-exist', navigate);
assert.equal(missing.statusCode, 404);
const { error } = JSON.parse(missing.body.toString());
assert.equal(error.code, 'NOT_FOUND');
assert.equal(error.requestId, missing.headers['x-request-id']);
assert.notEqual(error.requestId, result.requestId);

const browse = await request('/api/v1/listings?limit=1');
assert.equal(browse.statusCode, 200);
const page = JSON.parse(browse.body.toString());
assert.ok(page.items.length <= 1);
assert.equal(page.hasMore, Boolean(page.nextCursor));
if (page.items.length) {
  const item = page.items[0];
  const detail = await request(`/api/v1/listings/by-slug/${item.slug}`);
  assert.equal(detail.statusCode, 200);
  assert.equal(JSON.parse(detail.body.toString()).id, item.id);
}
const privateThread = await request('/api/v1/conversations/demo-metro-enquiry/messages');
assert.equal(privateThread.statusCode, 401);
assert.equal(JSON.parse(privateThread.body.toString()).error.code, 'SIGN_IN_REQUIRED');
console.log('SPA links, static images, API health, public marketplace and signed-out conversation access passed.');
