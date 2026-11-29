import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useState } from 'react';
import { MessageSquare } from 'lucide-react';
import type { PublicListingDetail } from '../../../shared/marketplace';
import { enquiriesApi } from '../../lib/api';
import { useAuth } from '../auth/AuthContext';
import { MessageComposer } from './MessageComposer';

export function ContactSeller({ listing }: { listing: PublicListingDetail }) {
  const { user } = useAuth();
  const { pathname, state } = useLocation();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [sending, setSending] = useState(false);
  const open = params.get('enquire') === '1';
  const returnTo = pathname + '?enquire=1';
  const returnQuery = new URLSearchParams({ returnTo });
  if (!user) return <Link className="button button-primary" to={`/login?${returnQuery}`}>
    <MessageSquare size={18} aria-hidden="true" /> Contact seller
  </Link>;
  if (!user.roles.includes('buyer')) {
    if (user.isDemo) return <p className="listing-muted">Enquiries are available in a buyer workspace.</p>;
    returnQuery.set('edit', 'roles');
    return <Link className="button button-secondary" to={`/onboarding?${returnQuery}`}>Set up a buyer workspace</Link>;
  }
  function show(visible: boolean) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (visible) next.set('enquire', '1');
      else next.delete('enquire');
      return next;
    }, { state, preventScrollReset: true });
  }
  if (!open) return <button className="button button-primary" type="button" onClick={() => show(true)}>
    <MessageSquare size={18} aria-hidden="true" /> Contact seller
  </button>;
  return <div className="contact-composer listing-stack">
    <MessageComposer label="Your enquiry" button="Send enquiry" onSend={async (input) => {
      setSending(true);
      try {
        const result = await enquiriesApi.start(listing.id, input);
        navigate(`/buyer/enquiries/${result.conversationId}`);
      } finally {
        setSending(false);
      }
    }} />
    <button className="text-link" type="button" disabled={sending} onClick={() => show(false)}>Cancel enquiry</button>
  </div>;
}
