import type { Role } from './contracts';

export type OAuthProvider = 'google' | 'github';

export interface AuthUser {
  id: string;
  displayName: string;
  email: string;
  roles: Role[];
  sellerProfile: { city: string; stateCode: string } | null;
  needsOnboarding: boolean;
  isDemo: boolean;
}

export interface AuthResponse {
  user: AuthUser;
}

export interface AuthOptions {
  provider: OAuthProvider | null;
  demoEnabled: boolean;
}

export interface OnboardingInput {
  displayName: string;
  roles: ('buyer' | 'seller')[];
  sellerProfile?: { city: string; stateCode: string };
}

export type DemoAccount = 'buyer' | 'seller' | 'buyer-seller' | 'admin';

const appPath = /^\/(?:$|(?:cars|buyer|seller|admin|compare|reports|settings|complaints)(?:\/|$))/;

export function safeReturnTo(value: string | null | undefined) {
  if (!value || value.length > 512 || !value.startsWith('/')
    || /[\\\u0000-\u0020\u007f]/.test(value) || value.startsWith('//')) return null;
  const local = new URL(value, 'https://autoguard.invalid');
  if (local.origin !== 'https://autoguard.invalid' || !appPath.test(local.pathname)
    || /%2f|%5c/i.test(local.pathname)) return null;
  return local.pathname + local.search + local.hash;
}

export function defaultWorkspace(roles: readonly Role[]) {
  if (roles.includes('admin')) return '/admin';
  return roles.includes('seller') && !roles.includes('buyer') ? '/seller' : '/buyer';
}
