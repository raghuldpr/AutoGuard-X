import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import type { AuthUser } from '../../../shared/auth';
import { ApiError, authApi } from '../../lib/api';

const remembered = 'autoguard-session';
const accountPath = /^\/(?:login|onboarding|settings|buyer|seller|admin|compare|reports|complaints)(?:\/|$)/;

const AuthContext = createContext<{
  user: AuthUser | null | undefined;
  error: string | null;
  load: () => Promise<void>;
  setUser: (user: AuthUser | null) => void;
} | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [user, updateUser] = useState<AuthUser | null>();
  const [error, setError] = useState<string | null>(null);
  const revision = useRef(0);
  const reading = useRef(false);

  const setUser = useCallback((next: AuthUser | null) => {
    revision.current += 1;
    updateUser(next);
    setError(null);
    if (next) localStorage.setItem(remembered, '1');
    else localStorage.removeItem(remembered);
  }, []);

  const load = useCallback(async () => {
    if (reading.current) return;
    reading.current = true;
    const startedAt = revision.current;
    updateUser(undefined);
    setError(null);
    try {
      const response = await authApi.me();
      if (revision.current === startedAt) setUser(response.user);
    } catch (failure) {
      if (revision.current !== startedAt) return;
      if (failure instanceof ApiError && failure.status === 401) {
        setUser(null);
      } else {
        updateUser(null);
        setError(failure instanceof ApiError ? failure.message : 'Sign-in is temporarily unavailable.');
      }
    } finally {
      reading.current = false;
    }
  }, [setUser]);

  const needsSession = accountPath.test(pathname);
  useEffect(() => {
    if (user === undefined && (needsSession || localStorage.getItem(remembered))) void load();
  }, [load, needsSession, user]);

  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (event.key === remembered) void load();
    };
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [load]);

  return <AuthContext.Provider value={{ user, error, load, setUser }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('Missing AuthProvider');
  return value;
}

export function authErrorMessage(error: unknown) {
  return error instanceof ApiError ? error.message : 'Temporarily unavailable. Please try again.';
}
