import type { AuthUser } from '../../shared/auth';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '../../shared/contracts';
import type { Conversation, ConversationRole, InboxPage, MessagePage, ThreadMessage, ThreadSummary } from '../../shared/enquiries';
import { AuthError, type AuthContext } from '../auth/security';

type Params = (string | number)[];
export const conversationIdPattern = /^[a-z0-9-]{1,100}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export const activeMember = `mine.user_id = ? AND mine.left_at IS NULL
  AND mine.participant_role IN (SELECT value FROM json_each(?))`;
export const membership = (user: AuthUser) => [user.id, JSON.stringify(user.roles)];

const info = `c.id, c.listing_title AS listingTitle, c.status, c.updated_at AS updatedAt, mine.participant_role AS role`;
const peerJoins = `
  JOIN listings AS l ON l.id = c.listing_id
  JOIN conversation_participants AS peer ON peer.conversation_id = c.id AND peer.user_id <> mine.user_id
  JOIN users AS u ON u.id = peer.user_id
`;
const publicContext = `CASE WHEN l.status = 'published' THEN l.slug END AS listingSlug,
  u.display_name AS counterpartName`;

function queryOptions(context: AuthContext) {
  const raw = context.req.query('limit');
  const limit = raw === undefined ? DEFAULT_PAGE_SIZE : Number(raw);
  if (raw !== undefined && (!/^\d{1,2}$/.test(raw) || limit < 1 || limit > MAX_PAGE_SIZE)) {
    throw new AuthError(400, 'INVALID_PAGE', `Choose a page size between 1 and ${MAX_PAGE_SIZE}.`);
  }
  const cursor = context.req.query('cursor');
  const position: Params = [];
  if (cursor !== undefined) {
    const [date, id, extra] = cursor.split('|');
    if (extra !== undefined || !datePattern.test(date) || !id || !conversationIdPattern.test(id)) {
      throw new AuthError(400, 'INVALID_PAGE', 'This page link is invalid.');
    }
    position.push(date, id);
  }
  return { limit, position };
}

function page<T>(rows: T[], limit: number, cursor: (item: T) => string) {
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, hasMore, nextCursor: hasMore && last ? cursor(last) : null };
}

export function notFound(): never {
  throw new AuthError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
}

export async function inbox(context: AuthContext, user: AuthUser): Promise<InboxPage> {
  const { limit, position } = queryOptions(context);
  const role = context.req.query('role');
  if (role !== undefined && role !== 'buyer' && role !== 'seller') {
    throw new AuthError(400, 'INVALID_ROLE', 'Choose a buyer or seller inbox.');
  }
  if (role && !user.roles.includes(role as ConversationRole)) {
    throw new AuthError(403, 'ROLE_REQUIRED', 'Your account cannot access this inbox.');
  }
  const { results } = await context.env.DB.prepare(`
    WITH page AS (
      SELECT ${info}, ${publicContext}
      FROM conversation_participants AS mine JOIN conversations AS c ON c.id = mine.conversation_id
      ${peerJoins}
      WHERE ${activeMember}
      ${role ? 'AND mine.participant_role = ?' : ''}
      ${position.length ? 'AND (c.updated_at, c.id) < (?, ?)' : ''}
      ORDER BY c.updated_at DESC, c.id DESC LIMIT ?
    )
    SELECT id, listingTitle, listingSlug, role, counterpartName, status, updatedAt,
      (SELECT substr(body, 1, 140) FROM messages
       WHERE conversation_id = page.id AND moderation_status != 'hidden' ORDER BY created_at DESC, id DESC LIMIT 1) AS lastMessage
    FROM page ORDER BY updatedAt DESC, id DESC
  `).bind(...membership(user), ...(role ? [role] : []), ...position, limit + 1).all<ThreadSummary>();
  return page(results, limit, (row) => `${row.updatedAt}|${row.id}`);
}

export async function readConversation(db: D1Database, id: string, user: AuthUser) {
  const row = await db.prepare(`
    SELECT ${info}, ${publicContext}
    FROM conversations AS c JOIN conversation_participants AS mine ON mine.conversation_id = c.id
    ${peerJoins} WHERE c.id = ? AND ${activeMember}
  `).bind(id, ...membership(user)).first<Conversation>();
  return row ?? notFound();
}

export async function history(context: AuthContext, user: AuthUser, id: string): Promise<MessagePage> {
  const { limit, position } = queryOptions(context);
  const db = context.env.DB;
  const conversation = await readConversation(db, id, user);
  const { results } = await db.prepare(`
    SELECT m.id, m.body, m.created_at AS createdAt, m.sender_user_id = ? AS sentByMe
    FROM messages AS m JOIN conversation_participants AS mine ON mine.conversation_id = m.conversation_id
    WHERE m.conversation_id = ? AND ${activeMember} AND m.moderation_status != 'hidden'
    ${position.length ? 'AND (m.created_at, m.id) < (?, ?)' : ''}
    ORDER BY m.created_at DESC, m.id DESC LIMIT ?
  `).bind(user.id, id, ...membership(user), ...position, limit + 1)
    .all<Omit<ThreadMessage, 'sentByMe'> & { sentByMe: number }>();
  const { items, hasMore, nextCursor } = page(results, limit, (row) => `${row.createdAt}|${row.id}`);
  return { conversation, hasMore, nextCursor, messages: items.reverse().map((row) => ({ ...row, sentByMe: row.sentByMe === 1 })) };
}
