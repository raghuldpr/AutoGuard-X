import { useState, type FormEvent } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router';
import type { Complaint, ComplaintStatus, Offer, TestDrive, TransactionPage, TransactionRole } from '../../../shared/transactions';
import { ActionDialog } from '../../components/ActionDialog';
import { transactionApi } from '../../lib/api';
import { authErrorMessage } from '../auth/AuthContext';
import { ListingHeading, ListingLoadState, priceLabel, useListingQuery } from '../listings/ListingViews';
import { label, readSlot, SlotFields, useRetryKey } from './ListingActions';

const time = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const timestamp = (value: string) => time.format(new Date(value));

function PageButtons({ cursor, next, go }: { cursor: string | null; next: string | null; go: (cursor?: string) => void }) {
  return <div className="listing-actions">
    {cursor && <button type="button" className="button button-secondary" onClick={() => go()}>First page</button>}
    {next && <button type="button" className="button button-secondary" onClick={() => go(next)}>Next page</button>}
  </div>;
}

type Kind = 'offers' | 'test-drive-requests';
type Action = { action: string; title: string };
const approve = { action: 'accept', title: 'Accept offer' };
const reject = { action: 'reject', title: 'Reject offer' };
const withdraw = { action: 'withdraw', title: 'Withdraw offer' };
const acceptSlot = { action: 'accept', title: 'Confirm slot' };
const decline = { action: 'decline', title: 'Decline' };
const cancel = { action: 'cancel', title: 'Cancel test drive' };

function Controls({ item, kind, reload }: { item: TestDrive | Offer; kind: Kind; reload: () => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [propose, setPropose] = useState(false);
  const seller = item.role === 'seller';
  let actions: Action[] = [];
  let canPropose = false;
  if ('amountPaise' in item && item.status === 'pending') {
    actions = seller ? [...(item.listingSlug ? [approve] : []), reject] : [withdraw];
  } else if ('requestedStart' in item) {
    const future = Date.parse(item.proposedStart ?? item.requestedStart) > Date.now();
    if (item.status === 'requested') {
      actions = seller ? [...(item.listingSlug ? [acceptSlot] : []), decline] : [cancel];
      canPropose = seller && !!item.listingSlug;
    } else if (item.status === 'reschedule_proposed') {
      actions = seller ? [decline] : [...(item.listingSlug ? [acceptSlot] : []), decline, cancel];
      canPropose = seller && !!item.listingSlug;
    } else if (item.status === 'accepted') {
      if (future) actions = [cancel];
      else if (seller && Date.parse(item.proposedEnd ?? item.requestedEnd) <= Date.now()) actions = [{ action: 'complete', title: 'Mark completed' }];
    }
  }
  async function update(action: string, window?: { start: string; end: string }) {
    setPending(true); setError('');
    try { await transactionApi.action(kind, item.id, { action, revision: item.revision, ...window }); reload(); }
    catch (error) { setError(authErrorMessage(error)); }
    finally { setPending(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try { void update('propose', readSlot(new FormData(event.currentTarget))); }
    catch { setError('Enter a valid start and end time.'); }
  }
  return <>
    {(actions.length > 0 || canPropose) && <div className="listing-actions">
      {actions.map(({ action, title }) => <button type="button" key={action} className="button button-secondary" disabled={pending}
        onClick={() => void update(action)}>{title}</button>)}
      {canPropose && <button type="button" className="button button-primary" disabled={pending} onClick={() => setPropose(!propose)}>
        {propose ? 'Hide proposal form' : 'Propose another time'}
      </button>}
    </div>}
    {propose && <form className="listing-form listing-stack" onSubmit={submit}>
      <fieldset className="listing-stage" disabled={pending}><SlotFields /></fieldset>
      <button className="button button-primary" disabled={pending}>Send proposed time</button>
    </form>}
    {error && <p className="auth-message" role="alert">{error}</p>}
  </>;
}

function ActivityCard({ item, kind, reload }: { item: TestDrive | Offer; kind: Kind; reload: () => void }) {
  const note = 'amountPaise' in item ? item.message : item.buyerNote;
  return <li className="listing-panel listing-stack">
    <div className="listing-heading"><h2>{item.listingSlug
      ? <Link className="text-link" to={`/cars/${item.listingSlug}`}>{item.listingTitle}</Link>
      : item.listingTitle}</h2><span className="listing-status">{label(item.status)}</span></div>
    {'amountPaise' in item ? <>
      <p>{priceLabel(item.amountPaise)} · Non-binding offer</p>
      {item.status === 'pending' && <p className="listing-muted">Expires {timestamp(item.expiresAt)} IST</p>}
      {item.role === 'buyer' && item.status === 'accepted' &&
        <Link className="button button-primary" to={`/buyer/offers/${item.id}/pay`}>{item.paymentStatus === 'succeeded' ? 'View demo payment' : 'Simulate payment'}</Link>}
    </> : <>
      <p>Requested: {timestamp(item.requestedStart)} to {timestamp(item.requestedEnd)} IST</p>
      {item.proposedStart && item.proposedEnd && <p>{item.status === 'accepted' ? 'Confirmed' : 'Proposed'}: {timestamp(item.proposedStart)} to {timestamp(item.proposedEnd)} IST</p>}
    </>}
    {note && <div className="listing-stack">
      <strong>Buyer note</strong><p className="listing-reason">{note}</p>
    </div>}
    <Controls key={item.revision} item={item} kind={kind} reload={reload} />
  </li>;
}

async function readOffers(query: string, signal: AbortSignal) { return transactionApi.offers(query, signal); }
async function readDrives(query: string, signal: AbortSignal) { return transactionApi.drives(query, signal); }

export function ActivityPage({ role, kind }: { role: TransactionRole; kind: Kind }) {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const cursor = params.get('cursor');
  const query = new URLSearchParams({ role, ...(cursor ? { cursor } : {}) }).toString();
  const { data, error, reload } = useListingQuery<TransactionPage<Offer | TestDrive>>(query, kind === 'offers' ? readOffers : readDrives);
  return <div className="listing-stack">
    <ListingHeading title={kind === 'offers' ? 'Offers' : 'Test drives'}
      action={<button className="button button-secondary" onClick={reload}>Refresh</button>} />
    {typeof state?.notice === 'string' && <p className="listing-notice" role="status">{state.notice}</p>}
    {!data ? <ListingLoadState error={error} retry={reload} loadingLabel="Loading activity…" /> : <>
      {!data.items.length && <p>{kind === 'offers' ? 'No offers here yet.' : 'No test-drive requests here yet.'}</p>}
      <ul className="listing-index">{data.items.map((item) => <ActivityCard key={item.id} item={item} kind={kind} reload={reload} />)}</ul>
      <PageButtons cursor={cursor} next={data.nextCursor} go={(value) => setParams(value ? { cursor: value } : {})} />
    </>}
  </div>;
}

export function MockPaymentPage() {
  const { id = '' } = useParams();
  return <MockPayment key={id} id={id} />;
}

function MockPayment({ id }: { id: string }) {
  const { data, error, reload } = useListingQuery(id, transactionApi.offer);
  const [result, setResult] = useState<'succeeded' | 'failed'>();
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);
  const retry = useRetryKey();
  const [attempt, setAttempt] = useState(0);
  async function simulate(outcome: 'success' | 'failure') {
    setPending(true); setFailure('');
    try {
      const saved = await transactionApi.pay(id, { outcome, idempotency_key: retry([outcome, attempt]) });
      setResult(saved.status === 'succeeded' ? 'succeeded' : 'failed');
      setAttempt((value) => value + 1);
    } catch (error) { setFailure(authErrorMessage(error)); }
    finally { setPending(false); }
  }
  const status = result ?? data?.paymentStatus;
  return <div className="listing-stack">
    <Link className="text-link" to="/buyer/offers">Back to offers</Link>
    <ListingHeading title="Mock payment" />
    <p className="listing-notice"><strong>DEMO MODE – no real money is moved</strong></p>
    {!data ? <ListingLoadState error={error} retry={reload} loadingLabel="Loading offer…" />
      : data.status !== 'accepted' || data.role !== 'buyer' ? <p>This offer is unavailable for a payment simulation.</p>
        : <section className="listing-panel listing-stack">
          <h2>{data.listingTitle}</h2><p>Offer amount: {priceLabel(data.amountPaise)}</p>
          {status === 'succeeded' && <p role="status">Demo payment recorded</p>}
          {status === 'failed' && <p role="status">Demo payment failed. You can try again.</p>}
          {status !== 'succeeded' && <div className="listing-actions">
            <button className="button button-primary" disabled={pending} onClick={() => void simulate('success')}>Simulate success</button>
            <button className="button button-secondary" disabled={pending} onClick={() => void simulate('failure')}>Simulate failure</button>
          </div>}
          {failure && <p className="auth-message" role="alert">{failure}</p>}
        </section>}
  </div>;
}

function ComplaintReview({ complaint, reload }: { complaint: Complaint; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true); setError('');
    try {
      await transactionApi.reviewComplaint(complaint.id, {
        expectedStatus: complaint.status, status: form.get('status') as ComplaintStatus,
        resolutionNote: String(form.get('note') ?? ''),
      });
      setOpen(false);
      reload();
    } catch (error) { setError(authErrorMessage(error)); }
    finally { setPending(false); }
  }
  return <>
    <button type="button" className="button button-secondary" onClick={() => { setError(''); setOpen(true); }}>Review complaint</button>
    {open && <ActionDialog title="Review complaint" onDismiss={() => setOpen(false)} busy={pending}>
    <form className="listing-form listing-stack" onSubmit={submit}>
    <fieldset className="listing-stage" disabled={pending}>
      <label>Decision<select name="status" defaultValue="" required><option value="">Choose decision</option>
        {complaint.status === 'open' && <option value="under_review">Start review</option>}
        <option value="resolved">Resolve</option><option value="dismissed">Dismiss</option>
      </select></label>
      <label>Private admin note<textarea rows={3} name="note" maxLength={1000} required /></label>
    </fieldset>
    <div className="listing-actions">
      <button className="button button-primary" disabled={pending}>{pending ? 'Saving…' : 'Update complaint'}</button>
      <button className="button button-secondary" type="button" disabled={pending} onClick={() => setOpen(false)}>Cancel</button>
    </div>
    {error && <p className="auth-message" role="alert">{error}</p>}
    </form>
    </ActionDialog>}
  </>;
}

export function ComplaintsPage({ admin = false }: { admin?: boolean }) {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const { data, error, reload } = useListingQuery(params.toString(), admin ? transactionApi.adminComplaints : transactionApi.complaints);
  return <div className={admin ? 'listing-stack' : 'container content-section listing-stack'}>
    <ListingHeading title={admin ? 'Complaint queue' : 'My complaints'}
      action={<button className="button button-secondary" onClick={reload}>Refresh</button>} />
    {typeof state?.notice === 'string' && <p className="listing-notice" role="status">{state.notice}</p>}
    {admin && <label className="listing-filter">Status<select value={params.get('status') ?? ''} onChange={(event) =>
      setParams(event.target.value ? { status: event.target.value } : {})}>
      <option value="">All statuses</option>
      {['open', 'under_review', 'resolved', 'dismissed'].map((value) => <option key={value} value={value}>{label(value)}</option>)}
    </select></label>}
    {!data ? <ListingLoadState error={error} retry={reload} loadingLabel="Loading complaints…" /> : <>
      {!data.items.length && <p>No complaints match this view.</p>}
      <ul className="listing-index">{data.items.map((item) => <li className="listing-panel listing-stack" key={item.id}>
        <div className="listing-heading"><h2>{item.targetUserName ? `User report: ${item.targetUserName}` : item.listingTitle ?? 'Listing complaint'}</h2><span className="listing-status">{label(item.status)}</span></div>
        {item.targetUserName && item.listingTitle && <p className="listing-muted">Conversation about {item.listingTitle}</p>}
        <p className="listing-muted">{label(item.category)} · {timestamp(item.createdAt)} IST</p>
        <p className="listing-reason">{item.description}</p>
        {admin && item.resolutionNote && <p className="listing-private">Private note: {item.resolutionNote}</p>}
        {admin && (item.status === 'open' || item.status === 'under_review') && <ComplaintReview key={item.status} complaint={item} reload={reload} />}
      </li>)}</ul>
      <PageButtons cursor={params.get('cursor')} next={data.nextCursor} go={(cursor) => setParams((prev) => {
        const next = new URLSearchParams(prev); if (cursor) next.set('cursor', cursor); else next.delete('cursor'); return next;
      })} />
    </>}
  </div>;
}
