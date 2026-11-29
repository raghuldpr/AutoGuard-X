import { bodyLimit } from 'hono/body-limit';
import type { Hono } from 'hono/tiny';
import { API_BASE, type ListingStatus } from '../../shared/contracts';
import {
  EDITABLE_STATUSES, REVIEW_DECISIONS, SELLER_ACTIONS, SELLER_TRANSITIONS,
  type ListingFields, type ListingMutation, type ReviewDecision, type SellerAction,
} from '../../shared/listings';
import { AuthError, type AuthContext, jsonObject, requireOrigin } from '../auth/security';
import { requireRole } from '../auth/sessions';
import type { WorkerEnv } from '../env';
import { assertComplete, cleanFields, fieldBindings, listingColumns, listingKeys } from './fields';
import { listingDetail, listingId, listingPage, readListing } from './reads';
import { generateEvidence } from '../buyer/evidence';

const sellerPath = `${API_BASE}/seller/listings`;
const adminPath = `${API_BASE}/admin/listings`;
const maxListingBody = 24 * 1024;
const listingBody = bodyLimit({ maxSize: maxListingBody, onError: () => {
  throw new AuthError(413, 'BODY_TOO_LARGE', 'This request is too large.');
} });

function revisionNumber(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new AuthError(400, 'REVISION_REQUIRED', 'A valid listing revision is required.');
  }
  return value;
}

function changed(): never {
  throw new AuthError(409, 'LISTING_CHANGED', 'This listing has changed. Refresh it before trying again.');
}

function photoInsert(db: D1Database, id: string, images: string[], guard?: { sellerId: string; revision: number; status: ListingStatus }) {
  return db.prepare(`
    INSERT INTO listing_media (listing_id, sort_order, image_path)
    SELECT ?, images.key, images.value FROM json_each(?) AS images
    ${guard ? 'WHERE EXISTS (SELECT 1 FROM listings WHERE id = ? AND seller_user_id = ? AND revision = ? AND status = ?)' : ''}
  `).bind(id, JSON.stringify(images), ...(guard ? [id, guard.sellerId, guard.revision, guard.status] : []));
}

async function createDraft(context: AuthContext) {
  requireOrigin(context);
  const seller = await requireRole(context, 'seller');
  const { draftKey, ...input } = await jsonObject(context, maxListingBody);
  if (draftKey !== undefined && (typeof draftKey !== 'string' || !/^[a-f0-9-]{36}$/i.test(draftKey))) {
    throw new AuthError(400, 'INVALID_INPUT', 'The draft key is invalid.');
  }
  const fields = cleanFields(input);
  const id = draftKey
    ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${seller.id}:${draftKey}`))))
      .slice(0, 16).map((byte) => byte.toString(16).padStart(2, '0')).join('')
    : crypto.randomUUID();
  const label = fields.title?.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'vehicle';
  const now = new Date().toISOString();
  const db = context.env.DB;
  const cols = listingKeys.map((key) => listingColumns[key]);
  const values = fieldBindings(fields);
  try {
    await db.batch([
      db.prepare(`
        INSERT INTO listings (id, slug, seller_user_id, created_at, updated_at, ${cols.join(', ')})
        VALUES (?, ?, ?, ?, ?, ${values.map(() => '?').join(', ')})
      `).bind(id, `${label}-${id}`, seller.id, now, now, ...values),
      ...(fields.imagePaths.length ? [photoInsert(db, id, fields.imagePaths)] : []),
      db.prepare(`
        INSERT INTO listing_status_events (id, listing_id, actor_user_id, to_status, created_at)
        VALUES (?, ?, ?, 'draft', ?)
      `).bind(crypto.randomUUID(), id, seller.id, now),
      db.prepare(`
        INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, request_id, metadata_json, created_at)
        VALUES (?, ?, 'status_change', 'listing', ?, ?, json_object('to', 'draft'), ?)
      `).bind(crypto.randomUUID(), seller.id, id, context.var.requestId, now),
    ]);
  } catch (error) {
    if (!draftKey || !(error instanceof Error) || !error.message.includes('UNIQUE constraint failed: listings.')) throw error;
    const existing = await readListing(db, id, seller.id);
    return context.json<ListingMutation>({ id, revision: existing.revision, status: existing.status, replayed: true });
  }
  return context.json<ListingMutation>({ id, revision: 1, status: 'draft' }, 201);
}

async function editDraft(context: AuthContext) {
  requireOrigin(context);
  const seller = await requireRole(context, 'seller');
  const { revision, ...input } = await jsonObject(context, maxListingBody);
  const expected = revisionNumber(revision);
  const id = listingId(context.req.param('id') ?? '');
  const db = context.env.DB;
  const existing = await readListing(db, id, seller.id);
  if (existing.revision !== expected || !EDITABLE_STATUSES.includes(existing.status)) changed();
  const fields = cleanFields(input, existing);
  if (existing.status !== 'draft') assertComplete(fields);
  const photosChanged = JSON.stringify(existing.imagePaths) !== JSON.stringify(fields.imagePaths);
  const newValues = fieldBindings(fields);
  const previousValues = fieldBindings(existing);
  const evidenceChanged = photosChanged || newValues.some((value, index) => value !== previousValues[index]);
  const update = db.prepare(`
    UPDATE listings SET ${listingKeys.map((key) => `${listingColumns[key]} = ?`).join(', ')},
      revision = revision + 1, evidence_version = evidence_version + ?, updated_at = ?
    WHERE id = ? AND seller_user_id = ? AND revision = ? AND status = ?
  `).bind(...newValues, Number(evidenceChanged), new Date().toISOString(), id, seller.id, expected, existing.status);
  const results = await db.batch([
    ...(photosChanged ? [
      db.prepare(`
        DELETE FROM listing_media WHERE listing_id = ? AND EXISTS (
          SELECT 1 FROM listings WHERE id = ? AND seller_user_id = ? AND revision = ? AND status = ?
        )
      `).bind(id, id, seller.id, expected, existing.status),
      ...(fields.imagePaths.length ? [photoInsert(db, id, fields.imagePaths, { sellerId: seller.id, revision: expected, status: existing.status })] : []),
    ] : []),
    update,
  ]);
  if (!results.at(-1)?.meta.changes) changed();
  return context.json<ListingMutation>({ id, revision: expected + 1, status: existing.status });
}

async function transition(context: AuthContext, input: {
  id: string; actor: string; revision: number; from: ListingStatus; to: ListingStatus; sellerId?: string;
  review?: { decision: ReviewDecision; reason: string; privateNote: string | null };
}) {
  const { id, actor, revision, from, to, sellerId, review } = input;
  const eventId = crypto.randomUUID();
  const now = new Date().toISOString();
  const db = context.env.DB;
  const results = await db.batch([
    db.prepare(`
      INSERT INTO listing_status_events (id, listing_id, actor_user_id, from_status, to_status, reason, created_at)
      SELECT ?, id, ?, status, ?, ?, ? FROM listings
      WHERE id = ? AND revision = ? AND status = ? ${sellerId ? 'AND seller_user_id = ?' : ''}
    `).bind(eventId, actor, to, review?.reason ?? null, now, id, revision, from, ...(sellerId ? [sellerId] : [])),
    db.prepare(`
      UPDATE listings SET status = ?, revision = revision + 1, updated_at = ?,
        published_at = CASE WHEN ? = 'published' THEN ? ELSE published_at END,
        sold_at = CASE WHEN ? = 'sold' THEN ? ELSE sold_at END,
        archived_at = CASE WHEN ? = 'archived' THEN ? ELSE archived_at END
      WHERE id = ? AND EXISTS (SELECT 1 FROM listing_status_events WHERE id = ?)
    `).bind(to, now, to, now, to, now, to, now, id, eventId),
    ...(review ? [db.prepare(`
      INSERT INTO listing_reviews (id, listing_id, reviewer_user_id, status_event_id, decision, public_reason, private_note, created_at)
      SELECT ?, listing_id, ?, id, ?, ?, ?, ? FROM listing_status_events WHERE id = ?
    `).bind(crypto.randomUUID(), actor, review.decision, review.reason, review.privateNote, now, eventId)] : []),
    db.prepare(`
      INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, request_id, metadata_json, created_at)
      SELECT ?, ?, ?, 'listing', listing_id, ?,
        json_object('eventId', id, 'from', from_status, 'to', to_status), ?
      FROM listing_status_events WHERE id = ?
    `).bind(crypto.randomUUID(), actor, review ? 'moderation' : 'status_change', context.var.requestId, now, eventId),
  ]);
  if (!results[0]?.meta.changes) {
    if (!sellerId) await readListing(db, id);
    changed();
  }
  return context.json<ListingMutation>({ id, revision: revision + 1, status: to });
}

async function changeSellerStatus(context: AuthContext, submit: boolean) {
  requireOrigin(context);
  const seller = await requireRole(context, 'seller');
  const id = listingId(context.req.param('id') ?? '');
  const { revision: rawRevision, ...input } = await jsonObject(context);
  const revision = revisionNumber(rawRevision);
  const existing = await readListing(context.env.DB, id, seller.id);
  if (existing.revision !== revision) changed();
  let to: ListingStatus;
  if (submit) {
    if (Object.keys(input).length) throw new AuthError(400, 'INVALID_INPUT', 'Save listing changes before submitting.');
    if (!EDITABLE_STATUSES.includes(existing.status)) changed();
    assertComplete(existing);
    to = 'pending_review';
  } else {
    const action = SELLER_ACTIONS.find((value) => value === input.action);
    if (!action || Object.keys(input).length !== 1) throw new AuthError(400, 'INVALID_INPUT', 'Choose a valid listing action.');
    if (!SELLER_TRANSITIONS[action].from.includes(existing.status)) changed();
    to = SELLER_TRANSITIONS[action].to;
  }
  const result = await transition(context, { id, actor: seller.id, sellerId: seller.id, revision, from: existing.status, to });
  if (submit) {
    try {
      await generateEvidence(context.env.DB, existing, seller.id);
    } catch {
      console.error({ requestId: context.var.requestId, errorType: 'EvidenceGenerationFailed' });
    }
  }
  return result;
}

async function reviewListing(context: AuthContext) {
  requireOrigin(context);
  const admin = await requireRole(context, 'admin');
  const id = listingId(context.req.param('id') ?? '');
  const input = await jsonObject(context);
  const revision = revisionNumber(input.revision);
  const decision = REVIEW_DECISIONS.find((value) => value === input.decision);
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  const privateNote = typeof input.privateNote === 'string' ? input.privateNote.trim() || null : null;
  if (!decision || Object.keys(input).some((key) => !['revision', 'decision', 'reason', 'privateNote'].includes(key))) {
    throw new AuthError(400, 'INVALID_INPUT', 'Choose approve, request changes, or reject.');
  }
  if (!reason || reason.length > 1000) throw new AuthError(422, 'REASON_REQUIRED', 'Enter a reason of up to 1,000 characters.', { reason: 'A seller-visible reason is required.' });
  if ((input.privateNote != null && typeof input.privateNote !== 'string') || (privateNote?.length ?? 0) > 1000) {
    throw new AuthError(422, 'INVALID_INPUT', 'Enter a private note of up to 1,000 characters.');
  }
  return transition(context, {
    id, actor: admin.id, revision, from: 'pending_review', to: decision, review: { decision, reason, privateNote },
  });
}

export function registerListingRoutes(app: Hono<WorkerEnv>) {
  app.get(sellerPath, async (context) => {
    const seller = await requireRole(context, 'seller');
    return context.json(await listingPage(context, seller.id));
  });
  app.get(`${sellerPath}/:id`, async (context) => {
    const seller = await requireRole(context, 'seller');
    return context.json(await listingDetail(context.env.DB, listingId(context.req.param('id')), seller.id));
  });
  app.post(sellerPath, listingBody, createDraft);
  app.patch(`${sellerPath}/:id`, listingBody, editDraft);
  app.post(`${sellerPath}/:id/submit`, listingBody, (context) => changeSellerStatus(context, true));
  app.post(`${sellerPath}/:id/status`, listingBody, (context) => changeSellerStatus(context, false));
  app.get(`${adminPath}/review-queue`, async (context) => {
    await requireRole(context, 'admin');
    return context.json(await listingPage(context));
  });
  app.get(`${adminPath}/:id`, async (context) => {
    await requireRole(context, 'admin');
    return context.json(await listingDetail(context.env.DB, listingId(context.req.param('id'))));
  });
  app.post(`${adminPath}/:id/review`, listingBody, reviewListing);
}
