import { useId } from 'react';
import { ArrowUpRight } from 'lucide-react';

const checks = [
  { name: 'Registration (RC)', detail: 'Compare the registration details with the seller’s documents.' },
  { name: 'Pending challans', detail: 'Ask the seller to clarify any outstanding traffic fines.' },
  { name: 'Insurance', detail: 'Review the insurance status shown by the official lookup.' },
  { name: 'Pollution certificate (PUC)', detail: 'Check the certificate status shown by the official lookup.' },
];

const officialServices = [
  { label: 'Open VAHAN registration lookup', url: 'https://vahan.parivahan.gov.in/nrservices/faces/user/citizen/citizenlogin.xhtml' },
  { label: 'Check eChallan status', url: 'https://echallan.parivahan.gov.in/index/accused-challan' },
  { label: 'Check insurance and PUC', url: 'https://analytics.parivahan.gov.in/analytics/vehiclestatusreport' },
];

export function VehicleHistoryChecks() {
  const heading = useId();
  return <section className="listing-panel listing-stack" aria-labelledby={heading}>
    <h2 id={heading}>Vehicle history checks</h2>
    <p>Not verified in Autoguard X. Ask the seller for the registration number and enter it on the official site.</p>
    <dl className="listing-spec-grid history-checks-grid">
      {checks.map(({ name, detail }) => <div key={name}>
        <dt>{name}</dt>
        <dd>{detail}</dd>
      </div>)}
    </dl>
    <div className="listing-actions">
      {officialServices.map(({ label, url }) => <a key={url} className="button button-secondary" href={url}
        target="_blank" rel="noopener noreferrer">
        {label} <ArrowUpRight size={16} aria-hidden="true" />
        <span className="sr-only"> (opens in a new tab)</span>
      </a>)}
    </div>
    <details className="history-examples">
      <summary>Fictional challan examples</summary>
      <p className="listing-muted">These examples are separate from the vehicle on this page.</p>
      <ul>
        <li><strong>Pending challan found.</strong> Ask the seller about the fine and recheck the official status.</li>
        <li><strong>No pending challans shown.</strong> Record when you checked and recheck before buying.</li>
      </ul>
    </details>
  </section>;
}
