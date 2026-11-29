import { demoListings, demoUsers } from './fixtures.mjs';

const timestamp = '2026-11-28T09:00:00.000Z';
const transitions = {
  draft: ['draft'],
  pending_review: ['draft', 'pending_review'],
  changes_requested: ['draft', 'pending_review', 'changes_requested'],
  rejected: ['draft', 'pending_review', 'rejected'],
  published: ['draft', 'pending_review', 'published'],
  paused: ['draft', 'pending_review', 'published', 'paused'],
  sold: ['draft', 'pending_review', 'published', 'sold'],
  archived: ['draft', 'archived'],
};

const reviewReasons = {
  published: 'Fictional listing approved for the capstone showcase.',
  rejected: 'Demo rejection for incomplete vehicle details.',
  changes_requested: 'Clarify the condition description before resubmitting.',
};

const demoEnquiries = [
  {
    id: 'demo-metro-enquiry', listingId: 'aster-metro-demo-1',
    messages: [
      ['00000000-0000-4000-8000-000000000001', 'buyer', 'Hi, is the Metro still available? Do you have its service record?', '2026-11-28T09:15:00.000Z'],
      ['00000000-0000-4000-8000-000000000002', 'seller', 'Yes, it’s still available. I have the service record mentioned in the listing.', '2026-11-28T09:20:00.000Z'],
    ],
  },
  {
    id: 'demo-trail-enquiry', listingId: 'kestrel-trail-demo-1',
    messages: [
      ['00000000-0000-4000-8000-000000000003', 'buyer', 'Hello, is the Trail available in Bengaluru?', '2026-11-28T09:30:00.000Z'],
    ],
  },
];

function insert(table, fields, conflictColumns) {
  const values = Object.values(fields).map((value) => {
    if (value === null) return 'NULL';
    if (typeof value === 'number') return String(value);
    return `'${value.replaceAll("'", "''")}'`;
  });
  return `INSERT INTO ${table} (${Object.keys(fields).join(', ')}) VALUES (${values.join(', ')}) ON CONFLICT (${conflictColumns.join(', ')}) DO NOTHING;`;
}

function seedEnquiries() {
  return demoEnquiries.flatMap(({ id, listingId, messages }) => [
    `INSERT INTO conversations (id, listing_id, listing_title, buyer_user_id, created_at, updated_at)
      SELECT '${id}', l.id, l.title, 'demo-buyer', '${messages[0][3]}', '${messages.at(-1)[3]}'
      FROM listings AS l WHERE l.id = '${listingId}' AND l.status = 'published' AND l.seller_user_id <> 'demo-buyer'
      ON CONFLICT (listing_id, buyer_user_id) DO NOTHING;`,
    `INSERT INTO conversation_participants (conversation_id, user_id, participant_role, joined_at)
      SELECT c.id, c.buyer_user_id, 'buyer', c.created_at FROM conversations AS c WHERE c.id = '${id}'
      UNION ALL
      SELECT c.id, l.seller_user_id, 'seller', c.created_at FROM conversations AS c JOIN listings AS l ON l.id = c.listing_id
      WHERE c.id = '${id}' ON CONFLICT (conversation_id, user_id) DO NOTHING;`,
    ...messages.map(([messageId, role, body, createdAt]) =>
      `INSERT INTO messages (id, idempotency_key, conversation_id, sender_user_id, body, created_at)
        SELECT '${messageId}', '${messageId}', p.conversation_id, p.user_id, '${body.replaceAll("'", "''")}', '${createdAt}'
        FROM conversation_participants AS p WHERE p.conversation_id = '${id}' AND p.participant_role = '${role}'
        ON CONFLICT (idempotency_key) DO NOTHING;`),
  ]);
}

function seedTransactions() {
  const today = Date.now();
  const dateAfter = (milliseconds) => new Date(today + milliseconds).toISOString();
  const now = dateAfter(0);
  const start = dateAfter(3 * 86400000);
  const end = dateAfter(3 * 86400000 + 1800000);
  const expiry = dateAfter(7 * 86400000);
  return [
    `INSERT INTO test_drive_requests (id,idempotency_key,listing_id,buyer_user_id,seller_user_id,listing_title,requested_slot_start,requested_slot_end,created_at,updated_at)
      SELECT 'demo-metro-test-drive','00000000-0000-4000-8000-000000000010',id,'demo-buyer',seller_user_id,title,
        '${start}','${end}','${now}','${now}' FROM listings WHERE id='aster-metro-demo-1' AND status='published'
      ON CONFLICT(id) DO NOTHING;`,
    `INSERT INTO offers (id,idempotency_key,listing_id,buyer_user_id,seller_user_id,listing_title,amount_paise,expires_at,created_at,updated_at)
      SELECT 'demo-metro-offer','00000000-0000-4000-8000-000000000011',id,'demo-buyer',seller_user_id,title,
        51000000,'${expiry}','${now}','${now}' FROM listings WHERE id='aster-metro-demo-1' AND status='published'
      ON CONFLICT(id) DO NOTHING;`,
  ];
}

export function makeSeedSql() {
  const statements = [];
  for (const user of demoUsers) {
    statements.push(insert('users', {
      id: user.id, auth_provider: 'demo', provider_subject: user.id,
      email: `${user.id}@example.invalid`, display_name: user.displayName,
      created_at: timestamp, updated_at: timestamp,
    }, ['id']));
    for (const role of user.roles) {
      statements.push(insert('user_roles', {
        user_id: user.id, role, granted_at: timestamp,
      }, ['user_id', 'role']));
    }
    if (user.roles.includes('seller')) {
      statements.push(insert('seller_profiles', {
        user_id: user.id, city: 'Chennai', state_code: 'TN',
        created_at: timestamp, updated_at: timestamp,
      }, ['user_id']));
    }
  }

  for (const listing of demoListings) {
    const history = transitions[listing.status];
    statements.push(insert('listings', {
      id: listing.id, slug: listing.slug, seller_user_id: listing.sellerId,
      title: listing.title, make: listing.make, model: listing.model, variant: listing.variant,
      manufacture_year: listing.year, fuel_type: listing.fuel, transmission: listing.transmission,
      odometer_km: listing.odometerKm, city: listing.city, state_code: listing.stateCode,
      asking_price_paise: listing.pricePaise, description: 'Fictional capstone listing with illustrative imagery.',
      rc_available: 1, insurance_available: 1, service_record_available: listing.serviceRecordAvailable,
      status: listing.status, published_at: history.includes('published') ? timestamp : null,
      sold_at: listing.status === 'sold' ? timestamp : null,
      archived_at: listing.status === 'archived' ? timestamp : null,
      created_at: timestamp, updated_at: timestamp,
    }, ['id']));
    statements.push(insert('listing_media', {
      listing_id: listing.id, sort_order: 0, image_path: listing.image,
    }, ['listing_id', 'sort_order']));
    for (const [index, status] of history.entries()) {
      const eventId = `${listing.id}-event-${index}`;
      const reason = reviewReasons[status] ?? null;
      const actorId = reason ? 'demo-admin' : listing.sellerId;
      statements.push(insert('listing_status_events', {
        id: eventId, listing_id: listing.id, actor_user_id: actorId,
        from_status: history[index - 1] ?? null, to_status: status, reason, created_at: timestamp,
      }, ['id']));
      if (reason) {
        statements.push(insert('listing_reviews', {
          id: `${eventId}-review`, listing_id: listing.id, reviewer_user_id: actorId,
          status_event_id: eventId, decision: status, public_reason: reason, created_at: timestamp,
        }, ['id']));
        statements.push(insert('audit_events', {
          id: `${eventId}-audit`, actor_user_id: actorId, action: 'moderation', entity_type: 'listing',
          entity_id: listing.id, request_id: `seed-${eventId}`, created_at: timestamp,
        }, ['id']));
      }
    }
  }
  statements.push(...seedEnquiries(), ...seedTransactions());
  return `${statements.join('\n')}\n`;
}
