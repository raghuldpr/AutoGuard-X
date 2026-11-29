import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '../../shared/contracts';
import type { TransactionPage, TransactionRole } from '../../shared/transactions';
import { AuthError, type AuthContext } from '../auth/security';

export const timePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const idPattern = /^[a-z0-9-]{1,100}$/;

export function invalid(message: string): never { throw new AuthError(422, 'INVALID_INPUT', message); }
export function conflict(message: string): never { throw new AuthError(409, 'STATE_CONFLICT', message); }
export function missing(): never { throw new AuthError(404, 'NOT_FOUND', 'This record is unavailable.'); }
export function boundedText(value: unknown, max: number) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) invalid(`Enter between 1 and ${max} characters.`);
  return text;
}
export function key(input: unknown) {
  if (typeof input !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input)) invalid('A valid retry key is required.');
  return input.toLowerCase();
}
export function keys(input: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(input).some((name) => !allowed.includes(name))) invalid('The request contains an unsupported field.');
}
export function role(context: AuthContext): TransactionRole {
  const value = context.req.query('role');
  if (value !== 'buyer' && value !== 'seller') throw new AuthError(400, 'INVALID_ROLE', 'Choose a buyer or seller workspace.');
  return value;
}
export function pageQuery(context: AuthContext) {
  const raw = context.req.query('limit');
  const limit = raw === undefined ? DEFAULT_PAGE_SIZE : Number(raw);
  if (raw !== undefined && (!/^\d{1,2}$/.test(raw) || limit < 1 || limit > MAX_PAGE_SIZE)) {
    throw new AuthError(400, 'INVALID_PAGE', `Choose a page size between 1 and ${MAX_PAGE_SIZE}.`);
  }
  const cursor = context.req.query('cursor');
  const position = cursor?.split('|') ?? [];
  if (cursor !== undefined && (position.length !== 2 || !timePattern.test(position[0]) || !idPattern.test(position[1]))) {
    throw new AuthError(400, 'INVALID_PAGE', 'This page link is invalid.');
  }
  return { limit, position, clause: position.length ? 'AND (a.created_at, a.id) < (?, ?)' : '' };
}
export function pack<T extends { id: string; createdAt: string }>(items: T[], limit: number): TransactionPage<T> {
  const page = items.slice(0, limit);
  const tail = page.at(-1);
  return { items: page, nextCursor: items.length > limit && tail ? `${tail.createdAt}|${tail.id}` : null };
}
export async function unavailableListing(db: D1Database, listing: string, buyer: string): Promise<never> {
  const own = await db.prepare("SELECT 1 AS found FROM listings WHERE id = ? AND seller_user_id = ? AND status = 'published'")
    .bind(listing, buyer).first();
  if (own) throw new AuthError(403, 'OWN_LISTING', 'This action is unavailable on your own listing.');
  return missing();
}
