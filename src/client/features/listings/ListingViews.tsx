import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { LISTING_STATUSES, type ListingStatus } from '../../../shared/contracts';
import type { ListingDetail, ListingFields, ListingPage } from '../../../shared/listings';
import { ApiError, listingsApi } from '../../lib/api';
import { authErrorMessage, useAuth } from '../auth/AuthContext';

const labels: Record<ListingStatus, string> = {
  draft: 'Draft', pending_review: 'Pending review', changes_requested: 'Changes requested',
  published: 'Published', rejected: 'Rejected', paused: 'Paused', sold: 'Sold', archived: 'Archived',
};
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const dateTime = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const integer = new Intl.NumberFormat('en-IN');
export const priceLabel = (paise: number | null) => paise === null ? 'Price not set' : inr.format(paise / 100);
const dateLabel = (date: string) => dateTime.format(new Date(date));
export const statusLabel = (status: ListingStatus) => labels[status];

export function StatusBadge({ status }: { status: ListingStatus }) {
  return <span className={`listing-status status-${status}`}>{labels[status]}</span>;
}

export function ListingHeading({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <header className="listing-heading">
    <div><h1>{title}</h1>{children}</div>
    {action}
  </header>;
}

export function useListingQuery<T>(key: string, read: (key: string, signal: AbortSignal) => Promise<T>) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; attempt: number; data?: T; error?: unknown }>();
  const { load } = useAuth();
  useEffect(() => {
    const abort = new AbortController();
    read(key, abort.signal).then((data) => {
      if (!abort.signal.aborted) setResult({ key, attempt, data });
    }).catch((error) => {
      if (abort.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) void load();
      setResult({ key, attempt, error });
    });
    return () => abort.abort();
  }, [attempt, key, load, read]);
  const current = result?.key === key && result.attempt === attempt ? result : undefined;
  return { data: current?.data, error: current?.error, reload: () => setAttempt((value) => value + 1) };
}

export function ListingLoadState({ error, retry, loadingLabel = 'Loading listings…' }: { error?: unknown; retry: () => void; loadingLabel?: string }) {
  if (!error) return <p className="listing-panel" role="status">{loadingLabel}</p>;
  return <div className="listing-panel">
    <p className="auth-message" role="alert">{authErrorMessage(error)}</p>
    {!(error instanceof ApiError && error.status === 404) && <button className="button button-secondary" onClick={retry}>Try again</button>}
  </div>;
}

const readInventory = (key: string, signal: AbortSignal) => listingsApi.inventory(new URLSearchParams(key), signal);
const readQueue = (key: string, signal: AbortSignal) => listingsApi.queue(new URLSearchParams(key), signal);

export function ListingIndex({ admin = false }: { admin?: boolean }) {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const { data, error, reload } = useListingQuery<ListingPage>(params.toString(), admin ? readQueue : readInventory);
  const base = admin ? '/admin/reviews' : '/seller/listings';
  return <div className="listing-stack">
    <ListingHeading title={admin ? 'Review queue' : 'My listings'} action={!admin && (
      <Link className="button button-primary" to="/seller/listings/new">Create listing</Link>
    )}>
      <p>{admin ? 'Review vehicle facts and seller claims before publishing.' : 'Manage drafts, submissions and listing status.'}</p>
    </ListingHeading>
    {typeof state?.notice === 'string' && <p className="listing-notice" role="status">{state.notice}</p>}
    {!admin && <label className="listing-filter">Status
      <select value={params.get('status') ?? ''} onChange={(event) => setParams(event.target.value ? { status: event.target.value } : {})}>
        <option value="">All statuses</option>
        {LISTING_STATUSES.map((status) => <option key={status} value={status}>{statusLabel(status)}</option>)}
      </select>
    </label>}
    {!data ? <ListingLoadState error={error} retry={reload} /> : <>
      {data.items.length === 0 && <p className="listing-panel">{admin ? 'No listings are waiting for review.' : 'No listings match this selection.'}</p>}
      {data.items.length > 0 && <ul className="listing-index">
        {data.items.map((item) => (
          <li key={item.id} className="listing-panel listing-row">
            {item.imagePath ? <img src={item.imagePath} width="112" height="72" alt="" loading="lazy" />
              : <span className="listing-photo-empty">No photo</span>}
            <div>
              <h2>{item.title || 'Untitled draft'}</h2>
              <p>{[item.city, admin ? item.sellerName : null, priceLabel(item.askingPricePaise)].filter(Boolean).join(' · ')}</p>
              <p>{admin ? 'Submitted' : 'Updated'} {dateLabel(item.updatedAt)}</p>
            </div>
            <StatusBadge status={item.status} />
            <Link className="button button-secondary" to={`${base}/${item.id}${admin ? '' : '/edit'}`}
              aria-label={`${admin ? 'Review' : 'Manage'} ${item.title || 'untitled draft'}`}>{admin ? 'Review' : 'Manage'}</Link>
          </li>
        ))}
      </ul>}
      {(params.has('cursor') || data.nextCursor) && <nav className="listing-actions" aria-label="Listings pages">
        {params.has('cursor') && <button className="button button-secondary" onClick={() => setParams((current) => {
          const next = new URLSearchParams(current); next.delete('cursor'); return next;
        })}>First page</button>}
        {data.nextCursor && <button className="button button-secondary" onClick={() => setParams((current) => {
          const next = new URLSearchParams(current); next.set('cursor', data.nextCursor!); return next;
        })}>Next page</button>}
      </nav>}
    </>}
  </div>;
}

const answer = (value: boolean | null) => value === null ? 'Not answered' : value ? 'Yes' : 'No';
export const CHECKLIST_LABELS = {
  rcAvailable: 'Registration certificate (RC)',
  insuranceAvailable: 'Insurance',
  serviceRecordAvailable: 'Service record',
} as const;

export function VehicleSpecs({ fields }: { fields: ListingFields }) {
  const specs = [
    ['Make', fields.make], ['Model', fields.model], ['Variant', fields.variant],
    ['Manufacture year', fields.manufactureYear], ['Registration year', fields.registrationYear],
    ['Fuel', fields.fuelType], ['Transmission', fields.transmission],
    ['Odometer', fields.odometerKm === null ? null : `${integer.format(fields.odometerKm)} km`],
    ['Owners', fields.ownerCount], ['Location', [fields.city, fields.stateCode].filter(Boolean).join(', ')],
  ];
  return <dl className="listing-spec-grid">
      {specs.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value || 'Not provided'}</dd></div>)}
  </dl>;
}

export function SellerClaims({ fields }: { fields: ListingFields }) {
  return <>
    {(fields.conditionClaim || fields.description) && <div className="listing-description">
      {fields.conditionClaim && <><h3>Seller’s condition claim</h3><p>{fields.conditionClaim}</p></>}
      {fields.description && <><h3>Seller description</h3><p>{fields.description}</p></>}
    </div>}
    <div className="listing-check-results">
      <h3>Document availability</h3>
      <p>Seller claim / Not verified</p>
      <dl>{(Object.entries(CHECKLIST_LABELS) as [keyof typeof CHECKLIST_LABELS, string][]).map(([key, value]) =>
        <div key={key}><dt>{value}</dt><dd>{answer(fields[key])}</dd></div>,
      )}</dl>
      <p>Official vehicle records: Not available / Not verified.</p>
    </div>
  </>;
}

export function ListingFacts({ fields }: { fields: ListingFields }) {
  return <>
    {fields.imagePaths.length > 0 && <div className="listing-photo-grid">
      {fields.imagePaths.map((image, index) => <img src={image} key={image} width="508" height="318" alt={`Illustrative vehicle photo ${index + 1}`} />)}
    </div>}
    <p className="listing-preview-title">{fields.title || 'Untitled draft'} <strong>{priceLabel(fields.askingPricePaise)}</strong></p>
    <VehicleSpecs fields={fields} />
    <SellerClaims fields={fields} />
  </>;
}

export function ListingHistory({ listing, admin = false }: { listing: ListingDetail; admin?: boolean }) {
  return <section className="listing-panel listing-stack">
    <h2>Listing history</h2>
    {listing.history.length === 0 ? <p>No status changes recorded.</p> : <ol className="listing-timeline">
      {listing.history.map((event) => <li key={event.id}>
        <div><StatusBadge status={event.status} /><time dateTime={event.createdAt}>{dateLabel(event.createdAt)}</time></div>
        {admin && event.actorName && <p>By {event.actorName}</p>}
        {event.reason && <p className="listing-reason">{event.reason}</p>}
        {admin && event.privateNote && <p className="listing-private"><strong>Private admin note</strong><br />{event.privateNote}</p>}
      </li>)}
    </ol>}
  </section>;
}
