import { useEffect, useRef } from 'react';
import { CarFront } from 'lucide-react';
import { Link, NavLink, Outlet, Route, Routes, useLocation } from 'react-router';
import { PageState } from '../components/PageState';
import { Login, Onboarding, RequireAccount, Settings } from '../features/auth/AccountPages';
import { useAuth } from '../features/auth/AuthContext';
import type { Role } from '../../shared/contracts';
import { Marketplace } from '../features/marketplace/Marketplace';
import { VehicleDetail } from '../features/marketplace/VehicleDetail';
import { Home } from '../features/marketplace/Home';
import { ListingIndex } from '../features/listings/ListingViews';
import { NewListing, SellerListing } from '../features/listings/SellerListing';
import { AdminReview } from '../features/listings/AdminReview';
import { EnquiryInbox, EnquiryThread } from '../features/enquiries/EnquiryViews';
import { CompareCars, SavedCars } from '../features/buyer/Shortlist';
import { EvidenceReportPage, OwnershipCosts } from '../features/buyer/EvidenceTools';
import { ActivityPage, ComplaintsPage, MockPaymentPage } from '../features/transactions/ActivityViews';
import { WorkspaceSummary } from '../features/WorkspaceSummary';

const workspaces = {
  buyer: {
    title: 'Buyer workspace',
    links: { '/buyer': 'Overview', '/buyer/enquiries': 'Enquiries', '/buyer/saved': 'Saved cars', '/compare': 'Compare cars',
      '/buyer/ownership-cost': 'Ownership costs', '/buyer/test-drives': 'Test drives', '/buyer/offers': 'Offers' },
  },
  seller: {
    title: 'Seller workspace',
    links: { '/seller': 'Overview', '/seller/listings': 'Listings', '/seller/leads': 'Leads',
      '/seller/test-drives': 'Test drives', '/seller/offers': 'Offers' },
  },
  admin: {
    title: 'Admin workspace',
    links: { '/admin': 'Overview', '/admin/reviews': 'Review queue', '/admin/complaints': 'Complaints' },
  },
};

const roleLabels: Record<Role, string> = { buyer: 'Buyer', seller: 'Seller', admin: 'Admin' };

function AccountNavigation() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const [firstSegment] = pathname.slice(1).split('/');
  const active = Object.hasOwn(roleLabels, firstSegment) ? roleLabels[firstSegment as Role] : 'Account';
  if (!user) return <NavLink className="button button-secondary" to="/login">Sign in</NavLink>;
  return (
    <details className="account-menu" key={pathname} onKeyDown={(event) => {
      const menu = event.currentTarget;
      if (event.key === 'Escape' && menu.open) {
        menu.open = false;
        menu.querySelector('summary')?.focus();
      }
    }}>
      <summary className="button button-secondary">{active}</summary>
      <div className="account-menu-items">
        {user.roles.map((role) => <NavLink key={role} to={`/${role}`}>{roleLabels[role]} workspace</NavLink>)}
        {!user.needsOnboarding && <NavLink to="/complaints">My complaints</NavLink>}
        {user.needsOnboarding
          ? <NavLink to="/onboarding">Set up your account</NavLink>
          : <NavLink to="/settings">Account settings</NavLink>}
      </div>
    </details>
  );
}

function Brand() {
  return (
    <Link className="brand" to="/" aria-label="Autoguard X home">
      <CarFront aria-hidden="true" size={27} strokeWidth={1.75} />
      <span>AUTOGUARD <b>X</b></span>
    </Link>
  );
}

function Shell() {
  const { pathname, hash } = useLocation();
  const previousPath = useRef(pathname);
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    if (hash === '#how-it-works') {
      document.getElementById('how-it-works')?.scrollIntoView();
    } else {
      window.scrollTo(0, 0);
    }
    if (previousPath.current !== pathname && !hash) main.current?.focus({ preventScroll: true });
    previousPath.current = pathname;
  }, [pathname, hash]);

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="site-header">
        <div className="container header-content">
          <Brand />
          <nav className="public-nav" aria-label="Main navigation">
            <NavLink to="/cars">Browse cars</NavLink>
            <Link className="how-link" to="/#how-it-works">How it works</Link>
            <AccountNavigation />
          </nav>
        </div>
      </header>
      <main id="main" ref={main} tabIndex={-1}><Outlet /></main>
      <footer className="site-footer">
        <div className="container footer-content">
          <Brand />
          <p>Capstone demo, not a real marketplace</p>
        </div>
      </footer>
    </>
  );
}

function Workspace({ role }: { role: Role }) {
  const { title, links } = workspaces[role];
  return <RequireAccount role={role}>
    <div className="container workspace">
      <aside className="workspace-sidebar">
        <h2>{title}</h2>
        <nav aria-label={title}>
          {Object.entries(links).map(([path, name]) => (
            <NavLink key={path} to={path} end={path === `/${role}`}>{name}</NavLink>
          ))}
        </nav>
      </aside>
      <Outlet />
    </div>
  </RequireAccount>;
}

export function App() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Home />} />
        <Route path="cars" element={<Marketplace />} />
        <Route path="cars/:slug" element={<VehicleDetail />} />
        <Route path="compare" element={<RequireAccount role="buyer"><CompareCars /></RequireAccount>} />
        <Route path="reports/:reportId" element={<RequireAccount><EvidenceReportPage /></RequireAccount>} />
        <Route path="complaints" element={<RequireAccount><ComplaintsPage /></RequireAccount>} />
        <Route path="login" element={<Login />} />
        <Route path="onboarding" element={<RequireAccount><Onboarding /></RequireAccount>} />
        <Route path="settings" element={<RequireAccount><Settings /></RequireAccount>} />
        <Route path="buyer" element={<Workspace role="buyer" />}>
          <Route index element={<WorkspaceSummary role="buyer" />} />
          <Route path="enquiries" element={<EnquiryInbox role="buyer" />} />
          <Route path="enquiries/:id" element={<EnquiryThread role="buyer" />} />
          <Route path="saved" element={<SavedCars />} />
          <Route path="ownership-cost" element={<OwnershipCosts />} />
          <Route path="test-drives" element={<ActivityPage key="buyer-drives" role="buyer" kind="test-drive-requests" />} />
          <Route path="offers" element={<ActivityPage key="buyer-offers" role="buyer" kind="offers" />} />
          <Route path="offers/:id/pay" element={<MockPaymentPage />} />
        </Route>
        <Route path="seller" element={<Workspace role="seller" />}>
          <Route index element={<WorkspaceSummary role="seller" />} />
          <Route path="listings" element={<ListingIndex />} />
          <Route path="listings/new" element={<NewListing />} />
          <Route path="listings/:id/edit" element={<SellerListing />} />
          <Route path="leads" element={<EnquiryInbox role="seller" />} />
          <Route path="leads/:id" element={<EnquiryThread role="seller" />} />
          <Route path="test-drives" element={<ActivityPage key="seller-drives" role="seller" kind="test-drive-requests" />} />
          <Route path="offers" element={<ActivityPage key="seller-offers" role="seller" kind="offers" />} />
        </Route>
        <Route path="admin" element={<Workspace role="admin" />}>
          <Route index element={<WorkspaceSummary role="admin" />} />
          <Route path="reviews" element={<ListingIndex admin />} />
          <Route path="reviews/:id" element={<AdminReview />} />
          <Route path="complaints" element={<ComplaintsPage admin />} />
        </Route>
        <Route path="*" element={<PageState title="Page not found" detail="This address does not match a page in Autoguard X." action={{ to: '/', label: 'Go home' }} />} />
      </Route>
    </Routes>
  );
}
