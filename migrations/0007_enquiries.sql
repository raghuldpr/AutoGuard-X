CREATE TABLE conversations (
  id TEXT PRIMARY KEY NOT NULL,
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE RESTRICT,
  listing_title TEXT NOT NULL,
  buyer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'blocked')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (listing_id, buyer_user_id)
);

CREATE TABLE conversation_participants (
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  participant_role TEXT NOT NULL CHECK (participant_role IN ('buyer', 'seller')),
  joined_at TEXT NOT NULL,
  left_at TEXT,
  PRIMARY KEY (conversation_id, user_id),
  UNIQUE (conversation_id, participant_role)
);

CREATE INDEX conversation_participants_user
  ON conversation_participants (user_id, participant_role, conversation_id)
  WHERE left_at IS NULL;

CREATE TABLE messages (
  id TEXT PRIMARY KEY NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  conversation_id TEXT NOT NULL,
  sender_user_id TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 2000),
  created_at TEXT NOT NULL,
  read_at TEXT,
  moderation_status TEXT NOT NULL DEFAULT 'normal' CHECK (moderation_status IN ('normal', 'flagged', 'hidden')),
  FOREIGN KEY (conversation_id, sender_user_id) REFERENCES conversation_participants(conversation_id, user_id) ON DELETE RESTRICT
);

CREATE INDEX messages_conversation_created
  ON messages (conversation_id, created_at DESC, id DESC);
