import { Search, SlidersHorizontal, X } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { FUEL_TYPES, TRANSMISSIONS } from '../../../shared/listings';
import { MARKETPLACE_FILTERS } from '../../../shared/marketplace';
import { CompareLink, MarketplaceCards } from '../buyer/Shortlist';
import { ApiError, marketplaceApi } from '../../lib/api';
import { ListingLoadState, priceLabel, useListingQuery } from '../listings/ListingViews';

const filterLabels = {
  q: 'Search', make: 'Make', model: 'Model', city: 'City', year: 'Manufacture year',
  fuel: 'Fuel', transmission: 'Transmission', minPricePaise: 'Min price', maxPricePaise: 'Max price',
} as const;
const formatChoice = (value: string) => value === 'cng' ? 'CNG' : value.charAt(0).toUpperCase() + value.slice(1);

function priceInput(value: string) {
  if (!value) return '';
  return /^\d{1,12}$/.test(value) ? String(Number(value) / 100) : value;
}

function asPaise(input: string) {
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(input)) return null;
  const [whole, decimal = ''] = input.split('.');
  return Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
}

function FilterFields({ applied, onApply }: { applied: URLSearchParams; onApply: (filters: URLSearchParams) => void }) {
  const [error, setError] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = new URLSearchParams();
    for (const key of MARKETPLACE_FILTERS) {
      const value = String(form.get(key) ?? '').trim();
      if (!value) continue;
      if (key === 'minPricePaise' || key === 'maxPricePaise') {
        const paise = asPaise(value);
        if (paise === null || paise > 999_999_999_999) {
          setError('Enter prices in rupees with up to two decimal places.');
          return;
        }
        next.set(key, String(paise));
      } else {
        next.set(key, value);
      }
    }
    if (next.has('minPricePaise') && next.has('maxPricePaise')
      && Number(next.get('minPricePaise')) > Number(next.get('maxPricePaise'))) {
      setError('The minimum price must be at or below the maximum.');
      return;
    }
    setError('');
    onApply(next);
  }
  return <form className="market-filters" onSubmit={submit}>
    <label>Search cars
      <span className="market-search-field">
        <Search size={17} aria-hidden="true" />
        <input name="q" placeholder="Make, model or city" maxLength={120} defaultValue={applied.get('q') ?? ''} />
      </span>
    </label>
    <div className="market-filter-pair">
      <label>Make<input name="make" maxLength={80} defaultValue={applied.get('make') ?? ''} /></label>
      <label>Model<input name="model" maxLength={80} defaultValue={applied.get('model') ?? ''} /></label>
    </div>
    <label>City<input name="city" maxLength={100} defaultValue={applied.get('city') ?? ''} /></label>
    <label>Manufacture year<input name="year" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} defaultValue={applied.get('year') ?? ''} /></label>
    <div className="market-filter-pair">
      <label>Fuel<select name="fuel" defaultValue={applied.get('fuel') ?? ''}>
        <option value="">Any</option>{FUEL_TYPES.map((fuel) => <option key={fuel} value={fuel}>{formatChoice(fuel)}</option>)}
      </select></label>
      <label>Transmission<select name="transmission" defaultValue={applied.get('transmission') ?? ''}>
        <option value="">Any</option>{TRANSMISSIONS.map((value) => <option key={value} value={value}>{formatChoice(value)}</option>)}
      </select></label>
    </div>
    <div className="market-filter-pair">
      <label>Min price (₹)<input name="minPricePaise" inputMode="decimal" maxLength={14} defaultValue={priceInput(applied.get('minPricePaise') ?? '')} /></label>
      <label>Max price (₹)<input name="maxPricePaise" inputMode="decimal" maxLength={14} defaultValue={priceInput(applied.get('maxPricePaise') ?? '')} /></label>
    </div>
    {error && <p className="auth-message" role="alert">{error}</p>}
    <button className="button button-primary">Apply filters</button>
  </form>;
}

function queryLink(query: URLSearchParams, cursor: string | null) {
  const next = new URLSearchParams(query);
  if (cursor) next.set('cursor', cursor);
  else next.delete('cursor');
  return { pathname: '/cars', search: next.toString() };
}

export function Marketplace() {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const dialog = useRef<HTMLDialogElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const { data, error, reload } = useListingQuery(params.toString(), marketplaceApi.browse);
  const active = MARKETPLACE_FILTERS.flatMap((key) => {
    const value = params.get(key);
    return value ? [{ key, value }] : [];
  });
  const activeKey = JSON.stringify(active);
  const cursor = params.get('cursor');
  const trail: (string | null)[] = Array.isArray(state?.marketplaceTrail) ? state.marketplaceTrail : [];

  function apply(next: URLSearchParams) {
    for (const option of ['sort', 'limit']) {
      const value = params.get(option);
      if (value !== null) next.set(option, value);
    }
    setParams(next);
    dialog.current?.close();
  }

  function clear() {
    setParams(new URLSearchParams());
    dialog.current?.close();
  }

  function moveToResults() {
    results.current?.focus({ preventScroll: true });
    results.current?.scrollIntoView({ block: 'start' });
  }

  return <section className="container content-section marketplace" aria-labelledby="browse-heading">
    <header className="section-heading">
      <div><h1 id="browse-heading">Browse cars</h1><p>Explore published listings in this capstone demo.</p></div>
    </header>
    <div className="marketplace-layout">
      <aside className="listing-panel market-filter-sidebar" aria-label="Listing filters">
        <div className="market-filter-heading"><h2>Filters</h2>{active.length > 0 && <button type="button" className="text-link" onClick={clear}>Clear all</button>}</div>
        <FilterFields key={activeKey} applied={params} onApply={apply} />
      </aside>
      <dialog ref={dialog} className="market-filter-dialog" aria-labelledby="mobile-filters-title">
        <div className="market-filter-heading">
          <h2 id="mobile-filters-title">Filters</h2>
          <button type="button" className="button button-secondary" aria-label="Close filters" onClick={() => dialog.current?.close()}><X size={18} aria-hidden="true" /></button>
        </div>
        <FilterFields key={activeKey} applied={params} onApply={apply} />
      </dialog>
      <div className="market-results" ref={results} tabIndex={-1}>
        <div className="market-toolbar">
          <CompareLink />
          <button className="button button-secondary market-filter-trigger" type="button" onClick={() => dialog.current?.showModal()}>
            <SlidersHorizontal size={17} aria-hidden="true" /> Filters{active.length ? ` (${active.length})` : ''}
          </button>
          <label>Sort by
            <select value={params.get('sort') ?? 'latest'} onChange={(event) => {
              const next = new URLSearchParams(params);
              next.delete('cursor');
              if (event.target.value === 'latest') next.delete('sort');
              else next.set('sort', event.target.value);
              setParams(next);
            }}>
              <option value="latest">Newest listings</option>
              <option value="price-asc">Price: low to high</option>
              <option value="price-desc">Price: high to low</option>
            </select>
          </label>
        </div>
        {active.length > 0 && <ul className="market-filter-chips" aria-label="Applied filters">
          {active.map(({ key, value }) => {
            const summary = key === 'minPricePaise' || key === 'maxPricePaise'
              ? (/^\d{1,12}$/.test(value) ? priceLabel(Number(value)) : value)
              : key === 'fuel' || key === 'transmission' ? formatChoice(value) : value;
            return <li key={key}><button type="button" onClick={() => {
              const next = new URLSearchParams(params);
              next.delete(key);
              next.delete('cursor');
              setParams(next);
            }} aria-label={`Remove ${filterLabels[key]} filter`}>
              {filterLabels[key]} · {summary} <X size={15} aria-hidden="true" />
            </button></li>;
          })}
        </ul>}
        {!data ? <>
          <ListingLoadState error={error} retry={reload} />
          {error instanceof ApiError && error.status === 400 &&
            <button type="button" className="button button-secondary" onClick={clear}>Reset search</button>}
        </> : <>
          {data.items.length === 0 ? <div className="listing-panel listing-stack">
            <h2>No cars found</h2>
            <p>{active.length ? 'Try a different search or remove a filter.' : 'There are no published listings on this page.'}</p>
            {params.size > 0 && <button className="button button-secondary" onClick={clear}>Clear filters and start over</button>}
          </div> : <MarketplaceCards items={data.items} linkState={{ browseSearch: params.toString(), marketplaceTrail: trail }} />}
          {(cursor || data.nextCursor) && <nav className="listing-actions market-pagination" aria-label="Marketplace pages">
            {cursor && <Link className="button button-secondary" onClick={moveToResults} to={queryLink(params, trail.at(-1) ?? null)}
              state={{ marketplaceTrail: trail.slice(0, -1) }}>{trail.length ? 'Previous page' : 'First page'}</Link>}
            {data.nextCursor && <Link className="button button-primary" onClick={moveToResults}
              to={queryLink(params, data.nextCursor)} state={{ marketplaceTrail: [...trail, cursor] }}>Next page</Link>}
          </nav>}
        </>}
      </div>
    </div>
  </section>;
}
