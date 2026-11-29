import { useEffect, useState, useSyncExternalStore } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { MAX_COMPARE_ITEMS } from '../../../shared/contracts';
import type { MarketplaceVehicle } from '../../../shared/marketplace';
import { VehicleCard } from '../../components/VehicleCard';
import { buyerApi } from '../../lib/api';
import { authErrorMessage, useAuth } from '../auth/AuthContext';
import { ListingHeading, ListingLoadState, priceLabel, useListingQuery } from '../listings/ListingViews';

const compareEvent = 'autoguard-compare';
function subscribe(callback: () => void) {
  window.addEventListener(compareEvent, callback);
  return () => window.removeEventListener(compareEvent, callback);
}

export function useComparison() {
  const { user } = useAuth();
  const key = user?.roles.includes('buyer') ? `autoguard-compare:${user.id}` : '';
  const value = useSyncExternalStore(subscribe, () => key ? sessionStorage.getItem(key) ?? '' : '');
  const ids = [...new Set(value.split(',').filter((id) => /^[a-z0-9-]{1,100}$/.test(id)))].slice(0, MAX_COMPARE_ITEMS);
  function toggle(id: string) {
    if (!key || (!ids.includes(id) && ids.length >= MAX_COMPARE_ITEMS)) return;
    sessionStorage.setItem(key, (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]).join(','));
    window.dispatchEvent(new Event(compareEvent));
  }
  return { ids, toggle };
}

function useSaved(ids: string[]) {
  const { user } = useAuth();
  const buyer = user?.roles.includes('buyer') ? user.id : '';
  const query = ids.join(',');
  const [state, setState] = useState<{ key: string; items?: Record<string, string>; error?: string }>();
  const [attempt, retry] = useState(0);
  const key = `${buyer}:${query}`;
  useEffect(() => {
    if (!buyer || !query) return;
    const abort = new AbortController();
    buyerApi.savedStatus(query, abort.signal).then(({ items }) => {
      if (!abort.signal.aborted) setState({ key, items: Object.fromEntries(items.map((entry) => [entry.listingId, entry.id])) });
    }).catch((error) => { if (!abort.signal.aborted) setState({ key, error: authErrorMessage(error) }); });
    return () => abort.abort();
  }, [buyer, query, key, attempt]);
  const current = state?.key === key ? state : undefined;
  return {
    buyer, items: current?.items, error: current?.error,
    retry: () => retry((prev) => prev + 1),
    change: (id: string, savedId?: string) => setState((prior) => {
      if (!prior || prior.key !== key || !prior.items) return prior;
      const items = { ...prior.items };
      if (savedId) items[id] = savedId;
      else delete items[id];
      return { key, items };
    }),
  };
}

function CompareButton({ id }: { id: string }) {
  const { ids, toggle } = useComparison();
  const selected = ids.includes(id);
  const full = ids.length >= MAX_COMPARE_ITEMS;
  return <button className="button button-secondary" type="button" aria-pressed={selected} disabled={!selected && full} onClick={() => toggle(id)}>
    {selected ? 'Remove from compare' : full ? 'Compare limit reached' : 'Compare'}
  </button>;
}

function ListingButtons({ id, saved }: { id: string; saved: ReturnType<typeof useSaved> }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const record = saved.items?.[id];
  async function change() {
    setPending(true);
    setError('');
    try {
      if (record) { await buyerApi.remove(record); saved.change(id); }
      else saved.change(id, (await buyerApi.save(id)).id);
    } catch (failure) { setError(authErrorMessage(failure)); }
    finally { setPending(false); }
  }
  return <div className="buyer-listing-actions">
    {saved.error ? <button type="button" className="button button-secondary" onClick={saved.retry}>Retry saved status</button>
      : <button className="button button-secondary" type="button" disabled={!saved.items || pending}
        aria-pressed={Boolean(record)} onClick={() => void change()}>{record ? 'Unsave' : 'Save'}</button>}
    <CompareButton id={id} />
    {(error || saved.error) && <p className="auth-message" role="alert">{error || saved.error}</p>}
  </div>;
}

export function ListingShortlist({ id }: { id: string }) {
  const saved = useSaved([id]);
  const { pathname, search } = useLocation();
  const { user } = useAuth();
  if (saved.buyer) return <ListingButtons id={id} saved={saved} />;
  if (user) return null;
  return <Link className="button button-secondary" to={`/login?${new URLSearchParams({ returnTo: pathname + search })}`}>Sign in to save or compare</Link>;
}

export function MarketplaceCards({ items, linkState }: { items: MarketplaceVehicle[]; linkState: unknown }) {
  const saved = useSaved(items.map((item) => item.id));
  return <div className="vehicle-grid market-vehicle-grid">
    {items.map((vehicle) => <div className="buyer-vehicle-tile" key={vehicle.id}>
      <VehicleCard vehicle={vehicle} href={`/cars/${vehicle.slug}`} linkState={linkState} />
      {saved.buyer && <ListingButtons id={vehicle.id} saved={saved} />}
    </div>)}
  </div>;
}

export function CompareLink() {
  const { ids } = useComparison();
  return ids.length > 0 ? <Link className="button button-secondary" to="/compare">View comparison ({ids.length}/{MAX_COMPARE_ITEMS})</Link> : null;
}

export function SavedCars() {
  const [params, setParams] = useSearchParams();
  const { data, error, reload } = useListingQuery(params.toString(), buyerApi.saved);
  const [failure, setFailure] = useState('');
  const [removing, setRemoving] = useState<string>();
  async function remove(id: string) {
    setFailure(''); setRemoving(id);
    try { await buyerApi.remove(id); reload(); }
    catch (error) { setFailure(authErrorMessage(error)); }
    finally { setRemoving(undefined); }
  }
  return <div className="listing-stack">
    <ListingHeading title="Saved cars" action={<CompareLink />} />
    {failure && <p className="auth-message" role="alert">{failure}</p>}
    {!data ? <ListingLoadState error={error} retry={reload} loadingLabel="Loading saved cars…" /> : <>
      {!data.items.length && <p>No saved listings on this page. <Link className="text-link" to="/cars">Browse cars</Link></p>}
      <ul className="listing-index">{data.items.map(({ id, listing }) => <li key={id} className="listing-panel listing-stack">
        {listing ? <><h2><Link className="text-link" to={`/cars/${listing.slug}`}>{listing.title}</Link></h2>
          <p>{priceLabel(listing.pricePaise)} · {listing.city}</p></> : <h2>Listing unavailable</h2>}
        <div className="listing-actions">
          {listing && <CompareButton id={listing.id} />}
          <button className="button button-secondary" type="button" disabled={Boolean(removing)} onClick={() => void remove(id)}>
            {removing === id ? 'Removing…' : 'Remove saved listing'}
          </button>
        </div>
      </li>)}</ul>
      <nav className="listing-actions" aria-label="Saved listing pages">
        {params.has('cursor') && <button className="button button-secondary" onClick={() => setParams({})}>First page</button>}
        {data.nextCursor && <button className="button button-primary" onClick={() => setParams({ cursor: data.nextCursor! })}>Next page</button>}
      </nav>
    </>}
  </div>;
}

function CompareTable({ ids, remove }: { ids: string[]; remove: (id: string) => void }) {
  const { data, error, reload } = useListingQuery(ids.join(','), buyerApi.compare);
  if (!data) return <ListingLoadState error={error} retry={reload} loadingLabel="Loading comparison…" />;
  const fields = [
    ['Asking price', (v: NonNullable<typeof data.items[number]['listing']>) => priceLabel(v.askingPricePaise)],
    ['Manufacture year', (v: NonNullable<typeof data.items[number]['listing']>) => v.manufactureYear],
    ['Odometer', (v: NonNullable<typeof data.items[number]['listing']>) => `${v.odometerKm.toLocaleString('en-IN')} km`],
    ['Fuel', (v: NonNullable<typeof data.items[number]['listing']>) => v.fuelType],
    ['Transmission', (v: NonNullable<typeof data.items[number]['listing']>) => v.transmission],
    ['Location', (v: NonNullable<typeof data.items[number]['listing']>) => `${v.city}, ${v.stateCode}`],
    ['Owners', (v: NonNullable<typeof data.items[number]['listing']>) => v.ownerCount],
  ] as const;
  return <div className="listing-panel compare-scroll" tabIndex={0} role="region" aria-label="Vehicle comparison">
    <table className="compare-table">
      <thead><tr><th scope="col">Specification</th>{data.items.map(({ id, listing }) => <th scope="col" key={id}>
        {listing ? <Link className="text-link" to={`/cars/${listing.slug}`}>{listing.title}</Link> : 'Listing unavailable'}
        <button className="button button-secondary" onClick={() => remove(id)} aria-label={`Remove ${listing?.title ?? 'unavailable car'}`}>Remove</button>
      </th>)}</tr></thead>
      <tbody>{fields.map(([label, get]) => <tr key={label}><th scope="row">{label}</th>
        {data.items.map(({ id, listing }) => <td key={id}>{listing ? get(listing) ?? 'Not provided' : 'Unavailable'}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

export function CompareCars() {
  const { ids, toggle } = useComparison();
  return <section className="container content-section listing-stack">
    <ListingHeading title="Compare cars" action={<Link className="button button-secondary" to="/cars">Browse cars</Link>}>
      <p>Compare up to {MAX_COMPARE_ITEMS} published cars. Vehicle specifications are seller-provided.</p>
    </ListingHeading>
    {ids.length > 0 ? <CompareTable ids={ids} remove={toggle} /> : <p>Choose Compare on a listing to add it here.</p>}
  </section>;
}
