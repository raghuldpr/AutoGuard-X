import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { defaultWorkspace, safeReturnTo, type AuthOptions, type AuthUser, type DemoAccount, type OnboardingInput } from '../../../shared/auth';
import { API_BASE, type Role } from '../../../shared/contracts';
import { PageState } from '../../components/PageState';
import { authApi } from '../../lib/api';
import { authErrorMessage, useAuth } from './AuthContext';

const demoAccounts = [
  { id: 'buyer', name: 'Buyer', detail: 'Browse and manage enquiries' },
  { id: 'seller', name: 'Seller', detail: 'Open the listing workspace' },
  { id: 'buyer-seller', name: 'Buyer and seller', detail: 'Switch between both workspaces' },
  { id: 'admin', name: 'Admin', detail: 'Open the review workspace' },
] satisfies { id: DemoAccount; name: string; detail: string }[];

const callbackMessages: Record<string, string> = {
  cancelled: 'Sign-in was cancelled. You can try again.',
  invalid_state: 'This sign-in attempt ended. Start again from this page.',
  account_unavailable: 'This account is unavailable or outside the capstone test roster.',
  provider_unavailable: 'The sign-in provider is temporarily unavailable.',
};

function intro(title: string, detail: string) {
  return <><h1>{title}</h1><p className="auth-description">{detail}</p></>;
}

export function Login() {
  const { user, setUser, error: sessionError } = useAuth();
  const [params] = useSearchParams();
  const returnTo = safeReturnTo(params.get('returnTo'));
  const [options, setOptions] = useState<AuthOptions>();
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState<DemoAccount | null>(null);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    const controller = new AbortController();
    authApi.options(controller.signal).then(setOptions).catch((failure) => {
      if (!controller.signal.aborted) setError(authErrorMessage(failure));
    });
    return () => controller.abort();
  }, [attempt]);

  if (user) {
    const onboarding = returnTo ? `/onboarding?${new URLSearchParams({ returnTo })}` : '/onboarding';
    return <Navigate to={user.needsOnboarding ? onboarding : returnTo ?? defaultWorkspace(user.roles)} replace />;
  }

  async function signIn(account: DemoAccount) {
    setPending(account);
    setError('');
    try {
      const response = await authApi.demo(account);
      setUser(response.user);
      navigate(returnTo ?? defaultWorkspace(response.user.roles), { replace: true });
    } catch (failure) {
      setError(authErrorMessage(failure));
    } finally {
      setPending(null);
    }
  }

  const message = error || sessionError || callbackMessages[params.get('error') ?? ''];
  return (
    <section className="container auth-page">
      <div className="auth-panel">
        {intro('Sign in', 'Open your Autoguard X workspace.')}
        {message && <p className="auth-message" role="alert">{message}</p>}
        {!options && !error && <p role="status">Checking sign-in options…</p>}
        {!options && error && <button className="button button-secondary" onClick={() => { setError(''); setAttempt(attempt + 1); }}>Try again</button>}
        {options?.provider && (
          <a className="button button-primary" href={`${API_BASE}/auth/start${returnTo ? `?${new URLSearchParams({ returnTo })}` : ''}`}>
            Continue with {options.provider === 'google' ? 'Google' : 'GitHub'}
          </a>
        )}
        {options && !options.provider && !options.demoEnabled && <p>Sign-in is unavailable. You can still <Link className="text-link" to="/cars">browse cars</Link>.</p>}
        {options?.demoEnabled && (
          <div className="demo-options">
            <h2>Demo login</h2>
            <p>Choose a fictional account to explore a workspace.</p>
            <div className="demo-grid">
              {demoAccounts.map((account) => (
                <button key={account.id} className="demo-account" type="button" onClick={() => void signIn(account.id)} disabled={pending !== null}>
                  <strong>{pending === account.id ? 'Signing in…' : account.name}</strong>
                  <span>{account.detail}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

export function RequireAccount({ role, children }: { role?: Role; children: ReactNode }) {
  const { user, error, load } = useAuth();
  const { pathname, search, hash } = useLocation();
  const target = safeReturnTo(pathname + search + hash);
  const params = target ? `?${new URLSearchParams({ returnTo: target })}` : '';
  if (error) return (
    <section className="container page-state">
      <h1>Account unavailable</h1>
      <p role="alert">{error}</p>
      <button className="button button-secondary" onClick={() => void load()}>Try again</button>
    </section>
  );
  if (user === undefined) return <PageState title="Checking your session" detail="This will only take a moment." />;
  if (!user) return <Navigate to={`/login${params}`} replace />;
  if (user.needsOnboarding && pathname !== '/onboarding') return <Navigate to={`/onboarding${params}`} replace />;
  if (role && !user.roles.includes(role)) return (
    <PageState title="Access denied" detail="Your account does not have access to this workspace."
      action={{ to: defaultWorkspace(user.roles), label: 'Go to your workspace' }} />
  );
  return children;
}

function OnboardingForm({ user, returnTo }: { user: AuthUser; returnTo: string | null }) {
  const [name, setName] = useState(user.displayName);
  const [buyer, setBuyer] = useState(!user.roles.includes('seller') || user.roles.includes('buyer'));
  const [seller, setSeller] = useState(user.roles.includes('seller'));
  const [city, setCity] = useState(user.sellerProfile?.city ?? '');
  const [stateCode, setStateCode] = useState(user.sellerProfile?.stateCode ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const { setUser } = useAuth();
  const navigate = useNavigate();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const roles: OnboardingInput['roles'] = [];
    if (buyer) roles.push('buyer');
    if (seller) roles.push('seller');
    setPending(true);
    setError('');
    try {
      const response = await authApi.onboard({ displayName: name, roles, ...(seller ? { sellerProfile: { city, stateCode } } : {}) });
      setUser(response.user);
      navigate(returnTo ?? defaultWorkspace(response.user.roles), { replace: true });
    } catch (failure) {
      setError(authErrorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  return <form className="auth-form" onSubmit={submit}>
    <label>Display name<input value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} /></label>
    <fieldset className="role-choice">
      <legend>Workspaces</legend>
      <label><input type="checkbox" checked={buyer} onChange={(event) => setBuyer(event.target.checked)} /> Buyer</label>
      <label><input type="checkbox" checked={seller} onChange={(event) => setSeller(event.target.checked)} /> Seller</label>
    </fieldset>
    {seller && <>
      <label>City<input value={city} onChange={(event) => setCity(event.target.value)} required maxLength={100} /></label>
      <label>Two-letter state code<input placeholder="TN" value={stateCode} onChange={(event) => setStateCode(event.target.value.toUpperCase())} required maxLength={2} pattern="[A-Z]{2}" /></label>
    </>}
    {error && <p className="auth-message" role="alert">{error}</p>}
    <button className="button button-primary" disabled={pending || (!buyer && !seller)}>{pending ? 'Saving…' : 'Save and continue'}</button>
  </form>;
}

export function Onboarding() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const returnTo = safeReturnTo(params.get('returnTo'));
  if (!user) return null;
  if (!user.needsOnboarding && (user.isDemo || params.get('edit') !== 'roles')) {
    return <Navigate to={returnTo ?? defaultWorkspace(user.roles)} replace />;
  }
  return <section className="container auth-page"><div className="auth-panel">
    {intro('Set up your account', 'Choose how you’ll use Autoguard X.')}
    <OnboardingForm user={user} returnTo={returnTo} />
  </div></section>;
}

export function Settings() {
  const { user, setUser } = useAuth();
  const [name, setName] = useState(user?.displayName ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const navigate = useNavigate();
  if (!user) return null;

  async function save(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError('');
    setSaved(false);
    try {
      setUser((await authApi.updateName(name)).user);
      setSaved(true);
    } catch (failure) {
      setError(authErrorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  async function logout() {
    setPending(true);
    setError('');
    try {
      await authApi.logout();
      setUser(null);
      navigate('/', { replace: true });
    } catch (failure) {
      setError(authErrorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  return <section className="container auth-page"><div className="auth-panel">
    {intro('Account settings', user.isDemo ? 'This fictional account has fixed settings.' : user.email)}
    {user.isDemo ? <p>{user.displayName}</p> : <>
      <form className="auth-form" onSubmit={save}>
        <label>Display name<input value={name} onChange={(event) => { setName(event.target.value); setSaved(false); }} required maxLength={120} /></label>
        <button className="button button-primary" disabled={pending || name.trim() === user.displayName}>Save display name</button>
      </form>
      <Link className="text-link" to="/onboarding?edit=roles">Manage buyer and seller workspaces</Link>
    </>}
    {error && <p className="auth-message" role="alert">{error}</p>}
    {saved && <p role="status">Display name saved.</p>}
    <button className="button button-secondary" onClick={() => void logout()} disabled={pending}>Sign out</button>
  </div></section>;
}
