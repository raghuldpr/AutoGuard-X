import type { Hono } from 'hono/tiny';
import { bodyLimit } from 'hono/body-limit';
import { safeReturnTo, type AuthOptions, type DemoAccount, type OnboardingInput, type OAuthProvider } from '../../shared/auth';
import { API_BASE } from '../../shared/contracts';
import type { WorkerEnv } from '../env';
import { configuredProvider, providers } from './providers';
import { AuthError, type AuthContext, appOrigin, authCookie, demoEnabled, digest, emailAllowlist, isToken, jsonObject, randomToken, readyForAuth, requireOrigin } from './security';
import { issueSession, readSession, requireRole, revokeSession } from './sessions';

const callbackPath = `${API_BASE}/auth/callback`;
const attemptLifetime = 600;
const authBody = bodyLimit({
  maxSize: 4096,
  onError: () => { throw new AuthError(413, 'BODY_TOO_LARGE', 'This request is too large.'); },
});
const demoIds: Record<DemoAccount, string> = {
  buyer: 'demo-buyer',
  seller: 'demo-seller',
  'buyer-seller': 'demo-seller-two',
  admin: 'demo-admin',
};

function requireConfiguredAuth(context: AuthContext) {
  if (!readyForAuth(context)) throw new AuthError(503, 'AUTH_UNAVAILABLE', 'Sign-in is temporarily unavailable.');
}

function loginError(context: AuthContext, code: string, returnTo?: string | null) {
  const params = new URLSearchParams({ error: code });
  if (returnTo) params.set('returnTo', returnTo);
  return context.redirect(`/login?${params}`, 303);
}

async function startOAuth(context: AuthContext) {
  requireConfiguredAuth(context);
  const provider = configuredProvider(context.env);
  if (!provider) throw new AuthError(503, 'PROVIDER_UNAVAILABLE', 'The sign-in provider is unavailable.');
  if (!emailAllowlist(context.env.OAUTH_TEST_EMAIL_ALLOWLIST).size) {
    throw new AuthError(503, 'PROVIDER_UNAVAILABLE', 'The capstone test roster is unavailable.');
  }
  const [state, browser, verifier, nonce] = Array.from({ length: 4 }, randomToken);
  const [stateHash, browserHash, challenge] = await Promise.all([digest(state), digest(browser), digest(verifier)]);
  const now = new Date();
  const expires = new Date(now.getTime() + attemptLifetime * 1000);
  await context.env.DB.batch([
    context.env.DB.prepare(`
      DELETE FROM oauth_attempts WHERE state_hash IN (
        SELECT state_hash FROM oauth_attempts WHERE expires_at <= ? ORDER BY expires_at LIMIT 25
      )
    `).bind(now.toISOString()),
    context.env.DB.prepare(`
      INSERT INTO oauth_attempts (state_hash, browser_hash, provider, verifier, nonce, return_to, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(stateHash, browserHash, provider, verifier, nonce, safeReturnTo(context.req.query('returnTo')), expires.toISOString()),
  ]);
  const target = new URL(providers[provider].authorizationUrl);
  target.search = new URLSearchParams({
    client_id: context.env.OAUTH_CLIENT_ID!,
    redirect_uri: `${appOrigin(context.env)}${callbackPath}`,
    response_type: 'code',
    scope: providers[provider].scope,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...(provider === 'google' ? { nonce } : {}),
  }).toString();
  authCookie(context, 'oauth', browser, attemptLifetime);
  context.header('Referrer-Policy', 'no-referrer');
  return context.redirect(target.toString());
}

interface Attempt {
  provider: OAuthProvider;
  verifier: string;
  nonce: string;
  return_to: string | null;
}

async function completeOAuth(context: AuthContext) {
  context.header('Referrer-Policy', 'no-referrer');
  const provider = configuredProvider(context.env);
  if (!readyForAuth(context) || !provider) return loginError(context, 'provider_unavailable');
  const state = context.req.query('state');
  const browser = authCookie(context, 'oauth');
  if (!isToken(state) || !isToken(browser)) return loginError(context, 'invalid_state');
  const [stateHash, browserHash] = await Promise.all([digest(state), digest(browser)]);
  const attempt = await context.env.DB.prepare(`
    DELETE FROM oauth_attempts
    WHERE state_hash = ? AND browser_hash = ? AND expires_at > ? AND provider = ?
    RETURNING provider, verifier, nonce, return_to
  `).bind(stateHash, browserHash, new Date().toISOString(), provider).first<Attempt>();
  if (!attempt) return loginError(context, 'invalid_state');
  authCookie(context, 'oauth', '');
  const returnTo = safeReturnTo(attempt.return_to);
  const code = context.req.query('code');
  if (context.req.query('error') === 'access_denied') return loginError(context, 'cancelled', returnTo);
  if (!code || code.length > 2048 || context.req.query('error')) return loginError(context, 'provider_unavailable', returnTo);

  let identity;
  try {
    identity = await providers[attempt.provider].exchange({
      code, verifier: attempt.verifier, nonce: attempt.nonce,
      redirectUri: `${appOrigin(context.env)}${callbackPath}`,
      clientId: context.env.OAUTH_CLIENT_ID!,
      clientSecret: context.env.OAUTH_CLIENT_SECRET!,
    });
  } catch {
    return loginError(context, 'provider_unavailable', returnTo);
  }
  if (!emailAllowlist(context.env.OAUTH_TEST_EMAIL_ALLOWLIST).has(identity.email)) {
    return loginError(context, 'account_unavailable', returnTo);
  }

  const now = new Date().toISOString();
  const user = await context.env.DB.prepare(`
    INSERT INTO users (id, auth_provider, provider_subject, email, display_name, email_verified_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (auth_provider, provider_subject) DO UPDATE
    SET email = excluded.email, email_verified_at = excluded.email_verified_at, updated_at = excluded.updated_at
    RETURNING id, account_status
  `).bind(crypto.randomUUID(), provider, identity.subject, identity.email, identity.displayName, now, now, now)
    .first<{ id: string; account_status: string }>();
  if (user?.account_status !== 'active') return loginError(context, 'account_unavailable', returnTo);
  if (emailAllowlist(context.env.ADMIN_EMAIL_ALLOWLIST).has(identity.email)) {
    await context.env.DB.batch(roleWrites(context, user.id, ['admin'], now, null));
  }
  try {
    await issueSession(context, user.id);
  } catch (error) {
    if (error instanceof AuthError && error.status === 403) return loginError(context, 'account_unavailable', returnTo);
    throw error;
  }
  const next = returnTo ? `/onboarding?${new URLSearchParams({ returnTo })}` : '/onboarding';
  return context.redirect(next, 303);
}

function roleWrites(context: AuthContext, userId: string, roles: string[], now: string, actorId: string | null = userId) {
  const input = JSON.stringify(roles);
  return [
    context.env.DB.prepare(`
      INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, request_id, metadata_json, created_at)
      SELECT lower(hex(randomblob(16))), ?, 'role_change', 'user', ?, ?, json_object('role', wanted.value), ?
      FROM json_each(?) AS wanted
      JOIN users AS u ON u.id = ? AND u.account_status = 'active'
      WHERE NOT EXISTS (
        SELECT 1 FROM user_roles WHERE user_id = u.id AND role = wanted.value AND revoked_at IS NULL
      )
    `).bind(actorId, userId, context.var.requestId, now, input, userId),
    context.env.DB.prepare(`
      INSERT INTO user_roles (user_id, role, granted_at)
      SELECT u.id, wanted.value, ? FROM json_each(?) AS wanted
      JOIN users AS u ON u.id = ? AND u.account_status = 'active'
      WHERE 1
      ON CONFLICT (user_id, role) DO UPDATE SET granted_at = excluded.granted_at, revoked_at = NULL
      WHERE user_roles.revoked_at IS NOT NULL
    `).bind(now, input, userId),
  ];
}

function displayName(value: unknown) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name.length < 1 || name.length > 120 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new AuthError(400, 'INVALID_INPUT', 'Enter a display name between 1 and 120 characters.');
  }
  return name;
}

async function onboard(context: AuthContext) {
  requireOrigin(context);
  const user = await readSession(context);
  const body = await jsonObject(context);
  if (Object.keys(body).some((key) => !['displayName', 'roles', 'sellerProfile'].includes(key))
    || !Array.isArray(body.roles) || body.roles.length < 1 || body.roles.length > 2
    || !body.roles.every((role) => role === 'buyer' || role === 'seller')) {
    throw new AuthError(400, 'INVALID_INPUT', 'Choose buyer, seller, or both.');
  }
  if (user.isDemo) throw new AuthError(403, 'DEMO_PROFILE_FIXED', 'Demo workspace roles are fixed.');
  const name = displayName(body.displayName);
  const roles = [...new Set<OnboardingInput['roles'][number]>(body.roles)];
  const now = new Date().toISOString();
  const writes = [
    context.env.DB.prepare("UPDATE users SET display_name = ?, updated_at = ? WHERE id = ? AND account_status = 'active'")
      .bind(name, now, user.id),
    ...roleWrites(context, user.id, roles, now),
  ];
  if (roles.includes('seller')) {
    const profile = body.sellerProfile as Record<string, unknown> | undefined;
    const city = typeof profile?.city === 'string' ? profile.city.trim() : '';
    const stateCode = typeof profile?.stateCode === 'string' ? profile.stateCode.trim().toUpperCase() : '';
    if (!city || city.length > 100 || /[\u0000-\u001f\u007f]/.test(city) || !/^[A-Z]{2}$/.test(stateCode)) {
      throw new AuthError(400, 'INVALID_INPUT', 'Enter a city and a two-letter state code for the seller profile.');
    }
    writes.push(context.env.DB.prepare(`
      INSERT INTO seller_profiles (user_id, city, state_code, created_at, updated_at)
      SELECT id, ?, ?, ?, ? FROM users WHERE id = ? AND account_status = 'active'
      ON CONFLICT (user_id) DO UPDATE SET city = excluded.city, state_code = excluded.state_code,
        updated_at = excluded.updated_at
    `).bind(city, stateCode, now, now, user.id));
  }
  await context.env.DB.batch(writes);
  return context.json({ user: await readSession(context) });
}

export function registerAuthRoutes(app: Hono<WorkerEnv>) {
  app.get(`${API_BASE}/auth/options`, (context) => context.json<AuthOptions>({
    provider: readyForAuth(context) && emailAllowlist(context.env.OAUTH_TEST_EMAIL_ALLOWLIST).size
      ? configuredProvider(context.env) : null,
    demoEnabled: readyForAuth(context) && demoEnabled(context.env),
  }));
  app.get(`${API_BASE}/auth/start`, startOAuth);
  app.get(callbackPath, completeOAuth);
  app.post(`${API_BASE}/auth/demo`, authBody, async (context) => {
    if (!demoEnabled(context.env)) throw new AuthError(404, 'NOT_FOUND', 'API route not found.');
    requireOrigin(context);
    requireConfiguredAuth(context);
    const body = await jsonObject(context);
    if (typeof body.account !== 'string' || !Object.hasOwn(demoIds, body.account) || Object.keys(body).length !== 1) {
      throw new AuthError(400, 'INVALID_INPUT', 'Choose a demo account.');
    }
    const token = await issueSession(context, demoIds[body.account as DemoAccount]);
    return context.json({ user: await readSession(context, token) });
  });
  app.post(`${API_BASE}/auth/logout`, async (context) => {
    requireOrigin(context);
    await revokeSession(context);
    return context.json({ ok: true });
  });
  app.post(`${API_BASE}/auth/onboarding`, authBody, onboard);
  app.get(`${API_BASE}/me`, async (context) => context.json({ user: await readSession(context) }));
  app.patch(`${API_BASE}/me`, authBody, async (context) => {
    requireOrigin(context);
    const user = await readSession(context);
    const body = await jsonObject(context);
    if (Object.keys(body).length !== 1 || !('displayName' in body)) {
      throw new AuthError(400, 'INVALID_INPUT', 'Only your display name can be changed here.');
    }
    if (user.isDemo) throw new AuthError(403, 'DEMO_PROFILE_FIXED', 'Demo account settings are read-only.');
    const name = displayName(body.displayName);
    await context.env.DB.prepare("UPDATE users SET display_name = ?, updated_at = ? WHERE id = ? AND account_status = 'active'")
      .bind(name, new Date().toISOString(), user.id).run();
    return context.json({ user: await readSession(context) });
  });
  app.get(`${API_BASE}/workspaces/:role`, async (context) => {
    const role = context.req.param('role');
    if (role !== 'buyer' && role !== 'seller' && role !== 'admin') {
      throw new AuthError(404, 'NOT_FOUND', 'Workspace not found.');
    }
    await requireRole(context, role);
    return context.json({ role });
  });
}
