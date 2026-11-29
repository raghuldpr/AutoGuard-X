import { useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { ACTIVITY_NOTE_MAX, COMPLAINT_CATEGORIES, type ComplaintCategory } from '../../../shared/transactions';
import { ActionDialog } from '../../components/ActionDialog';
import { transactionApi } from '../../lib/api';
import { authErrorMessage, useAuth } from '../auth/AuthContext';

export const label = (value: string) => value.replaceAll('_', ' ').replace(/^./, (first) => first.toUpperCase());

export function SlotFields() {
  return <div className="listing-field-grid">
    <label>Start (IST)<input type="datetime-local" name="start" required /></label>
    <label>End (IST)<input type="datetime-local" name="end" required /></label>
  </div>;
}

export function readSlot(form: FormData) {
  function time(name: string) {
    const value = String(form.get(name) ?? '');
    return new Date(`${value.length === 16 ? value + ':00' : value}+05:30`).toISOString();
  }
  return { start: time('start'), end: time('end') };
}

export function useRetryKey() {
  const previous = useRef<{ payload: string; key: string }>(null);
  return (value: unknown) => {
    const payload = JSON.stringify(value);
    if (previous.current?.payload !== payload) previous.current = { payload, key: crypto.randomUUID() };
    return previous.current.key;
  };
}

type Action = 'drive' | 'offer' | 'complaint';
const actionTitles: Record<Action, string> = { drive: 'Request a test drive', offer: 'Make an offer', complaint: 'Report listing' };

function ComplaintFields() {
  return <>
    <p className="listing-muted">Only you and the moderation team can see this report. Use fictional details for the capstone demo.</p>
    <label>Category<select name="category" required defaultValue=""><option value="">Choose category</option>
      {COMPLAINT_CATEGORIES.map((item) => <option key={item} value={item}>{label(item)}</option>)}</select></label>
    <label>Describe the issue<textarea name="description" maxLength={2000} rows={4} required /></label>
  </>;
}

function complaintInput(form: FormData) {
  return { category: form.get('category') as ComplaintCategory, description: String(form.get('description') ?? '') };
}

function ActionForm({ id, action, cancel }: { id: string; action: Action; cancel: () => void }) {
  const navigate = useNavigate();
  const retry = useRetryKey();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true); setFailure('');
    const form = new FormData(event.currentTarget);
    try {
      if (action === 'drive') {
        const values = { ...readSlot(form), buyerNote: String(form.get('note') ?? '').trim() };
        await transactionApi.requestDrive(id, { ...values, idempotency_key: retry(values) });
        navigate('/buyer/test-drives', { state: { notice: 'Test-drive request sent.' } });
      } else if (action === 'offer') {
        const [rupees, paise = ''] = String(form.get('amount')).split('.');
        const values = { amountPaise: Number(rupees) * 100 + Number(paise.padEnd(2, '0')), message: String(form.get('note') ?? '').trim() };
        await transactionApi.makeOffer(id, { ...values, idempotency_key: retry(values) });
        navigate('/buyer/offers', { state: { notice: 'Non-binding offer sent.' } });
      } else {
        await transactionApi.complain({ listingId: id, ...complaintInput(form) });
        navigate('/complaints', { state: { notice: 'Complaint submitted.' } });
      }
    } catch (error) {
      setFailure(error instanceof RangeError ? 'Enter a valid start and end time.' : authErrorMessage(error));
    } finally { setPending(false); }
  }
  return <ActionDialog title={actionTitles[action]} onDismiss={cancel} busy={pending}>
    <form className="listing-form listing-stack" onSubmit={submit}>
    <fieldset className="listing-stage" disabled={pending}>
      {action === 'drive' ? <><p>Choose a future slot of 15 minutes to 3 hours. The seller can suggest another time.</p><SlotFields /></>
        : action === 'offer' ? <><p>The offer is non-binding and expires after seven days if it is still pending.</p>
          <label>Offer amount (₹)<input name="amount" inputMode="decimal" pattern="[0-9]{1,10}(\.[0-9]{1,2})?" title="Enter rupees with up to two decimal places" required /></label></>
        : <ComplaintFields />}
      {action !== 'complaint' && <label>Note to the seller (optional)<textarea name="note" maxLength={ACTIVITY_NOTE_MAX} rows={3} /></label>}
    </fieldset>
    {failure && <p className="auth-message" role="alert">{failure}</p>}
    <div className="listing-actions">
      <button className="button button-primary" type="submit" disabled={pending}>{pending ? 'Sending…' : 'Submit'}</button>
      <button className="button button-secondary" type="button" disabled={pending} onClick={cancel}>Cancel</button>
    </div>
    </form>
  </ActionDialog>;
}

export function ReportParticipant({ conversationId, name }: { conversationId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  const [sent, setSent] = useState(false);
  const dismiss = () => { setOpen(false); setFailure(''); };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setFailure('');
    try {
      await transactionApi.complain({ conversationId, ...complaintInput(new FormData(event.currentTarget)) });
      setSent(true);
      dismiss();
    } catch (error) {
      setFailure(authErrorMessage(error));
    } finally {
      setPending(false);
    }
  }

  return <>
    <button type="button" className="button button-secondary" onClick={() => { setSent(false); setOpen(true); }}>Report user</button>
    {sent && <p role="status" className="listing-muted">Complaint submitted. <Link className="text-link" to="/complaints">View my complaints</Link></p>}
    {open && <ActionDialog title={`Report ${name}`} onDismiss={dismiss} busy={pending}>
      <form className="listing-form listing-stack" onSubmit={submit}>
        <fieldset className="listing-stage" disabled={pending}><ComplaintFields /></fieldset>
        {failure && <p className="auth-message" role="alert">{failure}</p>}
        <div className="listing-actions">
          <button className="button button-primary" disabled={pending}>{pending ? 'Sending…' : 'Submit report'}</button>
          <button className="button button-secondary" type="button" disabled={pending} onClick={dismiss}>Cancel</button>
        </div>
      </form>
    </ActionDialog>}
  </>;
}

export function ListingTransactions({ id }: { id: string }) {
  const { user } = useAuth();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const selected = params.get('action');
  const action = selected === 'drive' || selected === 'offer' || selected === 'complaint' ? selected : null;
  const buyer = Boolean(user?.roles.includes('buyer'));
  function select(value?: Action) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set('action', value); else next.delete('action');
      return next;
    }, { state: location.state });
  }
  function trigger(value: Action, title: string) {
    if (!user) return <Link className="button button-secondary" to={`/login?${new URLSearchParams({ returnTo: location.pathname + '?action=' + value })}`}>{title}</Link>;
    return <button className="button button-secondary" type="button" onClick={() => select(value)}>{title}</button>;
  }
  return <section className="listing-panel listing-stack">
    <h2>Listing actions</h2>
    <div className="listing-actions">
        {(!user || buyer) && <>{trigger('drive', 'Request test drive')}{trigger('offer', 'Make offer')}</>}
        {trigger('complaint', 'Report listing')}
    </div>
    {user && action && (buyer || action === 'complaint') && <ActionForm key={action} id={id} action={action} cancel={() => select()} />}
  </section>;
}
