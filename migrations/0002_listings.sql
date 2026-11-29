CREATE TABLE listings (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 1 AND 160),
  seller_user_id TEXT NOT NULL REFERENCES seller_profiles(user_id) ON DELETE RESTRICT,
  title TEXT CHECK (length(trim(title)) BETWEEN 1 AND 160),
  make TEXT,
  model TEXT,
  variant TEXT,
  manufacture_year INTEGER CHECK (manufacture_year BETWEEN 1900 AND 2200),
  registration_year INTEGER CHECK (registration_year BETWEEN 1900 AND 2200),
  fuel_type TEXT CHECK (fuel_type IN ('petrol', 'diesel', 'cng', 'hybrid', 'electric')),
  transmission TEXT CHECK (transmission IN ('manual', 'automatic')),
  odometer_km INTEGER CHECK (
    odometer_km IS NULL OR (typeof(odometer_km) = 'integer' AND odometer_km >= 0)
  ),
  owner_count INTEGER CHECK (
    owner_count IS NULL OR (typeof(owner_count) = 'integer' AND owner_count >= 1)
  ),
  city TEXT,
  state_code TEXT,
  asking_price_paise INTEGER
    CHECK (asking_price_paise IS NULL OR (typeof(asking_price_paise) = 'integer' AND asking_price_paise > 0)),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  description TEXT CHECK (length(description) <= 4000),
  condition_claim TEXT CHECK (length(condition_claim) <= 1000),
  registration_number_masked TEXT,
  rc_available INTEGER CHECK (rc_available IN (0, 1)),
  insurance_available INTEGER CHECK (insurance_available IN (0, 1)),
  service_record_available INTEGER CHECK (service_record_available IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'pending_review', 'changes_requested', 'published', 'rejected', 'paused', 'sold', 'archived')
  ),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (typeof(revision) = 'integer' AND revision >= 1),
  published_at TEXT,
  sold_at TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (status != 'published' OR published_at IS NOT NULL),
  CHECK (status != 'sold' OR sold_at IS NOT NULL),
  CHECK (status != 'archived' OR archived_at IS NOT NULL),
  CHECK (status IN ('draft', 'archived') OR (
    title IS NOT NULL AND make IS NOT NULL AND model IS NOT NULL AND manufacture_year IS NOT NULL
    AND fuel_type IS NOT NULL AND transmission IS NOT NULL AND odometer_km IS NOT NULL
    AND city IS NOT NULL AND state_code IS NOT NULL AND asking_price_paise IS NOT NULL
    AND rc_available IS NOT NULL AND insurance_available IS NOT NULL AND service_record_available IS NOT NULL
  ))
);

CREATE INDEX listings_status_published_at ON listings (status, published_at DESC);
CREATE INDEX listings_status_make_model ON listings (status, make, model);
CREATE INDEX listings_status_price ON listings (status, asking_price_paise);

CREATE TABLE listing_media (
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL CHECK (typeof(sort_order) = 'integer' AND sort_order >= 0),
  image_path TEXT NOT NULL CHECK (image_path GLOB '/images/*' AND instr(image_path, '..') = 0),
  PRIMARY KEY (listing_id, sort_order)
);
