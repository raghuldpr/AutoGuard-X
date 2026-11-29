import { bodyLimit } from 'hono/body-limit';
import type { Hono } from 'hono/tiny';
import { API_BASE } from '../../shared/contracts';
import { ACTIVITY_NOTE_MAX, type Offer, type TestDrive, type TransactionRole } from '../../shared/transactions';
import { type AuthContext, jsonObject, requireOrigin } from '../auth/security';
import { readSession, requireRole } from '../auth/sessions';
import type { WorkerEnv } from '../env';
import { listingId } from '../listings/reads';
import { boundedText, conflict, invalid, key, keys, missing, pack, pageQuery, role, timePattern, unavailableListing } from './common';

const postBody = bodyLimit({ maxSize: 4096 });
const active = "EXISTS (SELECT 1 FROM listings WHERE id = a.listing_id AND status='published')";
const activity = `a.id, a.listing_title AS listingTitle, a.created_at AS createdAt, a.revision,
   CASE WHEN l.status='published' THEN l.slug END AS listingSlug`;
const offerFields = `${activity}, a.expires_at AS expiresAt, a.amount_paise AS amountPaise, a.message,
   CASE WHEN a.status='pending' AND a.expires_at <= ? THEN 'expired' ELSE a.status END AS status,
   (SELECT status FROM mock_payments WHERE offer_id=a.id ORDER BY (status='succeeded') DESC, created_at DESC, id DESC LIMIT 1) AS paymentStatus`;
const driveFields = `${activity}, a.requested_slot_start AS requestedStart, a.requested_slot_end AS requestedEnd, a.buyer_note AS buyerNote,
   a.proposed_slot_start AS proposedStart, a.proposed_slot_end AS proposedEnd,
   CASE WHEN a.status IN ('requested','reschedule_proposed') AND coalesce(a.proposed_slot_start,a.requested_slot_start) <= ?
     THEN 'expired' ELSE a.status END AS status`;

function version(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) invalid('A valid revision is required.');
  return value;
}
function slot(start: unknown, end: unknown) {
  if (typeof start !== 'string' || typeof end !== 'string' || !timePattern.test(start) || !timePattern.test(end)) invalid('Enter a start and end time.');
  const first = Date.parse(start), last = Date.parse(end), now = Date.now();
  if (!Number.isFinite(first) || !Number.isFinite(last) || new Date(first).toISOString() !== start || new Date(last).toISOString() !== end
    || first <= now || first > now + 90 * 86400000 || last - first < 900000 || last - first > 10800000) {
    invalid('Choose a future slot within 90 days lasting 15 minutes to 3 hours.');
  }
  return [start, end] as const;
}

function optionalNote(value: unknown) {
  return value === undefined || value === null || (typeof value === 'string' && !value.trim())
    ? null : boundedText(value, ACTIVITY_NOTE_MAX);
}

const previousDrive = `SELECT id, listing_id AS listingId, requested_slot_start AS start,
  requested_slot_end AS end, buyer_note AS note FROM test_drive_requests WHERE idempotency_key=? AND buyer_user_id=?`;
type PreviousDrive = { id: string; listingId: string; start: string; end: string; note: string | null };

async function create(context: AuthContext, kind: 'offer' | 'drive') {
  requireOrigin(context);
  const buyer = await requireRole(context, 'buyer');
  const id = listingId(context.req.param('id') ?? '');
  const body = await jsonObject(context);
  const retry = key(body.idempotency_key);
  const db = context.env.DB;
  const now = new Date().toISOString(), recordId = crypto.randomUUID();
  let inserted: { id: string } | null;
  let previous: { id: string; listingId: string } | null;
  let identical: boolean;
  if (kind === 'offer') {
    keys(body, ['idempotency_key', 'amountPaise', 'message']);
    const message = optionalNote(body.message);
    const amount = body.amountPaise;
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 1 || amount > 999_999_999_999) invalid('Enter a positive offer in INR.');
    inserted = await db.prepare(`
      INSERT INTO offers (id,idempotency_key,listing_id,buyer_user_id,seller_user_id,listing_title,amount_paise,message,expires_at,created_at,updated_at)
      SELECT ?,?,id,?,seller_user_id,title,?,?,?,?,? FROM listings WHERE id=? AND status='published' AND seller_user_id<>?
      ON CONFLICT(idempotency_key) DO NOTHING RETURNING id
    `).bind(recordId, retry, buyer.id, amount, message, new Date(Date.now() + 7 * 86400000).toISOString(), now, now, id, buyer.id).first<{ id: string }>();
    if (inserted) return context.json(inserted, 201);
    const offer = await db.prepare('SELECT id, listing_id AS listingId, amount_paise AS amount, message FROM offers WHERE idempotency_key=? AND buyer_user_id=?')
      .bind(retry, buyer.id).first<{ id: string; listingId: string; amount: number; message: string | null }>();
    previous = offer;
    identical = offer?.amount === amount && offer.message === message;
  } else {
    keys(body, ['idempotency_key', 'start', 'end', 'buyerNote']);
    const note = optionalNote(body.buyerNote);
    // Replays remain safe after a slot has passed.
    const existing = await db.prepare(previousDrive).bind(retry, buyer.id).first<PreviousDrive>();
    if (existing) {
      if (existing.listingId !== id || existing.start !== body.start || existing.end !== body.end || existing.note !== note) conflict('This retry key was used for a different request.');
      return context.json({ id: existing.id, replayed: true });
    }
    const [start, end] = slot(body.start, body.end);
    inserted = await db.prepare(`
      INSERT INTO test_drive_requests (id,idempotency_key,listing_id,buyer_user_id,seller_user_id,listing_title,
        requested_slot_start,requested_slot_end,buyer_note,created_at,updated_at)
      SELECT ?,?,id,?,seller_user_id,title,?,?,?,?,? FROM listings WHERE id=? AND status='published' AND seller_user_id<>?
      ON CONFLICT(idempotency_key) DO NOTHING RETURNING id
    `).bind(recordId, retry, buyer.id, start, end, note, now, now, id, buyer.id).first<{ id: string }>();
    if (inserted) return context.json(inserted, 201);
    const drive = await db.prepare(previousDrive).bind(retry, buyer.id).first<PreviousDrive>();
    previous = drive;
    identical = drive?.start === start && drive.end === end && drive.note === note;
  }
  if (previous) {
    if (previous.listingId !== id || !identical) conflict('This retry key was used for a different request.');
    return context.json({ id: previous.id, replayed: true });
  }
  return unavailableListing(db, id, buyer.id);
}

async function list(context: AuthContext, kind: 'offer' | 'drive') {
  const side = role(context);
  const user = await requireRole(context, side);
  const page = pageQuery(context);
  const { results } = await context.env.DB.prepare(`
    SELECT ${kind === 'offer' ? offerFields : driveFields}, ? AS role
    FROM ${kind === 'offer' ? 'offers' : 'test_drive_requests'} AS a JOIN listings AS l ON l.id=a.listing_id
    WHERE a.${side}_user_id=? ${page.clause}
    ORDER BY a.created_at DESC, a.id DESC LIMIT ?
  `).bind(new Date().toISOString(), side, user.id, ...page.position, page.limit + 1).all<Offer | TestDrive>();
  return context.json(pack(results, page.limit));
}

async function actor(context: AuthContext, table: 'offers' | 'test_drive_requests', id: string) {
  const user = await readSession(context);
  const row = await context.env.DB.prepare(`SELECT buyer_user_id AS buyer, seller_user_id AS seller FROM ${table} WHERE id=?`)
    .bind(id).first<{ buyer: string; seller: string }>();
  const side: TransactionRole | undefined = row?.buyer === user.id && user.roles.includes('buyer') ? 'buyer'
    : row?.seller === user.id && user.roles.includes('seller') ? 'seller' : undefined;
  return side ? { side, user } : missing();
}

async function updateOffer(context: AuthContext) {
  requireOrigin(context);
  const id = listingId(context.req.param('id') ?? '');
  const { side, user } = await actor(context, 'offers', id);
  const body = await jsonObject(context);
  keys(body, ['action', 'revision']);
  const revision = version(body.revision);
  const action = body.action;
  const next = action === 'accept' && side === 'seller' ? 'accepted'
    : action === 'reject' && side === 'seller' ? 'rejected' : action === 'withdraw' && side === 'buyer' ? 'withdrawn' : null;
  if (!next) invalid('This offer action is unavailable in your workspace.');
  const now = new Date().toISOString();
  const accept = next === 'accepted' ? `AND ${active} AND NOT EXISTS (
    SELECT 1 FROM offers WHERE listing_id=a.listing_id AND status='accepted'
  )` : '';
  const result = await context.env.DB.prepare(`
    UPDATE offers AS a SET status=?,revision=revision+1,updated_at=?
    WHERE id=? AND revision=? AND ${side}_user_id=? AND status='pending' AND expires_at>? ${accept} RETURNING id
  `).bind(next, now, id, revision, user.id, now).first<{ id: string }>();
  if (!result) conflict('The offer changed, expired, or another offer was accepted. Refresh and try again.');
  return context.json({ id, status: next });
}

async function updateDrive(context: AuthContext) {
  requireOrigin(context);
  const id = listingId(context.req.param('id') ?? '');
  const { side, user } = await actor(context, 'test_drive_requests', id);
  const body = await jsonObject(context);
  const action = body.action;
  keys(body, action === 'propose' ? ['action', 'revision', 'start', 'end'] : ['action', 'revision']);
  const revision = version(body.revision);
  const now = new Date().toISOString();
  const propose = side === 'seller' && action === 'propose';
  const choices: Record<string, [string, string]> = {
    'seller:accept': ['accepted', "a.status='requested' AND a.requested_slot_start>?"],
    'buyer:accept': ['accepted', "a.status='reschedule_proposed' AND a.proposed_slot_start>?"],
    'seller:propose': ['reschedule_proposed', "a.status IN ('requested','reschedule_proposed') AND coalesce(a.proposed_slot_start,a.requested_slot_start)>?"],
    'seller:decline': ['declined', "a.status IN ('requested','reschedule_proposed') AND coalesce(a.proposed_slot_start,a.requested_slot_start)>?"],
    'buyer:decline': ['declined', "a.status='reschedule_proposed' AND a.proposed_slot_start>?"],
    'buyer:cancel': ['cancelled', "a.status IN ('requested','reschedule_proposed','accepted') AND coalesce(a.proposed_slot_start,a.requested_slot_start)>?"],
    'seller:cancel': ['cancelled', "a.status='accepted' AND coalesce(a.proposed_slot_start,a.requested_slot_start)>?"],
    'seller:complete': ['completed', "a.status='accepted' AND coalesce(a.proposed_slot_end,a.requested_slot_end)<=?"],
  };
  const choice = typeof action === 'string' && Object.hasOwn(choices, `${side}:${action}`) ? choices[`${side}:${action}`] : null;
  if (!choice) invalid('This test-drive action is unavailable in your workspace.');
  const [next, condition] = choice;
  const extra = propose ? slot(body.start, body.end) : [];
  const result = await context.env.DB.prepare(`
    UPDATE test_drive_requests AS a SET status=?, revision=revision+1, updated_at=?
      ${propose ? ', proposed_slot_start=?, proposed_slot_end=?' : ''}
    WHERE a.id=? AND a.revision=? AND a.${side}_user_id=? AND ${condition}
      ${propose || next === 'accepted' ? `AND ${active}` : ''} RETURNING id
  `).bind(next, now, ...extra, id, revision, user.id, now).first<{ id: string }>();
  if (!result) conflict('This test-drive request has changed or the slot is unavailable.');
  return context.json({ id, status: next });
}

export function registerActivityRoutes(app: Hono<WorkerEnv>) {
  app.post(`${API_BASE}/listings/:id/test-drive-requests`, postBody, (context) => create(context, 'drive'));
  app.post(`${API_BASE}/listings/:id/offers`, postBody, (context) => create(context, 'offer'));
  app.get(`${API_BASE}/test-drive-requests`, (context) => list(context, 'drive'));
  app.get(`${API_BASE}/offers`, (context) => list(context, 'offer'));
  app.get(`${API_BASE}/offers/:id`, async (context) => {
    const id = listingId(context.req.param('id'));
    const { side, user } = await actor(context, 'offers', id);
    const row = await context.env.DB.prepare(`
      SELECT ${offerFields}, ? AS role FROM offers a JOIN listings l ON l.id=a.listing_id
      WHERE a.id=? AND a.${side}_user_id=?
    `).bind(new Date().toISOString(), side, id, user.id).first<Offer>();
    return context.json(row ?? missing());
  });
  app.patch(`${API_BASE}/offers/:id`, postBody, updateOffer);
  app.patch(`${API_BASE}/test-drive-requests/:id`, postBody, updateDrive);
}
