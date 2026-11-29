import { DEFAULT_PAGE_SIZE, LISTING_STATUSES, MAX_PAGE_SIZE, type ListingStatus } from '../../shared/contracts';
import type { ListingDetail, ListingEvent, ListingPage, ListingSummary } from '../../shared/listings';
import { AuthError, type AuthContext } from '../auth/security';
import { listingColumns, listingKeys } from './fields';

const fields = listingKeys.map((key) => `l.${listingColumns[key]} AS ${key}`).join(', ');
type DetailRow = Omit<ListingDetail, 'history' | 'imagePaths' | 'rcAvailable' | 'insuranceAvailable' | 'serviceRecordAvailable'> & {
  evidenceVersion: number;
  imagePaths: string;
  rcAvailable: number | null;
  insuranceAvailable: number | null;
  serviceRecordAvailable: number | null;
};

const nullableFlag = (value: number | null) => value === null ? null : value === 1;

export async function readListing(db: D1Database, id: string, sellerId?: string) {
  const row = await db.prepare(`
    SELECT l.id, l.slug, l.status, l.revision, l.evidence_version AS evidenceVersion, l.updated_at AS updatedAt, l.published_at AS publishedAt,
           u.display_name AS sellerName, ${fields},
           (SELECT json_group_array(image_path ORDER BY sort_order) FROM listing_media WHERE listing_id = l.id) AS imagePaths
    FROM listings AS l JOIN users AS u ON u.id = l.seller_user_id
    WHERE l.id = ? ${sellerId === undefined ? '' : 'AND l.seller_user_id = ?'}
  `).bind(id, ...(sellerId === undefined ? [] : [sellerId])).first<DetailRow>();
  if (!row) throw new AuthError(404, 'LISTING_NOT_FOUND', 'Listing not found.');
  return {
    ...row,
    imagePaths: JSON.parse(row.imagePaths) as string[],
    rcAvailable: nullableFlag(row.rcAvailable),
    insuranceAvailable: nullableFlag(row.insuranceAvailable),
    serviceRecordAvailable: nullableFlag(row.serviceRecordAvailable),
  };
}

export async function listingDetail(db: D1Database, id: string, sellerId?: string): Promise<ListingDetail> {
  const { evidenceVersion: _version, ...listing } = await readListing(db, id, sellerId);
  const admin = sellerId === undefined;
  const history = await db.prepare(`
    SELECT e.id, e.from_status AS fromStatus, e.to_status AS status, e.reason, e.created_at AS createdAt
    ${admin ? ', r.private_note AS privateNote, actor.display_name AS actorName' : ''}
    FROM listing_status_events AS e
    ${admin ? 'LEFT JOIN listing_reviews AS r ON r.status_event_id = e.id LEFT JOIN users AS actor ON actor.id = e.actor_user_id' : ''}
    WHERE e.listing_id = ?
    ORDER BY e.created_at DESC, e.rowid DESC LIMIT 20
  `).bind(id).all<ListingEvent>();
  return { ...listing, history: history.results };
}

export function listingId(value: string) {
  if (!/^[a-z0-9-]{1,100}$/.test(value)) throw new AuthError(404, 'LISTING_NOT_FOUND', 'Listing not found.');
  return value;
}

export async function listingPage(context: AuthContext, sellerId?: string): Promise<ListingPage> {
  const size = context.req.query('limit');
  if (size !== undefined && (!/^\d{1,2}$/.test(size) || Number(size) < 1 || Number(size) > MAX_PAGE_SIZE)) {
    throw new AuthError(400, 'INVALID_PAGE', `Choose a page size between 1 and ${MAX_PAGE_SIZE}.`);
  }
  const limit = size === undefined ? DEFAULT_PAGE_SIZE : Number(size);
  const cursor = context.req.query('cursor');
  const status = context.req.query('status');
  const filters: string[] = [];
  const params: (string | number)[] = [];
  if (sellerId !== undefined) {
    filters.push('l.seller_user_id = ?');
    params.push(sellerId);
    if (status !== undefined) {
      if (!LISTING_STATUSES.includes(status as ListingStatus)) throw new AuthError(400, 'INVALID_FILTER', 'Choose a valid listing status.');
      filters.push('l.status = ?');
      params.push(status);
    }
  } else {
    filters.push("l.status = 'pending_review'");
  }
  if (cursor !== undefined) {
    const [date, id, extra] = cursor.split('|');
    if (extra !== undefined || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(date)
      || !id || !/^[a-z0-9-]{1,100}$/.test(id)) {
      throw new AuthError(400, 'INVALID_PAGE', 'This page link is invalid.');
    }
    filters.push('(l.updated_at, l.id) < (?, ?)');
    params.push(date, id);
  }
  const { results } = await context.env.DB.prepare(`
    SELECT l.id, l.slug, l.title, l.make, l.model, l.city, l.asking_price_paise AS askingPricePaise, l.status,
           l.revision, l.updated_at AS updatedAt, u.display_name AS sellerName,
           (SELECT image_path FROM listing_media WHERE listing_id = l.id ORDER BY sort_order LIMIT 1) AS imagePath
    FROM listings AS l JOIN users AS u ON u.id = l.seller_user_id
    WHERE ${filters.join(' AND ')} ORDER BY l.updated_at DESC, l.id DESC LIMIT ?
  `).bind(...params, limit + 1).all<ListingSummary>();
  const hasMore = results.length > limit;
  const items = results.slice(0, limit);
  const last = items.at(-1);
  return { items, hasMore, nextCursor: hasMore && last ? `${last.updatedAt}|${last.id}` : null };
}
