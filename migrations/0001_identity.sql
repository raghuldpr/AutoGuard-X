CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  auth_provider TEXT NOT NULL CHECK (auth_provider IN ('google', 'github', 'demo')),
  provider_subject TEXT NOT NULL,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 120),
  phone_e164 TEXT,
  avatar_url TEXT,
  account_status TEXT NOT NULL DEFAULT 'active'
    CHECK (account_status IN ('active', 'pending', 'suspended')),
  email_verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (auth_provider, provider_subject)
);

CREATE TABLE user_roles (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  role TEXT NOT NULL CHECK (role IN ('buyer', 'seller', 'admin')),
  granted_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  PRIMARY KEY (user_id, role)
);

CREATE TABLE seller_profiles (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  business_name TEXT,
  seller_type TEXT NOT NULL DEFAULT 'individual' CHECK (seller_type IN ('individual', 'dealer')),
  city TEXT NOT NULL,
  state_code TEXT NOT NULL,
  about TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status = 'unverified'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
