CREATE TABLE test_drive_requests (
  id TEXT PRIMARY KEY NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  listing_id TEXT NOT NULL REFERENCES listings(id),
  buyer_user_id TEXT NOT NULL REFERENCES users(id),
  seller_user_id TEXT NOT NULL REFERENCES users(id),
  listing_title TEXT NOT NULL,
  requested_slot_start TEXT NOT NULL,
  requested_slot_end TEXT NOT NULL,
  proposed_slot_start TEXT,
  proposed_slot_end TEXT,
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested','reschedule_proposed','accepted','declined','cancelled','completed','expired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  CHECK (requested_slot_end > requested_slot_start),
  CHECK ((proposed_slot_end IS NULL AND proposed_slot_start IS NULL)
    OR (proposed_slot_start IS NOT NULL AND proposed_slot_end > proposed_slot_start)),
  CHECK (buyer_user_id <> seller_user_id)
);
CREATE INDEX test_drives_buyer ON test_drive_requests (buyer_user_id, created_at DESC, id DESC);
CREATE INDEX test_drives_seller ON test_drive_requests (seller_user_id, created_at DESC, id DESC);

CREATE TABLE offers (
  id TEXT PRIMARY KEY NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  listing_id TEXT NOT NULL REFERENCES listings(id),
  buyer_user_id TEXT NOT NULL REFERENCES users(id),
  seller_user_id TEXT NOT NULL REFERENCES users(id),
  listing_title TEXT NOT NULL,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','withdrawn','expired')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  CHECK (buyer_user_id <> seller_user_id)
);
CREATE INDEX offers_buyer ON offers (buyer_user_id, created_at DESC, id DESC);
CREATE INDEX offers_seller ON offers (seller_user_id, created_at DESC, id DESC);
CREATE UNIQUE INDEX offers_one_accepted ON offers (listing_id) WHERE status = 'accepted';

CREATE TABLE mock_payments (
  id TEXT PRIMARY KEY NOT NULL,
  offer_id TEXT NOT NULL REFERENCES offers(id),
  listing_id TEXT NOT NULL REFERENCES listings(id),
  buyer_user_id TEXT NOT NULL REFERENCES users(id),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  status TEXT NOT NULL CHECK (status IN ('initiated','succeeded','failed')),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX mock_payments_one_success ON mock_payments (offer_id) WHERE status = 'succeeded';
CREATE INDEX mock_payments_offer_created ON mock_payments (offer_id, created_at DESC, id DESC);

CREATE TABLE complaints (
  id TEXT PRIMARY KEY NOT NULL,
  reporter_user_id TEXT NOT NULL REFERENCES users(id),
  listing_id TEXT REFERENCES listings(id),
  listing_title TEXT,
  category TEXT NOT NULL CHECK (category IN ('suspected_misrepresentation','unsafe_contact','harassment','media_issue','other')),
  description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 2000),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','under_review','resolved','dismissed')),
  assigned_admin_user_id TEXT REFERENCES users(id),
  resolution_note_private TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX complaints_reporter_created ON complaints (reporter_user_id, created_at DESC, id DESC);
CREATE INDEX complaints_status_created ON complaints (status, created_at DESC, id DESC);
