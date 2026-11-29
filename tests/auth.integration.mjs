import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { seededLocalDatabase } from './worker-fixture.mjs';
import worker from '../dist/autoguard_x/index.js';

const origin = 'https://autoguard.example';
const api = '/api/v1';
const clientId = 'test-client';
const testEmail = 'driver@example.invalid';
const adminEmail = 'admin@example.invalid';
let platform;
let env;

before(async () => {
  platform = await seededLocalDatabase();
  env = {
    DB: platform.env.DB,
    APP_ENV: 'test',
    APP_BASE_URL: origin,
    DEMO_MODE: 'true',
    SESSION_SECRET: 'unit-test-only-session-secret-32-bytes',
    OAUTH_PROVIDER: 'google',
    OAUTH_CLIENT_ID: clientId,
    OAUTH_CLIENT_SECRET: 'unit-test-only-oauth-secret',
    OAUTH_TEST_EMAIL_ALLOWLIST: `${testEmail},${adminEmail}`,
    ADMIN_EMAIL_ALLOWLIST: adminEmail,
  };
});

after(async () => { await platform?.dispose(); });

function request(path, { method = 'GET', cookie, receivedOrigin = origin, body, bindings = env } = {}) {
  const headers = new Headers();
  if (method !== 'GET') headers.set('Origin', receivedOrigin);
  if (cookie) headers.set('Cookie', cookie);
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  return worker.fetch(new Request(origin + api + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  }), bindings);
}

function cookieFrom(response, name) {
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith(`__Host-autoguard_${name}=`));
  assert.ok(cookie, `Expected ${name} cookie`);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /Secure/i);
  assert.match(cookie, /SameSite=Lax/i);
  return cookie.split(';')[0];
}

async function demo(account, cookie) {
  const response = await request('/auth/demo', { method: 'POST', body: { account }, cookie });
  assert.equal(response.status, 200);
  return { cookie: cookieFrom(response, 'session'), ...(await response.json()) };
}

test('demo sessions enforce roles, origin and revocation', async () => {
  assert.equal((await request('/me')).status, 401);
  const disabled = { ...env, DEMO_MODE: 'TRUE' };
  assert.equal((await (await request('/auth/options', { bindings: disabled })).json()).demoEnabled, false);
  assert.equal((await request('/auth/demo', { bindings: disabled, method: 'POST', body: { account: 'buyer' } })).status, 404);
  assert.equal((await request('/auth/demo', { method: 'POST', body: { account: 'admin' }, receivedOrigin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await request('/auth/demo', { method: 'POST', body: { account: 'buyer', padding: 'x'.repeat(4096) } })).status, 413);
  const buyer = await demo('buyer');
  assert.deepEqual(buyer.user.roles, ['buyer']);
  assert.equal((await request('/me', { cookie: buyer.cookie, bindings: disabled })).status, 401);
  assert.equal((await request('/workspaces/admin', { cookie: buyer.cookie })).status, 403);
  assert.equal((await request('/auth/onboarding', { method: 'POST', cookie: buyer.cookie, body: { displayName: 'New admin', roles: ['admin'] } })).status, 400);
  assert.equal((await request('/me', { method: 'PATCH', cookie: buyer.cookie, body: { roles: ['admin'] } })).status, 400);
  const dual = await demo('buyer-seller', buyer.cookie);
  assert.equal((await request('/me', { cookie: buyer.cookie })).status, 401);
  for (const role of ['buyer', 'seller']) assert.equal((await request(`/workspaces/${role}`, { cookie: dual.cookie })).status, 200);
  assert.equal((await request('/auth/logout', { method: 'POST', cookie: dual.cookie, receivedOrigin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await request('/me', { cookie: dual.cookie })).status, 200);
  const logout = await request('/auth/logout', { method: 'POST', cookie: dual.cookie });
  assert.match(logout.headers.getSetCookie()[0], /Max-Age=0/);
  assert.equal((await request('/me', { cookie: dual.cookie })).status, 401);
  const admin = await demo('admin');
  assert.equal((await request('/workspaces/admin', { cookie: admin.cookie })).status, 200);
  await env.DB.prepare("UPDATE user_sessions SET expires_at = ? WHERE user_id = 'demo-admin'").bind('2000-01-01T00:00:00.000Z').run();
  assert.equal((await request('/me', { cookie: admin.cookie })).status, 401);
  const seller = await demo('seller');
  await env.DB.prepare("UPDATE users SET account_status = 'suspended' WHERE id = 'demo-seller'").run();
  assert.equal((await request('/me', { cookie: seller.cookie })).status, 403);
});

test('Google callback consumes state once, verifies ID tokens and supports buyer and seller onboarding', async (t) => {
  const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
  const key = { ...await exportJWK(publicKey), kid: 'capstone-test-key', alg: 'RS256', use: 'sig' };
  let expectedNonce;
  let expectedChallenge;
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (url, options) => {
    if (String(url) === 'https://www.googleapis.com/oauth2/v3/certs') return Response.json({ keys: [key] });
    assert.equal(String(url), 'https://oauth2.googleapis.com/token');
    const { body } = options;
    assert.equal(body.get('redirect_uri'), `${origin}${api}/auth/callback`);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body.get('code_verifier')));
    assert.equal(Buffer.from(digest).toString('base64url'), expectedChallenge);
    const code = body.get('code');
    const email = code === 'admin' ? adminEmail : code === 'outside-roster' ? 'outside@example.invalid' : testEmail;
    const token = await new SignJWT({ email, email_verified: true, nonce: code === 'bad-nonce' ? 'wrong' : expectedNonce, name: 'Fixture User' })
      .setProtectedHeader({ alg: 'RS256', kid: key.kid })
      .setIssuer('https://accounts.google.com').setAudience(clientId).setSubject(code === 'admin' ? 'admin-subject' : 'buyer-subject')
      .setIssuedAt().setExpirationTime('5m').sign(privateKey);
    return Response.json({ id_token: token });
  };

  async function start(returnTo) {
    const params = new URLSearchParams({ returnTo });
    const response = await request(`/auth/start?${params}`);
    assert.equal(response.status, 302);
    const target = new URL(response.headers.get('Location'));
    assert.equal(target.origin, 'https://accounts.google.com');
    assert.equal(target.searchParams.get('code_challenge_method'), 'S256');
    expectedNonce = target.searchParams.get('nonce');
    expectedChallenge = target.searchParams.get('code_challenge');
    assert.equal(expectedChallenge.length, 43);
    return { state: target.searchParams.get('state'), cookie: cookieFrom(response, 'oauth') };
  }

  function finish({ state, cookie }, code) {
    return request(`/auth/callback?${new URLSearchParams({ state, code })}`, { cookie });
  }

  const valid = await start('/seller/listings/new');
  assert.equal((await finish({ ...valid, cookie: undefined }, 'buyer')).headers.get('Location'), '/login?error=invalid_state');
  const callback = await finish(valid, 'buyer');
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get('Location'), '/onboarding?returnTo=%2Fseller%2Flistings%2Fnew');
  const cookie = cookieFrom(callback, 'session');
  assert.equal((await finish(valid, 'buyer')).headers.get('Location'), '/login?error=invalid_state');
  assert.equal((await (await request('/me', { cookie })).json()).user.needsOnboarding, true);
  const onboard = await request('/auth/onboarding', {
    method: 'POST', cookie,
    body: { displayName: 'Driver', roles: ['buyer', 'seller'], sellerProfile: { city: 'Chennai', stateCode: 'tn' } },
  });
  assert.equal(onboard.status, 200);
  const { user } = await onboard.json();
  assert.deepEqual(user.roles.sort(), ['buyer', 'seller']);
  assert.deepEqual(user.sellerProfile, { city: 'Chennai', stateCode: 'TN' });
  assert.equal((await request('/workspaces/admin', { cookie })).status, 403);

  const invalid = await finish(await start('//elsewhere.example'), 'bad-nonce');
  assert.equal(invalid.headers.get('Location'), '/login?error=provider_unavailable');
  assert.equal((await finish(await start('/cars'), 'outside-roster')).headers.get('Location'), '/login?error=account_unavailable&returnTo=%2Fcars');
  const cancelled = await start('/cars');
  const cancellation = await request(`/auth/callback?${new URLSearchParams({ state: cancelled.state, error: 'access_denied' })}`, {
    cookie: cancelled.cookie,
  });
  assert.equal(cancellation.headers.get('Location'), '/login?error=cancelled&returnTo=%2Fcars');
  const expired = await start('/cars');
  await env.DB.prepare('UPDATE oauth_attempts SET expires_at = ?').bind('2000-01-01T00:00:00.000Z').run();
  assert.equal((await finish(expired, 'buyer')).headers.get('Location'), '/login?error=invalid_state');
  const privileged = await finish(await start('https://elsewhere.example'), 'admin');
  assert.equal(privileged.headers.get('Location'), '/onboarding');
  const adminCookie = cookieFrom(privileged, 'session');
  assert.equal((await request('/workspaces/admin', { cookie: adminCookie })).status, 200);
  assert.equal((await request('/workspaces/admin', { cookie: adminCookie, bindings: { ...env, ADMIN_EMAIL_ALLOWLIST: '' } })).status, 403);
});

test('GitHub fallback requires a verified primary email and a matching PKCE verifier', async (t) => {
  const bindings = { ...env, OAUTH_PROVIDER: 'github' };
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let pkceChallenge;
  let verified = false;

  globalThis.fetch = async (url, options) => {
    if (url === 'https://github.com/login/oauth/access_token') {
      const verifier = options.body.get('code_verifier');
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
      assert.equal(Buffer.from(digest).toString('base64url'), pkceChallenge);
      return Response.json({ access_token: 'test-provider-token' });
    }
    assert.equal(options.headers.Authorization, 'Bearer test-provider-token');
    if (url === 'https://api.github.com/user') return Response.json({ id: 42, login: 'fixture' });
    assert.equal(url, 'https://api.github.com/user/emails');
    return Response.json([{ email: testEmail, verified, primary: true }]);
  };

  async function attempt() {
    const start = await request('/auth/start', { bindings });
    const redirect = new URL(start.headers.get('Location'));
    assert.equal(redirect.origin, 'https://github.com');
    assert.equal(redirect.searchParams.get('scope'), 'user:email');
    pkceChallenge = redirect.searchParams.get('code_challenge');
    const state = redirect.searchParams.get('state');
    return request(`/auth/callback?${new URLSearchParams({ state, code: 'fixture' })}`, {
      bindings, cookie: cookieFrom(start, 'oauth'),
    });
  }

  assert.equal((await attempt()).headers.get('Location'), '/login?error=provider_unavailable');
  verified = true;
  const callback = await attempt();
  assert.equal(callback.headers.get('Location'), '/onboarding');
  const me = await request('/me', { bindings, cookie: cookieFrom(callback, 'session') });
  assert.equal((await me.json()).user.needsOnboarding, true, 'Do not link providers by email');
});
