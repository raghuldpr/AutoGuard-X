import { useEffect, useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router';
import { RefreshCw } from 'lucide-react';
import type { ConversationRole, MessageInput, MessagePage, ThreadMessage } from '../../../shared/enquiries';
import { ApiError, enquiriesApi } from '../../lib/api';
import { authErrorMessage, useAuth } from '../auth/AuthContext';
import { ListingHeading, ListingLoadState, useListingQuery } from '../listings/ListingViews';
import { MessageComposer } from './MessageComposer';
import { ReportParticipant } from '../transactions/ListingActions';

const formatTime = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata',
});
const inboxPath = { buyer: '/buyer/enquiries', seller: '/seller/leads' };
const titles = { buyer: 'Enquiries', seller: 'Seller leads' };
const inboxDescription = {
  buyer: 'Messages about vehicles you’ve enquired about.',
  seller: 'Messages from buyers about your listings.',
};

export function EnquiryInbox({ role }: { role: ConversationRole }) {
  const [params, setParams] = useSearchParams();
  const cursor = params.get('cursor');
  const query = new URLSearchParams({ role, ...(cursor ? { cursor } : {}) }).toString();
  const { data, error, reload } = useListingQuery(query, enquiriesApi.inbox);
  return <div className="listing-stack">
    <ListingHeading title={titles[role]} action={<button type="button" className="button button-secondary" onClick={reload}>
      <RefreshCw size={16} aria-hidden="true" /> Refresh
    </button>}><p>{inboxDescription[role]}</p></ListingHeading>
    {!data ? <ListingLoadState error={error} retry={reload} loadingLabel="Loading conversations…" /> : <>
      {data.items.length === 0 ? <div className="listing-panel listing-stack">
        <p>{role === 'buyer' ? 'You haven’t contacted a seller yet.' : 'No buyer enquiries are waiting here.'}</p>
        {role === 'buyer' && <Link className="button button-secondary" to="/cars">Browse cars</Link>}
      </div> : <ul className="listing-index">
        {data.items.map((conversation) => <li className="listing-panel inbox-thread" key={conversation.id}>
          <div>
            <h2><Link className="text-link" to={`${inboxPath[role]}/${conversation.id}`}>{conversation.listingTitle}</Link></h2>
            <p className="listing-muted">{conversation.counterpartName} · {conversation.role === 'buyer' ? 'Seller' : 'Buyer'}</p>
            {conversation.lastMessage !== null && <p className="inbox-preview">{conversation.lastMessage}</p>}
          </div>
          <time className="listing-muted" dateTime={conversation.updatedAt}>{formatTime.format(new Date(conversation.updatedAt))}</time>
        </li>)}
      </ul>}
      {(cursor || data.nextCursor) && <nav className="listing-actions" aria-label="Inbox pages">
        {cursor && <button type="button" className="button button-secondary" onClick={() => setParams({})}>First page</button>}
        {data.nextCursor && <button type="button" className="button button-primary" onClick={() => setParams({ cursor: data.nextCursor! })}>Next page</button>}
      </nav>}
    </>}
  </div>;
}

function combine(first: ThreadMessage[], second: ThreadMessage[]) {
  const result = new Map([...first, ...second].map((message) => [message.id, message]));
  return [...result.values()].sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
}

function Thread({ id, role }: { id: string; role: ConversationRole }) {
  const [page, setPage] = useState<MessagePage>();
  const [error, setError] = useState<unknown>();
  const [reading, setReading] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const { load } = useAuth();

  useEffect(() => {
    const abort = new AbortController();
    enquiriesApi.history(id, undefined, abort.signal).then((data) => {
      if (!abort.signal.aborted) setPage(data);
    }).catch((failure) => {
      if (abort.signal.aborted) return;
      if (failure instanceof ApiError && failure.status === 401) void load();
      setError(failure);
    });
    return () => abort.abort();
  }, [id, load]);

  async function read(cursor?: string) {
    setReading(true);
    setError(undefined);
    try {
      const result = await enquiriesApi.history(id, cursor);
      setPage((previous) => cursor && previous
        ? { ...result, messages: combine(result.messages, previous.messages) }
        : result);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) void load();
      if (failure instanceof ApiError && failure.status === 404) setPage(undefined);
      setError(failure);
    } finally {
      setReading(false);
    }
  }

  async function send(input: MessageInput) {
    setSending(true);
    setSent(false);
    try {
      const result = await enquiriesApi.reply(id, input);
      setPage((current) => current && { ...current, messages: combine(current.messages, [result.message]) });
      setSent(true);
    } finally {
      setSending(false);
    }
  }

  if (page && role !== page.conversation.role) return <Navigate to={`${inboxPath[page.conversation.role]}/${id}`} replace />;
  return <div className="listing-stack">
    <Link className="text-link" to={inboxPath[role]}>Back to {role === 'buyer' ? 'enquiries' : 'seller leads'}</Link>
    {!page ? <ListingLoadState error={error} retry={() => void read()} loadingLabel="Loading messages…" /> : <>
      <ListingHeading title={page.conversation.listingTitle} action={
        <button type="button" className="button button-secondary" disabled={reading || sending} onClick={() => void read()}>
          <RefreshCw size={16} aria-hidden="true" /> {reading ? 'Loading…' : 'Refresh messages'}
        </button>
      }><p>{page.conversation.counterpartName} · {role === 'buyer' ? 'Seller' : 'Buyer'}</p></ListingHeading>
      <div className="listing-actions">{page.conversation.listingSlug
        ? <Link className="text-link" to={`/cars/${page.conversation.listingSlug}`}>View listing</Link>
        : <p className="listing-muted">The listing is unavailable in the marketplace.</p>}
        <ReportParticipant conversationId={page.conversation.id} name={page.conversation.counterpartName} />
      </div>
      <section className="listing-panel listing-stack conversation-panel" aria-label="Conversation messages">
        {error !== undefined && <p className="auth-message" role="alert">{authErrorMessage(error)}</p>}
        {page.nextCursor && <button type="button" className="button button-secondary" disabled={reading || sending}
          onClick={() => { if (page.nextCursor) void read(page.nextCursor); }}>Show older messages</button>}
        {page.messages.length > 0 ? <ol className="conversation-messages">
          {page.messages.map((message) => <li className={message.sentByMe ? 'sent-message' : ''} key={message.id}>
            <div className="message-meta"><strong>{message.sentByMe ? 'You' : page.conversation.counterpartName}</strong>
              <time dateTime={message.createdAt}>{formatTime.format(new Date(message.createdAt))}</time></div>
            <p>{message.body}</p>
          </li>)}
        </ol> : <p>No messages in this conversation.</p>}
        {sent && <p className="listing-muted" role="status">Message sent.</p>}
        {page.conversation.status === 'open'
          ? <MessageComposer onSend={send} disabled={reading} />
          : <p className="listing-notice">This conversation is closed to new messages.</p>}
      </section>
    </>}
  </div>;
}

export function EnquiryThread({ role }: { role: ConversationRole }) {
  const { id = '' } = useParams();
  return <Thread key={`${role}:${id}`} role={role} id={id} />;
}
