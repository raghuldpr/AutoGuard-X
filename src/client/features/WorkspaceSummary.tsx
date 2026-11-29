import { Link } from 'react-router';
import type { Role } from '../../shared/contracts';
import { buyerApi, enquiriesApi, listingsApi, transactionApi } from '../lib/api';
import { useAuth } from './auth/AuthContext';
import { ListingHeading, ListingLoadState, useListingQuery } from './listings/ListingViews';

interface SummaryItem { id: string; title: string }
interface SummarySection { title: string; path: string; more: boolean; items: SummaryItem[] }
const limit = '3';

function summarize<T extends { id: string }>(title: string, path: string,
  page: { items: T[]; nextCursor: string | null }, titleOf: (item: T) => string): SummarySection {
  return { title, path, more: Boolean(page.nextCursor), items: page.items.map((item) => ({ id: item.id, title: titleOf(item) })) };
}

const activityTitle = (item: { listingTitle: string }) => item.listingTitle;
const listingTitle = (item: { title: string | null }) => item.title || 'Untitled listing';

async function readSummary(role: string, signal: AbortSignal) {
  if (role === 'admin') {
    const [queue, complaints] = await Promise.all([
      listingsApi.queue(new URLSearchParams({ limit }), signal),
      transactionApi.adminComplaints(new URLSearchParams({ limit, status: 'open' }).toString(), signal),
    ]);
    return [summarize('Pending listing reviews', '/admin/reviews', queue, listingTitle),
      summarize('Open complaints', '/admin/complaints?status=open', complaints,
        (item) => item.targetUserName ?? item.listingTitle ?? 'Complaint')];
  }

  const query = new URLSearchParams({ role, limit }).toString();
  const activity = [enquiriesApi.inbox(query, signal), transactionApi.drives(query, signal), transactionApi.offers(query, signal)] as const;
  const seller = role === 'seller';
  const [enquiries, drives, offers, inventory] = await Promise.all([...activity,
    seller ? listingsApi.inventory(new URLSearchParams({ limit, status: 'published' }), signal).then((page) =>
      summarize('Published listings', '/seller/listings?status=published', page, listingTitle))
      : buyerApi.saved(new URLSearchParams({ limit }).toString(), signal).then((page) =>
        summarize('Saved cars', '/buyer/saved', page, (item) => item.listing?.title ?? 'Unavailable car')),
  ]);
  return [inventory,
    summarize(seller ? 'Buyer enquiries' : 'Enquiries', seller ? '/seller/leads' : '/buyer/enquiries', enquiries, activityTitle),
    summarize('Test drives', `/${role}/test-drives`, drives, activityTitle),
    summarize('Offers', `/${role}/offers`, offers, activityTitle)];
}

export function WorkspaceSummary({ role }: { role: Role }) {
  const { user } = useAuth();
  const { data, error, reload } = useListingQuery(role, readSummary);
  return <div className="listing-stack">
    <ListingHeading title="Overview" action={<button type="button" className="button button-secondary" onClick={reload}>Refresh activity</button>}>
      <p>Welcome, {user?.displayName ?? 'Autoguard X'}.</p>
    </ListingHeading>
    {!data ? <ListingLoadState error={error} retry={reload} loadingLabel="Loading workspace activity…" />
      : <div className="workspace-summary-grid">{data.map((section) => <section className="listing-panel listing-stack" key={section.path}>
        <h2><Link className="text-link" to={section.path}>{section.title}</Link></h2>
        <p className="workspace-summary-count">{section.items.length}{section.more && '+'}</p>
        {section.items.length > 0 ? <ul className="workspace-summary-items">{section.items.map((item) => <li key={item.id}>{item.title}</li>)}</ul>
          : <p className="listing-muted">No activity here yet.</p>}
      </section>)}</div>}
    {role === 'buyer' && <Link className="button button-secondary" to="/cars">Browse cars</Link>}
    {role === 'seller' && <Link className="button button-secondary" to="/seller/listings/new">Create a listing</Link>}
  </div>;
}
