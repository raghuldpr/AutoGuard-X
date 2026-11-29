import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import type { WorkerEnv } from '../env';

export type AuthContext = Context<WorkerEnv>;

export class AuthError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 503,
    readonly code: string,
    message: string,
    readonly fieldErrors?: Record<string, string>,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

export function appOrigin(env: WorkerEnv['Bindings']) {
  try {
    const url = new URL(env.APP_BASE_URL ?? '');
    if (url.pathname !== '/' || url.username || url.password || url.search || url.hash) return null;
    if (url.protocol === 'https:') return url.origin;
    if (url.protocol === 'http:' && env.APP_ENV === 'development'
      && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return url.origin;
  } catch {
    return null;
  }
  return null;
}

export function requireOrigin(context: AuthContext) {
  const origin = appOrigin(context.env);
  if (!origin || new URL(context.req.url).origin !== origin || context.req.header('Origin') !== origin) {
    throw new AuthError(403, 'ORIGIN_DENIED', 'Open this page from the Autoguard X address and try again.');
  }
}

export function readyForAuth(context: AuthContext) {
  const origin = appOrigin(context.env);
  return Boolean(origin && origin === new URL(context.req.url).origin
    && (context.env.SESSION_SECRET?.length ?? 0) >= 32);
}

export function demoEnabled(env: WorkerEnv['Bindings']) {
  return env.DEMO_MODE === 'true';
}

export function emailAllowlist(value: string | undefined) {
  return new Set(value?.split(',').map((email) => email.trim().toLowerCase()).filter(Boolean) ?? []);
}

const encoder = new TextEncoder();

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
export const isToken = (value: string | null | undefined): value is string => Boolean(value && /^[\w-]{43}$/.test(value));

export async function digest(value: string) {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}

export async function sessionHash(env: WorkerEnv['Bindings'], token: string) {
  const secret = env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new AuthError(503, 'AUTH_UNAVAILABLE', 'Sign-in is temporarily unavailable.');
  }
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(token))));
}

export function authCookie(context: AuthContext, name: 'session' | 'oauth', value?: string, maxAge = 0) {
  const secure = appOrigin(context.env)?.startsWith('https:') ?? false;
  const cookie = `${secure ? '__Host-' : ''}autoguard_${name}`;
  if (value === undefined) return getCookie(context, cookie);
  setCookie(context, cookie, value, { path: '/', httpOnly: true, secure, sameSite: 'Lax', maxAge });
}

export async function jsonObject(context: AuthContext, maxLength = 4096) {
  if (!/^application\/json(?:\s*;|$)/i.test(context.req.header('Content-Type') ?? '')) {
    throw new AuthError(400, 'INVALID_INPUT', 'Send a JSON object.');
  }
  try {
    const raw = await context.req.text();
    if (raw.length > maxLength) throw new Error('Body too long');
    const value: unknown = JSON.parse(raw);
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // Malformed and oversized request bodies share the same response.
  }
  throw new AuthError(400, 'INVALID_INPUT', 'Send a valid JSON object.');
}
