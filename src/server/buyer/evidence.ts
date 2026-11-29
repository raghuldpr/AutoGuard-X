import type { Hono } from 'hono/tiny';
import { API_BASE } from '../../shared/contracts';
import {
  ESTIMATE_MIN_COMPARABLES, ESTIMATE_SAMPLE_LIMIT, ESTIMATE_YEAR_WINDOW, EVIDENCE_RULES_VERSION,
  type EvidenceFinding, type EvidenceReport, type ReportAvailability, type ReportSummary, type PriceEstimate,
} from '../../shared/buyerTools';
import { AuthError, digest, requireOrigin } from '../auth/security';
import { readSession, requireRole } from '../auth/sessions';
import type { WorkerEnv } from '../env';
import { assertComplete, fieldBindings } from '../listings/fields';
import { listingId, readListing } from '../listings/reads';

const basis = { minCount: ESTIMATE_MIN_COMPARABLES, yearWindow: ESTIMATE_YEAR_WINDOW, sampleLimit: ESTIMATE_SAMPLE_LIMIT, method: 'asking_price_range' } as const;
const summarySelect = `r.id, r.listing_id AS listingId, r.listing_title AS title, r.generated_at AS generatedAt,
  r.report_version AS listingVersion, r.rules_version AS rulesVersion, r.summary_label AS summaryLabel,
  r.asking_price_paise AS askingPricePaise, r.comparable_count AS count,
  r.estimate_low_paise AS lowPaise, r.estimate_high_paise AS highPaise, r.comparable_basis AS basis`;
type ReportRow = Omit<ReportSummary, 'estimate'> & Omit<PriceEstimate, 'status' | 'basis'> & { basis: string };
type OwnedListing = Awaited<ReturnType<typeof readListing>>;

function summary({ count, lowPaise, highPaise, basis: rawBasis, ...row }: ReportRow): ReportSummary {
  return { ...row, estimate: {
    status: lowPaise === null ? 'insufficient_data' : 'estimated', count, lowPaise, highPaise, basis: JSON.parse(rawBasis),
  } };
}

export async function generateEvidence(db: D1Database, listing: OwnedListing, sellerId: string) {
  assertComplete(listing);
  const fingerprint = await digest(JSON.stringify([listing.evidenceVersion, ...fieldBindings(listing), listing.imagePaths]));
  const existing = await db.prepare(`
    SELECT r.id FROM ai_reports AS r JOIN listings AS l ON l.id = r.listing_id AND l.evidence_version = r.report_version
    WHERE r.listing_id = ? AND r.input_fingerprint = ?
  `).bind(listing.id, fingerprint).first<{ id: string }>();
  if (existing) return existing.id;

  const year = listing.manufactureYear!;
  const countable = await db.prepare(`
    SELECT asking_price_paise AS price FROM listings INDEXED BY listings_status_make_model
    WHERE status = 'published' AND make = ? COLLATE NOCASE AND model = ? COLLATE NOCASE
      AND manufacture_year BETWEEN ? AND ? AND id <> ?
    ORDER BY abs(manufacture_year - ?), id LIMIT ?
  `).bind(listing.make, listing.model, year - basis.yearWindow, year + basis.yearWindow, listing.id, year, basis.sampleLimit)
    .all<{ price: number }>();
  const prices = countable.results.map(({ price }) => price);
  const enough = prices.length >= basis.minCount;
  const low = enough ? Math.min(...prices) : null;
  const high = enough ? Math.max(...prices) : null;
  const asking = listing.askingPricePaise!;
  const outside = low !== null && high !== null && (asking < low || asking > high);
  const documents = [
    ['Registration certificate', listing.rcAvailable], ['Insurance', listing.insuranceAvailable],
    ['Service record', listing.serviceRecordAvailable],
  ] as const;
  const needsAttention = documents.some(([, available]) => !available) || outside;
  const label = !enough ? 'insufficient_evidence' : needsAttention ? 'needs_attention' : 'no_rule_flags';
  const findings: EvidenceFinding[] = [
    ...documents.map(([name, available]): EvidenceFinding => ({
      category: 'seller_claim', statement: `${name}: seller reports ${available ? 'available' : 'unavailable'}.`,
      source: 'seller_input', verification: 'unverified',
    })),
    { category: 'verification_status', statement: 'Official vehicle records, accident history, and vehicle condition have not been independently verified.',
      source: 'rule_engine', verification: 'not_available' },
    { category: enough ? 'price_signal' : 'missing_evidence',
      statement: !enough ? 'There are too few matching published listings to estimate a price range.'
        : outside ? 'The asking price is outside the comparable asking-price range.' : 'The asking price is within the comparable asking-price range.',
      source: 'rule_engine', verification: 'not_verifiable' },
  ];
  if (listing.conditionClaim) findings.unshift({
    category: 'seller_claim', statement: `Condition claim: ${listing.conditionClaim}`, source: 'seller_input', verification: 'unverified',
  });
  const id = crypto.randomUUID();
  const writes = await db.batch([
    db.prepare(`
      INSERT INTO ai_reports (id, listing_id, report_version, rules_version, input_fingerprint, status,
        summary_label, listing_title, asking_price_paise, comparable_count, comparable_basis, estimate_low_paise, estimate_high_paise, generated_at)
      SELECT ?, l.id, l.evidence_version, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      FROM listings AS l WHERE l.id = ? AND l.seller_user_id = ? AND l.evidence_version = ?
      ON CONFLICT (listing_id, report_version) DO NOTHING
    `).bind(id, EVIDENCE_RULES_VERSION, fingerprint, enough ? 'completed' : 'partial', label, listing.title,
      asking, prices.length, JSON.stringify(basis), low, high, new Date().toISOString(), listing.id, sellerId, listing.evidenceVersion),
    db.prepare(`
      INSERT INTO ai_report_findings (report_id, sort_order, category, statement, source_type, verification_status)
      SELECT ?, j.key, json_extract(j.value,'$.category'), json_extract(j.value,'$.statement'),
        json_extract(j.value,'$.source'), json_extract(j.value,'$.verification')
      FROM json_each(?) AS j WHERE EXISTS (SELECT 1 FROM ai_reports WHERE id = ?)
    `).bind(id, JSON.stringify(findings), id),
  ]);
  if (writes[0]?.meta.changes) return id;
  const current = await db.prepare(`
    SELECT r.id FROM ai_reports AS r JOIN listings AS l ON l.id = r.listing_id AND l.evidence_version = r.report_version
    WHERE l.id = ? AND r.report_version = ?
  `).bind(listing.id, listing.evidenceVersion).first<{ id: string }>();
  if (!current) throw new AuthError(409, 'REPORT_STALE', 'Listing details have changed. Refresh and try again.');
  return current.id;
}

const access = `(? OR (? AND l.seller_user_id = ?) OR (? AND l.status = 'published'))`;
const permissions = (user: Awaited<ReturnType<typeof readSession>>) =>
  [Number(user.roles.includes('admin')), Number(user.roles.includes('seller')), user.id, Number(user.roles.includes('buyer'))];
const unavailable = () => new AuthError(404, 'REPORT_NOT_FOUND', 'Evidence report unavailable.');

export function registerEvidenceRoutes(app: Hono<WorkerEnv>) {
  const path = `${API_BASE}/listings/:id/ai-reports`;
  app.get(path, async (context) => {
    const user = await readSession(context);
    const id = listingId(context.req.param('id'));
    const row = await context.env.DB.prepare(`
      SELECT ${summarySelect}, EXISTS (
        SELECT 1 FROM ai_reports AS old WHERE old.listing_id = l.id AND old.report_version < l.evidence_version
      ) AS hasOlder
      FROM listings AS l LEFT JOIN ai_reports AS r
        ON r.listing_id = l.id AND r.report_version = l.evidence_version AND r.status IN ('completed', 'partial')
      WHERE l.id = ? AND ${access}
    `).bind(id, ...permissions(user)).first<ReportRow & { hasOlder: number }>();
    if (!row) throw unavailable();
    const { hasOlder, ...report } = row;
    return context.json<ReportAvailability>(report.id ? { state: 'available', report: summary(report) }
      : { state: hasOlder ? 'stale' : 'unavailable' });
  });
  app.post(path, async (context) => {
    requireOrigin(context);
    const user = await requireRole(context, 'seller');
    const listing = await readListing(context.env.DB, listingId(context.req.param('id')), user.id);
    const id = await generateEvidence(context.env.DB, listing, user.id);
    return context.json({ id });
  });
  app.get(`${API_BASE}/ai-reports/:id`, async (context) => {
    const user = await readSession(context);
    const id = listingId(context.req.param('id'));
    const row = await context.env.DB.prepare(`
      SELECT ${summarySelect}, r.status, l.evidence_version AS currentVersion,
        CASE WHEN l.status='published' THEN l.slug END AS listingSlug,
        (SELECT json_group_array(json_object('category', category, 'statement', statement,
          'source', source_type, 'verification', verification_status) ORDER BY sort_order)
          FROM ai_report_findings WHERE report_id = r.id) AS findings
      FROM ai_reports AS r JOIN listings AS l ON l.id = r.listing_id
      WHERE r.id = ? AND ${access}
    `).bind(id, ...permissions(user)).first<ReportRow & { currentVersion: number; listingSlug: string | null; findings: string; status: string }>();
    if (!row || row.status === 'failed') throw unavailable();
    const { currentVersion, listingSlug, findings, status: _status, ...report } = row;
    if (report.listingVersion !== currentVersion) throw new AuthError(409, 'REPORT_STALE', 'This report is for an earlier version of the listing.');
    return context.json<EvidenceReport>({ ...summary(report), listingSlug, findings: JSON.parse(findings) });
  });
}
