DROP INDEX listings_status_make_model;
CREATE INDEX listings_status_make_model ON listings (
  status, make COLLATE NOCASE, model COLLATE NOCASE
);
