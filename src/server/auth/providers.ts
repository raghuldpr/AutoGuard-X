import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { OAuthProvider } from '../../shared/auth';
import type { Bindings } from '../env';

type Identity = { subject: string; email: string; displayName: string };
type Callback = { code: string; verifier: string; nonce: string; redirectUri: string; clientId: string; clientSecret: string };

const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), { timeoutDuration: 4500 });

async function providerJson(url: string, options: RequestInit) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('Identity provider request failed');
  return response.json<Record<string, unknown>>();
}

function identity(subject: unknown, email: unknown, name: unknown): Identity {
  if (typeof subject !== 'string' || !subject || subject.length > 255
    || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error('Identity provider did not return an eligible profile');
  }
  return {
    subject,
    email: email.toLowerCase(),
    displayName: (typeof name === 'string' && name.trim() ? name.trim() : email.split('@')[0]).slice(0, 120),
  };
}

function tokenRequest(callback: Callback, grantType?: string) {
  return {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: callback.code,
      client_id: callback.clientId,
      client_secret: callback.clientSecret,
      code_verifier: callback.verifier,
      redirect_uri: callback.redirectUri,
      ...(grantType ? { grant_type: grantType } : {}),
    }),
  };
}

export const providers = {
  google: {
    authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    scope: 'openid email profile',
    async exchange(callback: Callback) {
      const tokens = await providerJson('https://oauth2.googleapis.com/token', tokenRequest(callback, 'authorization_code'));
      if (typeof tokens.id_token !== 'string') throw new Error('Google ID token missing');
      const { payload } = await jwtVerify(tokens.id_token, googleKeys, {
        issuer: ['https://accounts.google.com', 'accounts.google.com'],
        audience: callback.clientId,
        algorithms: ['RS256'],
        requiredClaims: ['iat', 'exp', 'sub', 'nonce'],
        maxTokenAge: '10 min',
        clockTolerance: 5,
      });
      if (payload.nonce !== callback.nonce || (payload.azp !== undefined && payload.azp !== callback.clientId)
        || (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== callback.clientId)
        || payload.email_verified !== true) throw new Error('Google identity claims rejected');
      return identity(payload.sub, payload.email, payload.name);
    },
  },
  github: {
    authorizationUrl: 'https://github.com/login/oauth/authorize',
    scope: 'user:email',
    async exchange(callback: Callback) {
      const tokens = await providerJson('https://github.com/login/oauth/access_token', tokenRequest(callback));
      if (typeof tokens.access_token !== 'string') throw new Error('GitHub access token missing');
      const options = { headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${tokens.access_token}`,
        'User-Agent': 'Autoguard-X-Capstone',
      } };
      const [user, emails] = await Promise.all([
        providerJson('https://api.github.com/user', options),
        providerJson('https://api.github.com/user/emails', options),
      ]);
      const primary = Array.isArray(emails) ? emails.find((entry) => entry?.primary === true && entry.verified === true) : undefined;
      return identity(Number.isSafeInteger(user.id) ? String(user.id) : undefined, primary?.email, user.name || user.login);
    },
  },
};

export function configuredProvider(env: Bindings): OAuthProvider | null {
  const provider = env.OAUTH_PROVIDER || 'google';
  return (provider === 'google' || provider === 'github') && env.OAUTH_CLIENT_ID && env.OAUTH_CLIENT_SECRET
    ? provider : null;
}
