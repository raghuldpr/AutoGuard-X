CREATE TABLE saved_listings (
  id TEXT PRIMARY KEY NOT NULL,
  buyer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  UNIQUE (buyer_user_id, listing_id)
);

ALTER TABLE listings ADD COLUMN evidence_version INTEGER NOT NULL DEFAULT 1 CHECK (evidence_version >= 1);

CREATE TABLE ai_reports (
  id TEXT PRIMARY KEY NOT NULL,
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE RESTRICT,
  requested_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  report_version INTEGER NOT NULL,
  rules_version TEXT NOT NULL,
  input_fingerprint TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('completed', 'partial', 'failed')),
  summary_label TEXT CHECK (summary_label IN ('insufficient_evidence', 'needs_attention', 'no_rule_flags')),
  listing_title TEXT NOT NULL,
  asking_price_paise INTEGER NOT NULL,
  comparable_count INTEGER NOT NULL CHECK (comparable_count >= 0),
  comparable_basis TEXT NOT NULL CHECK (json_valid(comparable_basis)),
  estimate_low_paise INTEGER,
  estimate_high_paise INTEGER,
  generated_at TEXT NOT NULL,
  UNIQUE (listing_id, input_fingerprint),
  UNIQUE (listing_id, report_version),
  CHECK ((estimate_low_paise IS NULL AND estimate_high_paise IS NULL)
    OR (estimate_low_paise > 0 AND estimate_high_paise >= estimate_low_paise))
);

CREATE TABLE ai_report_findings (
  report_id TEXT NOT NULL REFERENCES ai_reports(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL,
  category TEXT NOT NULL,
  statement TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('seller_input', 'rule_engine')),
  verification_status TEXT NOT NULL CHECK (verification_status IN ('unverified', 'not_available', 'not_verifiable')),
  PRIMARY KEY (report_id, sort_order)
);
