CREATE TABLE listing_status_events (
  id TEXT PRIMARY KEY NOT NULL,
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE RESTRICT,
  actor_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  from_status TEXT CHECK (from_status IN (
    'draft', 'pending_review', 'changes_requested', 'published', 'rejected', 'paused', 'sold', 'archived'
  )),
  to_status TEXT NOT NULL CHECK (to_status IN (
    'draft', 'pending_review', 'changes_requested', 'published', 'rejected', 'paused', 'sold', 'archived'
  )),
  reason TEXT CHECK (length(reason) <= 1000),
  created_at TEXT NOT NULL
);

CREATE TABLE listing_reviews (
  id TEXT PRIMARY KEY NOT NULL,
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE RESTRICT,
  reviewer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status_event_id TEXT NOT NULL UNIQUE REFERENCES listing_status_events(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK (decision IN ('published', 'rejected', 'changes_requested')),
  public_reason TEXT NOT NULL CHECK (length(trim(public_reason)) BETWEEN 1 AND 1000),
  private_note TEXT CHECK (length(private_note) <= 1000),
  created_at TEXT NOT NULL
);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY NOT NULL,
  actor_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (action IN ('moderation', 'role_change', 'status_change', 'mock_payment')),
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  metadata_json TEXT CHECK (length(metadata_json) <= 2000 AND json_valid(metadata_json)),
  created_at TEXT NOT NULL
);
