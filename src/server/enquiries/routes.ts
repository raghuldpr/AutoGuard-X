import { bodyLimit } from 'hono/body-limit';
import type { Hono } from 'hono/tiny';
import type { AuthUser } from '../../shared/auth';
import { API_BASE } from '../../shared/contracts';
import { MESSAGE_MAX_LENGTH, type MessageInput, type MessageResult } from '../../shared/enquiries';
import { AuthError, type AuthContext, jsonObject, requireOrigin } from '../auth/security';
import { readSession, requireRole } from '../auth/sessions';
import type { WorkerEnv } from '../env';
import { listingId } from '../listings/reads';
import { activeMember, conversationIdPattern, history, inbox, membership, notFound, readConversation } from './reads';

const path = `${API_BASE}/conversations`;
const messageBody = bodyLimit({
  maxSize: 8192,
  onError: () => { throw new AuthError(413, 'BODY_TOO_LARGE', 'This message request is too large.'); },
});

function conversationId(context: AuthContext) {
  const id = context.req.param('id') ?? '';
  return conversationIdPattern.test(id) ? id : notFound();
}

async function messageInput(context: AuthContext): Promise<MessageInput> {
  const input = await jsonObject(context, 8192);
  if (Object.keys(input).some((key) => key !== 'body' && key !== 'idempotency_key')) {
    throw new AuthError(400, 'INVALID_MESSAGE', 'The message request contains an unsupported field.');
  }
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  if (!body || body.length > MESSAGE_MAX_LENGTH || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body)) {
    throw new AuthError(422, 'INVALID_MESSAGE', `Enter a message of 1 to ${MESSAGE_MAX_LENGTH.toLocaleString('en-IN')} characters.`);
  }
  const key = input.idempotency_key;
  if (typeof key !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) {
    throw new AuthError(400, 'INVALID_MESSAGE_KEY', 'A valid message retry key is required.');
  }
  return { body, idempotency_key: key.toLowerCase() };
}

type StoredMessage = { id: string; conversation_id: string; body: string; created_at: string };

function sent(context: AuthContext, row: StoredMessage, replayed = false) {
  return context.json<MessageResult>({
    conversationId: row.conversation_id,
    message: { id: row.id, body: row.body, createdAt: row.created_at, sentByMe: true },
    ...(replayed ? { replayed: true } : {}),
  }, replayed ? 200 : 201);
}

function updateActivity(db: D1Database, messageId: string, now: string) {
  return db.prepare(`
    UPDATE conversations SET updated_at = max(updated_at, ?)
    WHERE id = (SELECT conversation_id FROM messages WHERE id = ?)
  `).bind(now, messageId);
}

function keyConflict(): never {
  throw new AuthError(409, 'MESSAGE_KEY_CONFLICT', 'This message retry key was already used.');
}

async function replay(context: AuthContext, user: AuthUser, input: MessageInput, scope: { listingId: string } | { id: string }) {
  const byListing = 'listingId' in scope;
  const value = byListing ? scope.listingId : scope.id;
  const existing = await context.env.DB.prepare(`
    SELECT m.id, m.conversation_id, m.body, m.created_at
    FROM messages AS m JOIN conversations AS c ON c.id = m.conversation_id
    JOIN conversation_participants AS mine ON mine.conversation_id = c.id
    WHERE m.idempotency_key = ? AND m.sender_user_id = ? AND m.moderation_status != 'hidden'
      AND ${byListing ? "c.listing_id = ? AND mine.participant_role = 'buyer'" : 'c.id = ?'}
      AND ${activeMember}
  `).bind(input.idempotency_key, user.id, value, ...membership(user)).first<StoredMessage>();
  if (!existing) return null;
  if (existing.body !== input.body) keyConflict();
  return sent(context, existing, true);
}

async function startEnquiry(context: AuthContext) {
  requireOrigin(context);
  const user = await requireRole(context, 'buyer');
  const listing = listingId(context.req.param('id') ?? '');
  const input = await messageInput(context);
  const db = context.env.DB;
  const now = new Date().toISOString();
  const thread = crypto.randomUUID();
  const message = crypto.randomUUID();
  const results = await db.batch<StoredMessage>([
    db.prepare(`
      INSERT INTO conversations (id, listing_id, listing_title, buyer_user_id, created_at, updated_at)
      SELECT ?, l.id, l.title, ?, ?, ? FROM listings AS l
      WHERE l.id = ? AND l.status = 'published' AND l.seller_user_id <> ?
        AND NOT EXISTS (SELECT 1 FROM messages WHERE idempotency_key = ?)
      ON CONFLICT (listing_id, buyer_user_id) DO NOTHING
    `).bind(thread, user.id, now, now, listing, user.id, input.idempotency_key),
    db.prepare(`
      INSERT INTO conversation_participants (conversation_id, user_id, participant_role, joined_at)
      SELECT c.id, c.buyer_user_id, 'buyer', ? FROM conversations AS c WHERE c.id = ?
      UNION ALL
      SELECT c.id, l.seller_user_id, 'seller', ? FROM conversations AS c
      JOIN listings AS l ON l.id = c.listing_id WHERE c.id = ?
    `).bind(now, thread, now, thread),
    db.prepare(`
      INSERT INTO messages (id, idempotency_key, conversation_id, sender_user_id, body, created_at)
      SELECT ?, ?, c.id, ?, ?, ? FROM conversations AS c
      JOIN listings AS l ON l.id = c.listing_id
      JOIN conversation_participants AS mine ON mine.conversation_id = c.id
      WHERE c.listing_id = ? AND c.buyer_user_id = ? AND c.status = 'open' AND l.status = 'published'
        AND l.seller_user_id <> ? AND mine.participant_role = 'buyer' AND ${activeMember}
      ON CONFLICT (idempotency_key) DO NOTHING
      RETURNING id, conversation_id, body, created_at
    `).bind(message, input.idempotency_key, user.id, input.body, now, listing, user.id, user.id, ...membership(user)),
    updateActivity(db, message, now),
  ]);
  const inserted = results[2]?.results[0];
  if (inserted) return sent(context, inserted);
  const previous = await replay(context, user, input, { listingId: listing });
  if (previous) return previous;
  const target = await db.prepare(`
    SELECT l.seller_user_id, c.status AS conversation_status
    FROM listings AS l LEFT JOIN conversations AS c ON c.listing_id = l.id AND c.buyer_user_id = ?
    WHERE l.id = ? AND l.status = 'published'
  `).bind(user.id, listing).first<{ seller_user_id: string; conversation_status: string | null }>();
  if (!target) throw new AuthError(404, 'LISTING_NOT_FOUND', 'This listing is unavailable.');
  if (target.seller_user_id === user.id) throw new AuthError(403, 'OWN_LISTING', 'You cannot send an enquiry on your own listing.');
  if (target.conversation_status && target.conversation_status !== 'open') {
    throw new AuthError(409, 'CONVERSATION_CLOSED', 'This conversation is closed to new messages.');
  }
  keyConflict();
}

async function reply(context: AuthContext) {
  requireOrigin(context);
  const user = await readSession(context);
  const id = conversationId(context);
  const input = await messageInput(context);
  const db = context.env.DB;
  const now = new Date().toISOString();
  const message = crypto.randomUUID();
  const [result] = await db.batch<StoredMessage>([
    db.prepare(`
      INSERT INTO messages (id, idempotency_key, conversation_id, sender_user_id, body, created_at)
      SELECT ?, ?, c.id, ?, ?, ? FROM conversations AS c
      JOIN conversation_participants AS mine ON mine.conversation_id = c.id
      WHERE c.id = ? AND c.status = 'open' AND ${activeMember}
      ON CONFLICT (idempotency_key) DO NOTHING
      RETURNING id, conversation_id, body, created_at
    `).bind(message, input.idempotency_key, user.id, input.body, now, id, ...membership(user)),
    updateActivity(db, message, now),
  ]);
  if (result?.results[0]) return sent(context, result.results[0]);
  const conversation = await readConversation(db, id, user);
  const previous = await replay(context, user, input, { id });
  if (previous) return previous;
  if (conversation.status !== 'open') throw new AuthError(409, 'CONVERSATION_CLOSED', 'This conversation is closed to new messages.');
  keyConflict();
}

export function registerEnquiryRoutes(app: Hono<WorkerEnv>) {
  app.post(`${API_BASE}/listings/:id/enquiries`, messageBody, startEnquiry);
  app.get(path, async (context) => context.json(await inbox(context, await readSession(context))));
  app.get(`${path}/:id/messages`, async (context) => {
    const user = await readSession(context);
    return context.json(await history(context, user, conversationId(context)));
  });
  app.post(`${path}/:id/messages`, messageBody, reply);
}
