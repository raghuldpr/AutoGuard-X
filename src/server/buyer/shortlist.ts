import type { Hono } from 'hono/tiny';
import { API_BASE, DEFAULT_PAGE_SIZE, MAX_COMPARE_ITEMS, MAX_PAGE_SIZE } from '../../shared/contracts';
import type { Comparison, SavedPage, SavedRecord } from '../../shared/buyerTools';
import type { MarketplaceVehicle } from '../../shared/marketplace';
import { AuthError, type AuthContext, requireOrigin } from '../auth/security';
import { requireRole } from '../auth/sessions';
import type { WorkerEnv } from '../env';
import { publicDetailSelect, publicListingDto, type PublicDetailRow } from '../listings/marketplace';
import { listingId } from '../listings/reads';

const idsPattern = /^[a-z0-9-]{1,100}$/;
const datesPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function selectedIds(context: AuthContext, max: number) {
  const ids = context.req.query('ids')?.split(',') ?? [];
  if (ids.length < 1 || ids.length > max || new Set(ids).size !== ids.length || !ids.every((id) => idsPattern.test(id))) {
    throw new AuthError(400, 'INVALID_SELECTION', `Choose up to ${max} distinct listings.`);
  }
  return ids;
}

async function savedPage(context: AuthContext) {
  const buyer = await requireRole(context, 'buyer');
  const size = context.req.query('limit');
  const limit = size === undefined ? DEFAULT_PAGE_SIZE : Number(size);
  if (size !== undefined && (!/^\d{1,2}$/.test(size) || limit < 1 || limit > MAX_PAGE_SIZE)) {
    throw new AuthError(400, 'INVALID_PAGE', `Choose a page size between 1 and ${MAX_PAGE_SIZE}.`);
  }
  const cursor = context.req.query('cursor');
  let position: string[] = [];
  if (cursor !== undefined) {
    const [date, id, extra] = cursor.split('|');
    if (extra !== undefined || !datesPattern.test(date) || !id || !idsPattern.test(id)) {
      throw new AuthError(400, 'INVALID_PAGE', 'This page link is invalid.');
    }
    position = [date, id];
  }
  const { results } = await context.env.DB.prepare(`
    WITH page AS (
      SELECT id, listing_id, created_at FROM saved_listings WHERE buyer_user_id = ?
        ${cursor ? 'AND (created_at, id) < (?, ?)' : ''}
      ORDER BY created_at DESC, id DESC LIMIT ?
    )
    SELECT page.id AS savedId, page.created_at AS savedAt,
      l.id, l.slug, l.title, l.manufacture_year AS year, l.odometer_km AS odometerKm,
      l.fuel_type AS fuel, l.transmission, l.city, l.asking_price_paise AS pricePaise, l.published_at AS publishedAt,
      (SELECT image_path FROM listing_media WHERE listing_id = l.id ORDER BY sort_order LIMIT 1) AS image
    FROM page LEFT JOIN listings AS l ON l.id = page.listing_id AND l.status = 'published'
    ORDER BY page.created_at DESC, page.id DESC
  `).bind(buyer.id, ...position, limit + 1).all<MarketplaceVehicle & { savedId: string; savedAt: string }>();
  const items = results.slice(0, limit);
  const tail = items.at(-1);
  return context.json<SavedPage>({
    items: items.map(({ savedId, savedAt: _time, ...listing }) => ({ id: savedId, listing: listing.id ? listing : null })),
    nextCursor: results.length > limit && tail ? `${tail.savedAt}|${tail.savedId}` : null,
  });
}

export function registerShortlistRoutes(app: Hono<WorkerEnv>) {
  const saved = `${API_BASE}/saved-listings`;
  const listings = `${API_BASE}/listings`;
  app.get(saved, savedPage);
  app.get(`${saved}/status`, async (context) => {
    const buyer = await requireRole(context, 'buyer');
    const ids = selectedIds(context, MAX_PAGE_SIZE);
    const { results } = await context.env.DB.prepare(`
      SELECT s.id, s.listing_id AS listingId FROM saved_listings AS s
      JOIN listings AS l ON l.id = s.listing_id AND l.status = 'published'
      WHERE s.buyer_user_id = ? AND s.listing_id IN (SELECT value FROM json_each(?))
    `).bind(buyer.id, JSON.stringify(ids)).all<SavedRecord>();
    return context.json({ items: results });
  });
  app.post(`${listings}/:id/save`, async (context) => {
    requireOrigin(context);
    const buyer = await requireRole(context, 'buyer');
    const id = listingId(context.req.param('id'));
    const db = context.env.DB;
    const row = await db.prepare(`
      INSERT INTO saved_listings (id, buyer_user_id, listing_id, created_at)
      SELECT ?, ?, id, ? FROM listings WHERE id = ? AND status = 'published'
      ON CONFLICT (buyer_user_id, listing_id) DO NOTHING
      RETURNING id, listing_id AS listingId
    `).bind(crypto.randomUUID(), buyer.id, new Date().toISOString(), id).first<SavedRecord>();
    if (row) return context.json(row, 201);
    const existing = await db.prepare(`
      SELECT s.id, s.listing_id AS listingId FROM saved_listings AS s JOIN listings AS l ON l.id=s.listing_id
      WHERE s.buyer_user_id = ? AND s.listing_id = ? AND l.status = 'published'
    `).bind(buyer.id, id).first<SavedRecord>();
    if (!existing) throw new AuthError(404, 'LISTING_NOT_FOUND', 'This listing is unavailable.');
    return context.json(existing);
  });
  app.delete(`${saved}/:id`, async (context) => {
    requireOrigin(context);
    const buyer = await requireRole(context, 'buyer');
    const id = listingId(context.req.param('id'));
    await context.env.DB.prepare('DELETE FROM saved_listings WHERE id = ? AND buyer_user_id = ?').bind(id, buyer.id).run();
    return context.json({ removed: true });
  });
  app.get(`${listings}/compare`, async (context) => {
    await requireRole(context, 'buyer');
    const ids = selectedIds(context, MAX_COMPARE_ITEMS);
    const { results } = await context.env.DB.prepare(`
      ${publicDetailSelect} WHERE l.id IN (SELECT value FROM json_each(?)) AND l.status = 'published'
    `).bind(JSON.stringify(ids)).all<PublicDetailRow>();
    const byId = new Map(results.map((row) => [row.id, publicListingDto(row)]));
    return context.json<Comparison>({ items: ids.map((id) => ({ id, listing: byId.get(id) ?? null })) });
  });
}
