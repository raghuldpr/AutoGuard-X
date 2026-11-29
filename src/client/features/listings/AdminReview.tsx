import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { ListingDetail, ReviewDecision } from '../../../shared/listings';
import { ActionDialog } from '../../components/ActionDialog';
import { ApiError, listingsApi } from '../../lib/api';
import { authErrorMessage, useAuth } from '../auth/AuthContext';
import { EvidencePanel } from '../buyer/EvidenceTools';
import { ListingFacts, ListingHeading, ListingHistory, ListingLoadState, StatusBadge, useListingQuery } from './ListingViews';

const decisions = [
  { value: 'published', label: 'Approve and publish', notice: 'Listing published.' },
  { value: 'changes_requested', label: 'Request changes', notice: 'Changes requested. The seller can revise and resubmit.' },
  { value: 'rejected', label: 'Reject', notice: 'Listing rejected.' },
] satisfies { value: ReviewDecision; label: string; notice: string }[];

function ReviewForm({ listing, reload }: { listing: ListingDetail; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [decision, setDecision] = useState<ReviewDecision>();
  const [reason, setReason] = useState('');
  const [privateNote, setPrivateNote] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  const navigate = useNavigate();
  const { load } = useAuth();
  const conflict = error instanceof ApiError && error.status === 409;

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!decision || !reason.trim() || pending || conflict) return;
    setPending(true);
    setError(undefined);
    try {
      await listingsApi.review(listing.id, listing.revision, decision, reason, privateNote);
      navigate('/admin/reviews', { state: { notice: decisions.find((item) => item.value === decision)?.notice } });
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) void load();
      setError(failure);
    } finally {
      setPending(false);
    }
  }

  return <section className="listing-panel listing-stack">
    <h2>Moderation</h2>
    <button type="button" className="button button-primary" onClick={() => setOpen(true)}>Record a decision</button>
    {open && <ActionDialog title="Record a decision" onDismiss={() => setOpen(false)} busy={pending}>
    <form className="listing-stack listing-form" onSubmit={review}>
    {error !== undefined && <p className="auth-message" role="alert">{authErrorMessage(error)}</p>}
    {conflict && <div className="listing-notice">
      <p>Reload to see the latest status and review history.</p>
      <button className="button button-secondary" type="button" onClick={reload}>Reload review</button>
    </div>}
    <fieldset className="listing-stage" disabled={pending || conflict}>
      <legend>Decision</legend>
      <div className="review-choice">
        {decisions.map((item) => <label key={item.value}>
          <input type="radio" name="decision" value={item.value} checked={decision === item.value} required onChange={() => setDecision(item.value)} />
          {item.label}
        </label>)}
      </div>
      <label>Reason shown to the seller
        <textarea maxLength={1000} rows={3} required value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>
      <label>Private admin note <span className="listing-muted">Optional</span>
        <textarea maxLength={1000} rows={3} value={privateNote} onChange={(event) => setPrivateNote(event.target.value)} />
      </label>
    </fieldset>
    <div className="listing-actions">
      <button className="button button-primary" type="submit" disabled={!decision || !reason.trim() || pending || conflict}>{pending ? 'Recording…' : 'Confirm decision'}</button>
      <button className="button button-secondary" type="button" disabled={pending} onClick={() => setOpen(false)}>Cancel</button>
    </div>
    </form>
    </ActionDialog>}
  </section>;
}

export function AdminReview() {
  const { id = '' } = useParams();
  const { data, error, reload } = useListingQuery(id, listingsApi.reviewDetail);
  return <div className="listing-stack">
    <Link className="text-link" to="/admin/reviews">Back to review queue</Link>
    {!data ? <ListingLoadState error={error} retry={reload} /> : <>
      <ListingHeading title={data.title || 'Untitled listing'} action={<StatusBadge status={data.status} />}>
        <p>Submitted by {data.sellerName}</p>
      </ListingHeading>
      <div className="review-layout">
        <section className="listing-panel listing-stack"><h2>Vehicle details</h2><ListingFacts fields={data} /></section>
        {data.status === 'pending_review' && <ReviewForm key={`${data.id}:${data.revision}`} listing={data} reload={reload} />}
      </div>
      <ListingHistory listing={data} admin />
      <EvidencePanel id={data.id} />
    </>}
  </div>;
}
