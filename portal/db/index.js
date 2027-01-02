'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

function ensureColumns(db) {
  const cols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  if (!cols.has('plan')) {
    db.exec("ALTER TABLE users ADD COLUMN plan TEXT NOT NULL DEFAULT 'trial_7d'");
  }
  if (!cols.has('expires_at')) {
    db.exec('ALTER TABLE users ADD COLUMN expires_at TEXT');
  }
  if (!cols.has('trial_used')) {
    db.exec('ALTER TABLE users ADD COLUMN trial_used INTEGER NOT NULL DEFAULT 0');
  }

  const poMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payment_orders'")
    .get();
  if (poMeta && poMeta.sql && !poMeta.sql.includes("'trial_7d'")) {
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`
        CREATE TABLE payment_orders_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          order_code TEXT NOT NULL UNIQUE,
          user_id INTEGER NOT NULL,
          locket_username TEXT NOT NULL,
          plan TEXT NOT NULL CHECK (plan IN ('trial_7d', 'months_3', 'lifetime')),
          amount INTEGER NOT NULL,
          bank_code TEXT NOT NULL,
          account_no TEXT NOT NULL,
          account_name TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'expired', 'cancelled')),
          sepay_tx_id TEXT,
          paid_at TEXT,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        INSERT INTO payment_orders_new SELECT * FROM payment_orders;
        DROP TABLE payment_orders;
        ALTER TABLE payment_orders_new RENAME TO payment_orders;
        CREATE INDEX IF NOT EXISTS idx_payment_orders_user_status ON payment_orders(user_id, status);
        CREATE INDEX IF NOT EXISTS idx_payment_orders_expires ON payment_orders(expires_at);
      `);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }
  }

  // Backfill trial_7d order history row for accounts that activated trial before order logging existed
  const missingTrials = db
    .prepare(`
      SELECT u.id, u.locket_username, u.expires_at, u.approved_at, u.created_at
      FROM users u
      WHERE (u.trial_used = 1 OR (u.plan = 'trial_7d' AND u.locket_status = 'approved'))
        AND u.locket_username IS NOT NULL
        AND u.locket_username != ''
        AND NOT EXISTS (
          SELECT 1 FROM payment_orders po
          WHERE po.user_id = u.id AND po.plan = 'trial_7d'
        )
    `)
    .all();
  for (const row of missingTrials) {
    const code = `DAGTRIAL${row.id}`;
    const ts = row.approved_at || row.created_at || new Date().toISOString();
    const exp = row.expires_at || ts;
    db.prepare(`
      INSERT OR IGNORE INTO payment_orders (
        order_code, user_id, locket_username, plan, amount,
        bank_code, account_no, account_name, status, sepay_tx_id, paid_at, expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, 'trial_7d', 0, 'FREE', '-', 'MIEN PHI 7 NGAY', 'paid', 'free-trial-7d', ?, ?, ?, ?)
    `).run(code, row.id, row.locket_username, ts, exp, ts, ts);
  }
}

function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  const schema = fs.readFileSync(SCHEMA_PATH, 'utf8');
  db.exec(schema);
  ensureColumns(db);
  return db;
}

module.exports = { openDatabase };
