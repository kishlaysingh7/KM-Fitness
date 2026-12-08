import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS members (
  member_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL,
  plan_months INTEGER NOT NULL,
  fee REAL NOT NULL,
  start_date TEXT NOT NULL,
  expiry_date TEXT NOT NULL,
  payment_status TEXT NOT NULL,
  cycle_paid REAL NOT NULL DEFAULT 0,
  cycle_charge REAL,
  cycle_discount REAL NOT NULL DEFAULT 0,
  last_payment_date TEXT NOT NULL DEFAULT '',
  last_reminder_date TEXT NOT NULL DEFAULT '',
  last_payment_ref TEXT NOT NULL DEFAULT '',
  whatsapp_consent TEXT NOT NULL DEFAULT 'No',
  -- How the member found the gym (SOURCES in src/lib/members.js).
  source TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS payments (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT NOT NULL,
  member_id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  plan TEXT NOT NULL,
  amount REAL NOT NULL,
  balance REAL NOT NULL,
  extra REAL NOT NULL,
  mode TEXT NOT NULL,
  date TEXT NOT NULL,
  at TEXT NOT NULL,
  old_expiry TEXT NOT NULL,
  new_expiry TEXT NOT NULL,
  first_payment INTEGER NOT NULL,
  receipt_no TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL DEFAULT '',
  discount REAL NOT NULL DEFAULT 0,
  gst_rate REAL NOT NULL DEFAULT 0,
  voided_at TEXT NOT NULL DEFAULT '',
  voided_by TEXT NOT NULL DEFAULT '',
  void_reason TEXT NOT NULL DEFAULT '',
  -- The member's money fields just before this payment, so a void can put them back exactly.
  snapshot TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS payments_date ON payments (date);

-- Who did what. Rows are only ever added.
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  username TEXT NOT NULL,
  action TEXT NOT NULL,
  member_id TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT ''
);

-- End-of-day cash count. expected_cash is what the payments said when the count was submitted.
CREATE TABLE IF NOT EXISTS closings (
  date TEXT PRIMARY KEY,
  counted_cash REAL NOT NULL,
  expected_cash REAL NOT NULL,
  totals TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  closed_by TEXT NOT NULL,
  closed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'staff')),
  created_at TEXT NOT NULL
);

-- Only a hash of the session token is stored, so a copied database cannot be used to log in.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL DEFAULT 0
);
`;

// Columns added after the first release. Databases created earlier get them on start-up.
const ADDED_COLUMNS = {
  members: [['cycle_charge', 'REAL'], ['cycle_discount', 'REAL NOT NULL DEFAULT 0'], ['source', "TEXT NOT NULL DEFAULT ''"]],
  payments: [
    ['receipt_no', "TEXT NOT NULL DEFAULT ''"],
    ['recorded_by', "TEXT NOT NULL DEFAULT ''"],
    ['discount', 'REAL NOT NULL DEFAULT 0'],
    ['gst_rate', 'REAL NOT NULL DEFAULT 0'],
    ['voided_at', "TEXT NOT NULL DEFAULT ''"],
    ['voided_by', "TEXT NOT NULL DEFAULT ''"],
    ['void_reason', "TEXT NOT NULL DEFAULT ''"],
    ['snapshot', "TEXT NOT NULL DEFAULT ''"],
  ],
  sessions: [['last_seen', 'INTEGER NOT NULL DEFAULT 0']],
};

function migrate(db) {
  for (const [table, columns] of Object.entries(ADDED_COLUMNS)) {
    const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    for (const [name, type] of columns) {
      if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    }
  }
}

// Use ':memory:' in tests. A file path creates its folder if it is missing.
export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  migrate(db);
  return db;
}
