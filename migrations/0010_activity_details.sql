ALTER TABLE test_drive_requests ADD COLUMN buyer_note TEXT
  CHECK (buyer_note IS NULL OR length(trim(buyer_note)) BETWEEN 1 AND 500);
ALTER TABLE offers ADD COLUMN message TEXT
  CHECK (message IS NULL OR length(trim(message)) BETWEEN 1 AND 500);
ALTER TABLE complaints ADD COLUMN target_user_id TEXT REFERENCES users(id);
