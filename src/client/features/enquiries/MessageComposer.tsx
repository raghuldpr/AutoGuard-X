import { useRef, useState, type FormEvent } from 'react';
import { MESSAGE_MAX_LENGTH, type MessageInput } from '../../../shared/enquiries';
import { ApiError } from '../../lib/api';
import { authErrorMessage, useAuth } from '../auth/AuthContext';

export function MessageComposer({ onSend, label = 'Message', button = 'Send message', disabled = false }: {
  onSend: (input: MessageInput) => Promise<void>;
  label?: string;
  button?: string;
  disabled?: boolean;
}) {
  const [body, setBody] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const retry = useRef<MessageInput>(null);
  const sending = useRef(false);
  const { load } = useAuth();

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = body.trim();
    if (!text || text.length > MESSAGE_MAX_LENGTH || sending.current || disabled) return;
    if (retry.current?.body !== text) retry.current = { body: text, idempotency_key: crypto.randomUUID() };
    sending.current = true;
    setPending(true);
    setError('');
    try {
      await onSend(retry.current);
      retry.current = null;
      setBody('');
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) void load();
      setError(authErrorMessage(failure));
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  return <form className="message-composer listing-form listing-stack" onSubmit={send}>
    <label>{label}<textarea rows={4} value={body} maxLength={MESSAGE_MAX_LENGTH}
      onChange={(event) => setBody(event.target.value)} disabled={pending || disabled} required /></label>
    {error && <p className="auth-message" role="alert">{error}</p>}
    <div className="listing-actions">
      <button type="submit" className="button button-primary" disabled={!body.trim() || pending || disabled}>
        {pending ? 'Sending…' : button}
      </button>
    </div>
  </form>;
}
