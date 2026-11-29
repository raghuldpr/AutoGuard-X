import type { Hono } from 'hono/tiny';
import { API_BASE, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '../../shared/contracts';
import { FUEL_TYPES, TRANSMISSIONS } from '../../shared/listings';
import {
  MARKETPLACE_FILTERS, MARKETPLACE_SORTS, type MarketplacePage, type MarketplaceSort, type MarketplaceVehicle,
  type PublicListingDetail,
} from '../../shared/marketplace';
import { AuthError, type AuthContext } from '../auth/security';
import type { WorkerEnv } from '../env';
import { listingId } from './reads';

const path = `${API_BASE}/listings`;
const sorting = {
  latest: { column: 'published_at', direction: 'DESC', comparison: '<' },
  'price-asc': { column: 'asking_price_paise', direction: 'ASC', comparison: '>' },
  'price-desc': { column: 'asking_price_paise', direction: 'DESC', comparison: '<' },
} as const;
const queryKeys = new Set<string>([...MARKETPLACE_FILTERS, 'sort', 'cursor', 'limit']);
const dateKey = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const idKey = /^[a-z0-9-]{1,100}$/;

function invalid(message: string): never {
  throw new AuthError(400, 'INVALID_MARKETPLACE_QUERY', message);
}

function text(params: URLSearchParams, key: string, max: number) {
  const input = params.get(key);
  if (input === null) return null;
  if (input.length > max || /[\u0000-\u001f\u007f]/.test(input)) invalid(`The ${key} filter is invalid.`);
  return input.trim() || null;
}

function whole(input: string, min: number, max: number, message: string) {
  const number = Number(input);
  if (!/^\d{1,12}$/.test(input) || !Number.isSafeInteger(number) || number < min || number > max) invalid(message);
  return number;
}

async function marketplaceRead<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch {
    throw new AuthError(503, 'MARKETPLACE_UNAVAILABLE', 'Marketplace temporarily unavailable. Try again.');
  }
}

async function browse(context: AuthContext) {
  const params = new URL(context.req.url).searchParams;
  const seen = new Set<string>();
  for (const key of params.keys()) {
    if (!queryKeys.has(key) || seen.has(key)) invalid('Use only supported filters, once each.');
    seen.add(key);
  }
  const sort = params.get('sort') ?? 'latest';
  if (!MARKETPLACE_SORTS.includes(sort as MarketplaceSort)) invalid('Choose a supported sort order.');
  const { column, direction, comparison } = sorting[sort as MarketplaceSort];
  const size = params.get('limit');
  const limit = size === null ? DEFAULT_PAGE_SIZE : whole(size, 1, MAX_PAGE_SIZE, `Choose a page size between 1 and ${MAX_PAGE_SIZE}.`);
  const filters = ["status = 'published'"];
  const values: (number | string)[] = [];

  const q = text(params, 'q', 120);
  const words = q?.split(/\s+/) ?? [];
  if (words.length > 8) invalid('Search with up to eight words.');
  for (const word of words) {
    filters.push("instr(lower(title || ' ' || make || ' ' || model || ' ' || coalesce(variant, '') || ' ' || city), lower(?)) > 0");
    values.push(word);
  }
  // A catalog pair narrows candidates before sorting. SQLite can otherwise prefer the feed index for its ordering.
  const hasCatalogPair = Boolean(params.get('make')?.trim() && params.get('model')?.trim());
  for (const key of ['make', 'model', 'city'] as const) {
    const match = text(params, key, key === 'city' ? 100 : 80);
    if (match) {
      filters.push(`${key} = ? COLLATE NOCASE`);
      values.push(match);
    }
  }
  const year = params.get('year');
  if (year !== null) {
    filters.push('manufacture_year = ?');
    values.push(whole(year, 1900, new Date().getUTCFullYear() + 1, 'Enter a valid manufacture year.'));
  }
  for (const [key, field, allowed] of [['fuel', 'fuel_type', FUEL_TYPES], ['transmission', 'transmission', TRANSMISSIONS]] as const) {
    const choice = params.get(key);
    if (choice === null) continue;
    if (!allowed.some((value) => value === choice)) invalid(`Choose a supported ${key}.`);
    filters.push(`${field} = ?`);
    values.push(choice);
  }
  const min = params.get('minPricePaise');
  const max = params.get('maxPricePaise');
  const lower = min === null ? null : whole(min, 0, 999_999_999_999, 'Enter a valid minimum price.');
  const upper = max === null ? null : whole(max, 0, 999_999_999_999, 'Enter a valid maximum price.');
  if (lower !== null && upper !== null && lower > upper) invalid('The minimum price must be at or below the maximum.');
  if (lower !== null) { filters.push('asking_price_paise >= ?'); values.push(lower); }
  if (upper !== null) { filters.push('asking_price_paise <= ?'); values.push(upper); }
  const cursor = params.get('cursor');
  if (cursor !== null) {
    if (cursor.length > 160) invalid('This page link is invalid.');
    const [cursorSort, primary, id, extra] = cursor.split('|');
    if (cursorSort !== sort || extra !== undefined || !primary || !id || !idKey.test(id)) invalid('This page link is invalid.');
    if (sort === 'latest' && !dateKey.test(primary)) invalid('This page link is invalid.');
    const key = sort === 'latest' ? primary : whole(primary, 1, Number.MAX_SAFE_INTEGER, 'This page link is invalid.');
    filters.push(`(${column}, id) ${comparison} (?, ?)`);
    values.push(key, id);
  }

  const { results } = await marketplaceRead(() => context.env.DB.prepare(`
    WITH page AS (
      SELECT id, slug, title, manufacture_year, odometer_km, fuel_type, transmission, city, asking_price_paise, published_at
      FROM listings ${hasCatalogPair ? 'INDEXED BY listings_status_make_model' : ''}
      WHERE ${filters.join(' AND ')}
      ORDER BY ${column} ${direction}, id ${direction} LIMIT ?
    )
    SELECT id, slug, title, manufacture_year AS year, odometer_km AS odometerKm,
           fuel_type AS fuel, transmission, city, asking_price_paise AS pricePaise, published_at AS publishedAt,
           (SELECT image_path FROM listing_media WHERE listing_id = page.id ORDER BY sort_order LIMIT 1) AS image
    FROM page ORDER BY ${column} ${direction}, id ${direction}
  `).bind(...values, limit + 1).all<MarketplaceVehicle>());
  const hasMore = results.length > limit;
  const items = results.slice(0, limit);
  const last = items.at(-1);
  const nextCursor = hasMore && last ? `${sort}|${sort === 'latest' ? last.publishedAt : last.pricePaise}|${last.id}` : null;
  return context.json<MarketplacePage>({ items, hasMore, nextCursor });
}

export type PublicDetailRow = Omit<PublicListingDetail, 'seller' | 'imagePaths' | 'rcAvailable' | 'insuranceAvailable' | 'serviceRecordAvailable'> & {
  sellerType: PublicListingDetail['seller']['type'];
  businessName: string | null;
  images: string;
  rc: number | null;
  insurance: number | null;
  serviceRecord: number | null;
};

export const publicDetailSelect = `
    SELECT l.id, l.slug, l.title, l.make, l.model, l.variant, l.city, l.state_code AS stateCode,
           l.manufacture_year AS manufactureYear, l.registration_year AS registrationYear, l.fuel_type AS fuelType,
           l.transmission, l.odometer_km AS odometerKm, l.owner_count AS ownerCount, l.asking_price_paise AS askingPricePaise,
           l.published_at AS publishedAt, l.description, l.condition_claim AS conditionClaim,
           l.rc_available AS rc, l.insurance_available AS insurance, l.service_record_available AS serviceRecord,
           p.seller_type AS sellerType, p.business_name AS businessName,
           (SELECT json_group_array(image_path ORDER BY sort_order) FROM listing_media WHERE listing_id = l.id) AS images
    FROM listings AS l JOIN seller_profiles AS p ON p.user_id = l.seller_user_id
`;

export function publicListingDto(row: PublicDetailRow): PublicListingDetail {
  const { sellerType, businessName, images, rc, insurance, serviceRecord, ...listing } = row;
  const flag = (value: number | null) => value === null ? null : value === 1;
  return {
    ...listing,
    seller: { type: sellerType, businessName, verification: 'unverified' },
    imagePaths: JSON.parse(images) as string[],
    rcAvailable: flag(rc), insuranceAvailable: flag(insurance), serviceRecordAvailable: flag(serviceRecord),
  };
}

async function detail(context: AuthContext, by: 'slug' | 'id', value: string) {
  const row = await marketplaceRead(() => context.env.DB.prepare(`
    ${publicDetailSelect} WHERE l.${by} = ? AND l.status = 'published'
  `).bind(value).first<PublicDetailRow>());
  if (!row) throw new AuthError(404, 'LISTING_NOT_FOUND', 'This listing is unavailable.');
  return context.json(publicListingDto(row));
}

export function registerMarketplaceRoutes(app: Hono<WorkerEnv>) {
  app.get(path, browse);
  app.get(`${path}/by-slug/:slug`, (context) => {
    const slug = context.req.param('slug');
    if (!/^[a-z0-9-]{1,160}$/.test(slug)) throw new AuthError(404, 'LISTING_NOT_FOUND', 'This listing is unavailable.');
    return detail(context, 'slug', slug);
  });
  app.get(`${path}/:id`, (context) => detail(context, 'id', listingId(context.req.param('id'))));
}
