import type { AuthUser } from '../../shared/auth';
import type { Role } from '../../shared/contracts';
import { AuthError, type AuthContext, authCookie, demoEnabled, emailAllowlist, isToken, randomToken, sessionHash } from './security';

const sessionLifetime = 8 * 60 * 60;

interface SessionRow {
  id: string;
  display_name: string;
  email: string;
  auth_provider: 'demo' | 'google' | 'github';
  account_status: string;
  email_verified_at: string | null;
  roles: string;
  city: string | null;
  state_code: string | null;
}

export async function readSession(context: AuthContext, token = authCookie(context, 'session')): Promise<AuthUser> {
  if (!isToken(token)) throw new AuthError(401, 'SIGN_IN_REQUIRED', 'Sign in to continue.');
  const hash = await sessionHash(context.env, token);
  const row = await context.env.DB.prepare(`
    SELECT u.id, u.display_name, u.email, u.auth_provider, u.account_status, u.email_verified_at,
           json_group_array(r.role) FILTER (WHERE r.role IS NOT NULL) AS roles,
           p.city, p.state_code
    FROM user_sessions AS s
    JOIN users AS u ON u.id = s.user_id
    LEFT JOIN user_roles AS r ON r.user_id = u.id AND r.revoked_at IS NULL
    LEFT JOIN seller_profiles AS p ON p.user_id = u.id
    WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?
    GROUP BY u.id
  `).bind(hash, new Date().toISOString()).first<SessionRow>();
  if (!row) throw new AuthError(401, 'SESSION_EXPIRED', 'Your session ended. Sign in again.');
  const isDemo = row.auth_provider === 'demo';
  if (isDemo && !demoEnabled(context.env)) {
    throw new AuthError(401, 'SESSION_EXPIRED', 'Demo sign-in is disabled.');
  }
  if (row.account_status !== 'active') {
    throw new AuthError(403, 'ACCOUNT_UNAVAILABLE', 'This account is unavailable.');
  }
  if (!isDemo && !emailAllowlist(context.env.OAUTH_TEST_EMAIL_ALLOWLIST).has(row.email)) {
    throw new AuthError(403, 'ACCOUNT_UNAVAILABLE', 'This account is outside the capstone test roster.');
  }

  const roles = (JSON.parse(row.roles) as Role[]).filter((role) =>
    role !== 'admin' || isDemo || Boolean(row.email_verified_at
      && emailAllowlist(context.env.ADMIN_EMAIL_ALLOWLIST).has(row.email)));
  return {
    id: row.id,
    displayName: row.display_name,
    email: row.email,
    roles,
    sellerProfile: row.city && row.state_code ? { city: row.city, stateCode: row.state_code } : null,
    needsOnboarding: roles.length === 0,
    isDemo,
  };
}

export async function requireRole(context: AuthContext, role: Role) {
  const user = await readSession(context);
  if (!user.roles.includes(role)) {
    throw new AuthError(403, 'ROLE_REQUIRED', 'Your account cannot access this workspace.');
  }
  return user;
}

export async function issueSession(context: AuthContext, userId: string) {
  const token = randomToken();
  const now = new Date();
  const expires = new Date(now.getTime() + sessionLifetime * 1000);
  const hash = await sessionHash(context.env, token);
  const existing = authCookie(context, 'session');
  const create = context.env.DB.prepare(`
    INSERT INTO user_sessions (token_hash, user_id, created_at, expires_at)
    SELECT ?, id, ?, ? FROM users WHERE id = ? AND account_status = 'active'
  `).bind(hash, now.toISOString(), expires.toISOString(), userId);
  const [result] = await context.env.DB.batch(isToken(existing) ? [
    create,
    context.env.DB.prepare(`
      UPDATE user_sessions SET revoked_at = ?
      WHERE token_hash = ? AND revoked_at IS NULL
        AND EXISTS (SELECT 1 FROM user_sessions WHERE token_hash = ?)
    `).bind(now.toISOString(), await sessionHash(context.env, existing), hash),
  ] : [create]);
  if (!result?.meta.changes) throw new AuthError(403, 'ACCOUNT_UNAVAILABLE', 'This account is unavailable.');
  authCookie(context, 'session', token, sessionLifetime);
  return token;
}

export async function revokeSession(context: AuthContext) {
  const token = authCookie(context, 'session');
  if (isToken(token)) {
    await context.env.DB.prepare('UPDATE user_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL')
      .bind(new Date().toISOString(), await sessionHash(context.env, token)).run();
  }
  authCookie(context, 'session', '');
}
