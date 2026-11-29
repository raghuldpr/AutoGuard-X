import { useState, type FormEvent } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router';
import type { OwnershipEstimate, PriceEstimate, ReportSummaryLabel } from '../../../shared/buyerTools';
import { VehicleHistoryChecks } from '../../components/VehicleHistoryChecks';
import { buyerApi } from '../../lib/api';
import { authErrorMessage, useAuth } from '../auth/AuthContext';
import { ListingHeading, ListingLoadState, priceLabel, useListingQuery } from '../listings/ListingViews';

const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
const labels: Record<ReportSummaryLabel, string> = {
  insufficient_evidence: 'Insufficient comparable data',
  needs_attention: 'Review the findings',
  no_rule_flags: 'No rule-based flags. Not a condition assessment.',
};

function PriceRange({ estimate }: { estimate: PriceEstimate }) {
  return <div className="listing-stack price-estimate">
    <strong>{estimate.status === 'estimated' ? `${priceLabel(estimate.lowPaise)} – ${priceLabel(estimate.highPaise)}` : 'Insufficient data for a price range'}</strong>
    <p>{estimate.count} comparable {estimate.count === 1 ? 'listing' : 'listings'} · Minimum {estimate.basis.minCount}</p>
    <p className="listing-muted">Same make and model, within {estimate.basis.yearWindow} model years, using up to {estimate.basis.sampleLimit} published demo asking prices. The range is the lowest and highest asking price in the sample. It does not account for condition or final sale prices.</p>
  </div>;
}

export function EvidencePanel({ id, owner = false }: { id: string; owner?: boolean }) {
  const { data, error, reload } = useListingQuery(id, buyerApi.reportSummary);
  const [generating, setGenerating] = useState(false);
  const [failure, setFailure] = useState('');
  async function generate() {
    setGenerating(true); setFailure('');
    try { await buyerApi.generate(id); reload(); }
    catch (error) { setFailure(authErrorMessage(error)); }
    finally { setGenerating(false); }
  }
  return <section className="listing-panel listing-stack">
    <h2>Evidence report and price estimate</h2>
    {!data ? <ListingLoadState error={error} retry={reload} loadingLabel="Loading evidence…" />
      : data.state === 'available' ? <>
        <p>{labels[data.report.summaryLabel]}</p>
        <PriceRange estimate={data.report.estimate} />
        <p className="listing-muted">Snapshot from {date.format(new Date(data.report.generatedAt))} · Rules {data.report.rulesVersion}</p>
        <Link className="button button-secondary" to={`/reports/${data.report.id}`}>View evidence report</Link>
      </> : <p>{data.state === 'stale' ? 'The listing has changed. Its earlier report is stale.' : 'An evidence report is unavailable for this listing.'}</p>}
    {owner && data?.state !== 'available' && <button type="button" className="button button-secondary" disabled={generating} onClick={() => void generate()}>
      {generating ? 'Generating…' : 'Generate evidence report'}
    </button>}
    {failure && <p className="auth-message" role="alert">{failure}</p>}
  </section>;
}

export function BuyerEvidence({ id, energy }: { id: string; energy: string }) {
  const { user } = useAuth();
  const location = useLocation();
  if (user?.roles.includes('buyer') || user?.roles.includes('admin')) return <>
    <EvidencePanel id={id} />
    {user.roles.includes('buyer') && <Link className="button button-secondary"
      to={`/buyer/ownership-cost${energy === 'electric' ? '?energy=electric' : ''}`}>Estimate ownership costs</Link>}
  </>;
  if (user) return null;
  return <Link className="button button-secondary" to={`/login?${new URLSearchParams({ returnTo: location.pathname })}`}>Sign in to view evidence and estimates</Link>;
}

export function EvidenceReportPage() {
  const { reportId = '' } = useParams();
  const { data, error, reload } = useListingQuery(reportId, buyerApi.report);
  return <section className="container content-section listing-stack">
    {data ? <>
      {data.listingSlug && <Link className="text-link" to={`/cars/${data.listingSlug}`}>Back to vehicle</Link>}
      <ListingHeading title="Evidence report"><p>{data.title} · {date.format(new Date(data.generatedAt))} · Listing version {data.listingVersion} · Rules {data.rulesVersion}</p></ListingHeading>
      <p className="listing-notice">{labels[data.summaryLabel]}</p>
      <section className="listing-panel listing-stack"><h2>Price estimate</h2>
        <p>Seller asking price: {priceLabel(data.askingPricePaise)}</p><PriceRange estimate={data.estimate} />
      </section>
      <section className="listing-panel listing-stack">
        <h2>Findings and source labels</h2>
        <ul className="evidence-findings">{data.findings.map((item, index) => <li key={index}>
          <span className="listing-status">{item.source === 'seller_input' ? 'Seller claim / Not verified'
            : item.verification === 'not_available' ? 'Not available / Not verified'
              : item.category === 'price_signal' ? 'Rule-based estimate' : 'Rule engine'}</span>
          <p>{item.statement}</p>
        </li>)}</ul>
      </section>
      <VehicleHistoryChecks />
    </> : <><ListingHeading title="Evidence report" />
      <ListingLoadState error={error} retry={reload} loadingLabel="Loading evidence…" />
      <Link className="text-link" to="/cars">Browse cars</Link></>}
  </section>;
}

export function OwnershipCosts() {
  const [params] = useSearchParams();
  const [energy, setEnergy] = useState<'fuel' | 'electric'>(params.get('energy') === 'electric' ? 'electric' : 'fuel');
  const [estimate, setEstimate] = useState<OwnershipEstimate>();
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);
  async function calculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const inputs = new FormData(event.currentTarget);
    const number = (key: string) => Number(inputs.get(key));
    const paise = (key: string) => Math.round(number(key) * 100);
    setFailure(''); setPending(true); setEstimate(undefined);
    try {
      setEstimate(await buyerApi.ownership({
        energy, distanceKm: number('distance'), efficiency: number('efficiency'), energyPricePaise: paise('energyPrice'),
        insurancePaise: paise('insurance'), maintenancePaise: paise('maintenance'), otherPaise: paise('other'),
      }));
    } catch (error) { setFailure(authErrorMessage(error)); }
    finally { setPending(false); }
  }
  return <div className="listing-stack">
    <ListingHeading title="Ownership costs"><p>Estimate typical running costs from your own assumptions.</p></ListingHeading>
    <form className="listing-panel listing-form listing-stack" onSubmit={calculate} onChange={() => setEstimate(undefined)}>
      <fieldset className="listing-field-grid" disabled={pending}>
        <label>Energy<select value={energy} onChange={(event) => setEnergy(event.target.value === 'electric' ? 'electric' : 'fuel')}>
          <option value="fuel">Fuel</option><option value="electric">Electricity</option>
        </select></label>
        <label>Annual distance (km)<input name="distance" type="number" min="0" max="200000" required placeholder="12000" /></label>
        <label>Efficiency ({energy === 'electric' ? 'km/kWh' : 'km/L'})<input name="efficiency" type="number" step="any" min="0.1" max="200" required /></label>
        <label>{energy === 'electric' ? 'Electricity (₹/kWh)' : 'Fuel (₹/L)'}<input name="energyPrice" type="number" min="0" max="1000" step="0.01" required /></label>
        <label>Annual insurance (₹)<input name="insurance" type="number" min="0" max="1000000" step="0.01" defaultValue="0" required /></label>
        <label>Annual maintenance (₹)<input name="maintenance" type="number" min="0" max="1000000" step="0.01" defaultValue="0" required /></label>
        <label>Other annual costs (₹)<input name="other" type="number" min="0" max="1000000" step="0.01" defaultValue="0" required /></label>
      </fieldset>
      <p className="listing-muted">Energy cost = annual distance ÷ efficiency × unit price. Annual total adds insurance, maintenance, and other costs. Monthly estimate = annual total ÷ 12.</p>
      <p className="listing-muted">Purchase price, financing and depreciation are outside this running-cost calculation.</p>
      <button className="button button-primary" type="submit" disabled={pending}>{pending ? 'Calculating…' : 'Calculate estimate'}</button>
      {failure && <p className="auth-message" role="alert">{failure}</p>}
    </form>
    {estimate && <section className="listing-panel listing-stack" aria-live="polite">
      <h2>{priceLabel(estimate.annualPaise)} per year · {priceLabel(estimate.monthlyPaise)} per month</h2>
      <p className="listing-muted">Calculated <time dateTime={estimate.calculatedAt}>{date.format(new Date(estimate.calculatedAt))}</time> · Rules {estimate.rulesVersion}</p>
      <dl className="listing-spec-grid">
        <div><dt>{estimate.energy === 'electric' ? 'Electricity' : 'Fuel'}</dt><dd>{priceLabel(estimate.energyCostPaise)}</dd></div>
        <div><dt>Insurance</dt><dd>{priceLabel(estimate.insurancePaise)}</dd></div>
        <div><dt>Maintenance</dt><dd>{priceLabel(estimate.maintenancePaise)}</dd></div>
        <div><dt>Other</dt><dd>{priceLabel(estimate.otherPaise)}</dd></div>
      </dl>
    </section>}
  </div>;
}
