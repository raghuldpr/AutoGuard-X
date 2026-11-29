import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { demoListings, demoUsers } from '../scripts/fixtures.mjs';
import { makeSeedSql } from '../scripts/seed-sql.mjs';

function openSchema() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(migrations).filter((name) => name.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  return db;
}

test('applying the same seed twice preserves fictional listings and role fixtures', () => {
  const db = openSchema();
  const seed = makeSeedSql();
  db.exec(seed);
  db.exec(seed);
  assert.equal(db.prepare('SELECT id FROM listings').all().length, demoListings.length);
  assert.equal(db.prepare('SELECT id FROM users').all().length, demoUsers.length);
  assert.equal(db.prepare('SELECT DISTINCT status FROM listings').all().length, 8);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare("SELECT id FROM listings WHERE status = 'published'").all().length,
    demoListings.filter((vehicle) => vehicle.status === 'published').length);
  db.close();
});

test('listing schema preserves partial drafts and rejects invalid ownership, price, status and slugs', () => {
  const db = openSchema();
  db.exec(makeSeedSql());
  const create = db.prepare(
    'INSERT INTO listings (id, slug, seller_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  );
  const createDraft = (id, slug, sellerId) => create.run(id, slug, sellerId, '2026-11-28', '2026-11-28');
  createDraft('test-draft', 'test-slug', 'demo-seller');
  assert.throws(() => createDraft('duplicate', 'test-slug', 'demo-seller'), /UNIQUE/);
  assert.throws(() => createDraft('buyer-draft', 'buyer-slug', 'demo-buyer'), /FOREIGN KEY/);
  assert.throws(() => db.exec("UPDATE listings SET asking_price_paise = 99.9 WHERE id = 'test-draft'"), /CHECK/);
  assert.throws(() => db.exec("UPDATE listings SET status = 'approved' WHERE id = 'test-draft'"), /CHECK/);
  assert.throws(() => db.exec("UPDATE listings SET status = 'published' WHERE id = 'test-draft'"), /CHECK/);
  db.close();
});

test('listing indexes match the Free-tier budget and cover feed, make/model and price queries', () => {
  const db = openSchema();
  const indexes = db.prepare("PRAGMA index_list('listings')").all();
  const columns = (name) => db.prepare('SELECT name FROM pragma_index_info(?) ORDER BY seqno').all(name)
    .map((row) => row.name);
  assert.deepEqual(indexes.filter((index) => index.origin !== 'pk').map((index) => columns(index.name)).sort(), [
    ['slug'], ['status', 'asking_price_paise'], ['status', 'make', 'model'], ['status', 'published_at'],
  ]);
  const queries = [
    ["SELECT id FROM listings WHERE status = 'published' ORDER BY published_at DESC LIMIT 13", 'listings_status_published_at'],
    ["SELECT id FROM listings WHERE status = 'published' AND make = 'aster' COLLATE NOCASE AND model = 'metro' COLLATE NOCASE LIMIT 13", 'listings_status_make_model'],
    ["SELECT id FROM listings WHERE status = 'published' AND asking_price_paise <= 80000000 ORDER BY asking_price_paise LIMIT 13", 'listings_status_price'],
  ];
  for (const [sql, index] of queries) {
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all();
    assert.ok(plan.some((step) => step.detail.includes(index)), index);
  }
  db.close();
});
