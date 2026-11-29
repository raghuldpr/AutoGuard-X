import { bodyLimit } from 'hono/body-limit';
import type { Hono } from 'hono/tiny';
import { API_BASE } from '../../shared/contracts';
import { COMPLAINT_CATEGORIES, type Complaint, type MockPayment } from '../../shared/transactions';
import { type AuthContext, jsonObject, requireOrigin } from '../auth/security';
import { readSession, requireRole } from '../auth/sessions';
import { activeMember, membership } from '../enquiries/reads';
import type { WorkerEnv } from '../env';
import { listingId } from '../listings/reads';
import { boundedText, conflict, invalid, key, keys, missing, pack, pageQuery } from './common';

const bodyLimit4k = bodyLimit({ maxSize: 8192 });
const complaintColumns = `a.id, a.listing_title AS listingTitle, target.display_name AS targetUserName, a.category, a.description, a.status,
  a.created_at AS createdAt, a.updated_at AS updatedAt`;
const states = ['open', 'under_review', 'resolved', 'dismissed'];

async function mockPayment(context: AuthContext) {
  requireOrigin(context);
  const buyer = await requireRole(context, 'buyer');
  const id = listingId(context.req.param('id') ?? '');
  const input = await jsonObject(context);
  keys(input, ['idempotency_key', 'outcome']);
  const retry = key(input.idempotency_key);
  if (input.outcome !== 'success' && input.outcome !== 'failure') invalid('Choose a simulation outcome.');
  const status = input.outcome === 'success' ? 'succeeded' : 'failed';
  const payment = crypto.randomUUID();
  const now = new Date().toISOString();
  const db = context.env.DB;
  const [result] = await db.batch<MockPayment>([
    db.prepare(`
      INSERT INTO mock_payments (id,offer_id,listing_id,buyer_user_id,amount_paise,status,idempotency_key,created_at)
      SELECT ?,a.id,a.listing_id,a.buyer_user_id,a.amount_paise,?,?,? FROM offers a
      WHERE a.id=? AND a.buyer_user_id=? AND a.status='accepted'
        AND NOT EXISTS(SELECT 1 FROM mock_payments WHERE offer_id=a.id AND status='succeeded')
      ON CONFLICT DO NOTHING RETURNING id,amount_paise AS amountPaise,status,created_at AS createdAt
    `).bind(payment, status, retry, now, id, buyer.id),
    db.prepare(`
      INSERT INTO audit_events (id,actor_user_id,action,entity_type,entity_id,request_id,metadata_json,created_at)
      SELECT ?,buyer_user_id,'mock_payment','offer',offer_id,?,json_object('paymentId',id,'status',status),?
      FROM mock_payments WHERE id=?
    `).bind(crypto.randomUUID(), context.var.requestId, now, payment),
  ]);
  if (result?.results[0]) return context.json(result.results[0], 201);
  const offer = await db.prepare('SELECT status FROM offers WHERE id=? AND buyer_user_id=?')
    .bind(id, buyer.id).first<{ status: string }>();
  if (!offer) return missing();
  if (offer.status !== 'accepted') conflict('Mock payment requires an accepted offer.');
  const previous = await db.prepare(`
    SELECT id,amount_paise AS amountPaise,status,created_at AS createdAt FROM mock_payments
    WHERE offer_id=? AND buyer_user_id=? AND idempotency_key=?
  `).bind(id, buyer.id, retry).first<MockPayment>();
  if (previous?.status === status) return context.json(previous);
  return conflict(previous ? 'This retry key was used for a different outcome.' : 'A successful demo payment has already been recorded, or this retry key was used.');
}

async function report(context: AuthContext) {
  requireOrigin(context);
  const user = await readSession(context);
  const input = await jsonObject(context, 8192);
  keys(input, ['listingId', 'conversationId', 'category', 'description']);
  const listingReport = typeof input.listingId === 'string' && input.conversationId === undefined;
  const userReport = typeof input.conversationId === 'string' && input.listingId === undefined;
  if (!listingReport && !userReport) invalid('Choose a listing or a conversation participant to report.');
  const category = COMPLAINT_CATEGORIES.find((item) => item === input.category);
  if (!category) invalid('Choose a complaint category.');
  const description = boundedText(input.description, 2000);
  const now = new Date().toISOString();
  const values = [crypto.randomUUID(), user.id, category, description, now, now];
  const db = context.env.DB;
  const statement = listingReport ? db.prepare(`
    INSERT INTO complaints (id,reporter_user_id,listing_id,listing_title,category,description,created_at,updated_at)
    SELECT ?,?,id,title,?,?,?,? FROM listings WHERE id=? AND status='published' RETURNING id,status
  `).bind(...values, listingId(input.listingId as string)) : db.prepare(`
    INSERT INTO complaints (id,reporter_user_id,listing_id,listing_title,target_user_id,category,description,created_at,updated_at)
    SELECT ?,?,c.listing_id,c.listing_title,peer.user_id,?,?,?,?
    FROM conversations AS c JOIN conversation_participants AS mine ON mine.conversation_id=c.id
    JOIN conversation_participants AS peer ON peer.conversation_id=c.id AND peer.user_id<>mine.user_id
    WHERE c.id=? AND ${activeMember} RETURNING id,status
  `).bind(...values, listingId(input.conversationId as string), ...membership(user));
  const result = await statement.first<{ id: string; status: string }>();
  return context.json(result ?? missing(), 201);
}

async function complaints(context: AuthContext, admin: boolean) {
  const user = admin ? await requireRole(context, 'admin') : await readSession(context);
  const page = pageQuery(context);
  const filter = context.req.query('status');
  if (filter && !states.includes(filter)) invalid('Choose a valid complaint status.');
  const options = admin ? [...(filter ? [filter] : [])] : [user.id];
  const where = admin ? (filter ? 'a.status=?' : '1=1') : 'a.reporter_user_id=?';
  const { results } = await context.env.DB.prepare(`
    SELECT ${complaintColumns} ${admin ? ',a.resolution_note_private AS resolutionNote' : ''}
    FROM complaints AS a LEFT JOIN users AS target ON target.id=a.target_user_id
    WHERE ${where} ${page.clause}
    ORDER BY a.created_at DESC,a.id DESC LIMIT ?
  `).bind(...options, ...page.position, page.limit + 1).all<Complaint>();
  return context.json(pack(results, page.limit));
}

async function reviewComplaint(context: AuthContext) {
  requireOrigin(context);
  const admin = await requireRole(context, 'admin');
  const id = listingId(context.req.param('id') ?? '');
  const input = await jsonObject(context);
  keys(input, ['expectedStatus', 'status', 'resolutionNote']);
  const from = input.expectedStatus, next = input.status;
  if ((from !== 'open' && from !== 'under_review')
    || (next !== 'resolved' && next !== 'dismissed' && !(next === 'under_review' && from === 'open'))) invalid('Choose a valid complaint action.');
  const note = boundedText(input.resolutionNote, 1000);
  const now = new Date().toISOString();
  const audit = crypto.randomUUID();
  const db = context.env.DB;
  const [event] = await db.batch([
    db.prepare(`
      INSERT INTO audit_events (id,actor_user_id,action,entity_type,entity_id,request_id,metadata_json,created_at)
      SELECT ?,?,'moderation','complaint',id,?,json_object('from',status,'to',?),?
      FROM complaints WHERE id=? AND status=?
    `).bind(audit, admin.id, context.var.requestId, next, now, id, from),
    db.prepare(`
      UPDATE complaints SET status=?,assigned_admin_user_id=?,resolution_note_private=?,updated_at=?,
        resolved_at=CASE WHEN ? IN ('resolved','dismissed') THEN ? ELSE NULL END
      WHERE id=? AND EXISTS(SELECT 1 FROM audit_events WHERE id=?)
    `).bind(next, admin.id, note, now, next, now, id, audit),
  ]);
  if (!event?.meta.changes) conflict('The complaint status changed. Refresh and try again.');
  return context.json({ id, status: next });
}

export function registerResolutionRoutes(app: Hono<WorkerEnv>) {
  app.post(`${API_BASE}/offers/:id/mock-payment`, bodyLimit4k, mockPayment);
  app.get(`${API_BASE}/complaints`, (context) => complaints(context, false));
  app.post(`${API_BASE}/complaints`, bodyLimit4k, report);
  app.get(`${API_BASE}/admin/complaints`, (context) => complaints(context, true));
  app.patch(`${API_BASE}/admin/complaints/:id`, bodyLimit4k, reviewComplaint);
}
