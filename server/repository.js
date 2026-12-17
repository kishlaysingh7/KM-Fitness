import { DEFAULT_SETTINGS } from '../src/lib/defaults.js';
import { financialYear, formatReceiptNo } from '../src/lib/members.js';

const MEMBER_COLUMNS = [
  'member_id', 'name', 'phone', 'plan', 'plan_months', 'fee', 'start_date', 'expiry_date',
  'payment_status', 'cycle_paid', 'cycle_charge', 'cycle_discount', 'last_payment_date', 'last_reminder_date', 'last_payment_ref', 'whatsapp_consent', 'source',
];

const PAYMENT_COLUMNS = [
  'reference', 'member_id', 'name', 'phone', 'plan', 'amount', 'balance', 'extra', 'mode', 'date', 'at',
  'old_expiry', 'new_expiry', 'first_payment', 'receipt_no', 'recorded_by', 'discount', 'gst_rate', 'snapshot',
];

// The member fields a payment changes, saved with the payment so a void can restore them.
export const MONEY_FIELDS = ['payment_status', 'cycle_paid', 'cycle_charge', 'cycle_discount', 'expiry_date', 'last_payment_date', 'last_payment_ref'];

function toMember(row) {
  return {
    ...row,
    plan_months: Number(row.plan_months),
    fee: Number(row.fee),
    cycle_paid: Number(row.cycle_paid),
    cycle_charge: row.cycle_charge === null || row.cycle_charge === undefined ? null : Number(row.cycle_charge),
    cycle_discount: Number(row.cycle_discount) || 0,
  };
}

// The snapshot stays on the server; clients only need to know whether a payment was voided.
function toPayment(row) {
  const { reference, snapshot, ...rest } = row;
  return { ...rest, id: reference, first_payment: Boolean(row.first_payment), voided: Boolean(row.voided_at) };
}

const placeholders = (cols) => cols.map(() => '?').join(', ');

// Runs fn inside BEGIN/COMMIT, rolling back if it throws.
export function withTransaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function listMembers(db, q = '') {
  const term = `%${q.trim()}%`;
  return db
    .prepare('SELECT * FROM members WHERE name LIKE ? OR phone LIKE ? ORDER BY name COLLATE NOCASE')
    .all(term, term)
    .map(toMember);
}

export function getMember(db, id) {
  const row = db.prepare('SELECT * FROM members WHERE member_id = ?').get(id);
  return row ? toMember(row) : undefined;
}

export function findMemberByPhone(db, phone) {
  const row = db.prepare('SELECT * FROM members WHERE phone = ?').get(phone);
  return row ? toMember(row) : undefined;
}

export function memberIds(db) {
  return new Set(db.prepare('SELECT member_id FROM members').all().map((r) => r.member_id));
}

export function insertMember(db, member) {
  db.prepare(`INSERT INTO members (${MEMBER_COLUMNS.join(', ')}) VALUES (${placeholders(MEMBER_COLUMNS)})`)
    .run(...MEMBER_COLUMNS.map((c) => member[c]));
}

export function updateMember(db, member) {
  const cols = MEMBER_COLUMNS.filter((c) => c !== 'member_id');
  db.prepare(`UPDATE members SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE member_id = ?`)
    .run(...cols.map((c) => member[c]), member.member_id);
}

export function deleteMember(db, id) {
  return db.prepare('DELETE FROM members WHERE member_id = ?').run(id).changes;
}

// Saves the member's new state and the receipt together, or neither. Receipt numbers run without
// gaps within each financial year, and are given out inside the same transaction.
export function recordPayment(db, member, receipt, { prefix = 'RCP', fy = financialYear(receipt.date) } = {}) {
  return withTransaction(db, () => {
    const key = `receiptSeq:${fy}`;
    const n = (getMeta(db, key) || 0) + 1;
    setMeta(db, key, n);
    const stored = { recorded_by: '', discount: 0, gst_rate: 0, ...receipt, receipt_no: formatReceiptNo(prefix, fy, n) };
    updateMember(db, member);
    const values = PAYMENT_COLUMNS.map((c) => {
      if (c === 'reference') return stored.id;
      if (c === 'first_payment') return Number(stored.first_payment);
      if (c === 'snapshot') return stored.snapshot ? JSON.stringify(stored.snapshot) : '';
      return stored[c];
    });
    const result = db.prepare(`INSERT INTO payments (${PAYMENT_COLUMNS.join(', ')}) VALUES (${placeholders(PAYMENT_COLUMNS)})`).run(...values);
    return getPayment(db, Number(result.lastInsertRowid));
  });
}

export function getPayment(db, seq) {
  const row = db.prepare('SELECT * FROM payments WHERE seq = ?').get(seq);
  return row ? toPayment(row) : undefined;
}

export function paymentSnapshot(db, seq) {
  const row = db.prepare('SELECT snapshot FROM payments WHERE seq = ?').get(seq);
  const snap = row?.snapshot ? JSON.parse(row.snapshot) : null;
  return snap && Object.keys(snap).length ? snap : null;
}

// The member's most recent payment that has not been voided.
export function latestActivePaymentSeq(db, memberId) {
  return db.prepare("SELECT MAX(seq) AS seq FROM payments WHERE member_id = ? AND voided_at = ''").get(memberId)?.seq ?? null;
}

// Marks the payment void and puts the member back as they were, in one transaction.
export function voidPayment(db, seq, { by, reason, member }) {
  return withTransaction(db, () => {
    db.prepare('UPDATE payments SET voided_at = ?, voided_by = ?, void_reason = ? WHERE seq = ?')
      .run(new Date().toISOString(), by, reason, seq);
    if (member) updateMember(db, member);
    return getPayment(db, seq);
  });
}

// Non-void payments for one day, added up by payment mode.
export function totalsByMode(db, date) {
  const rows = db.prepare("SELECT mode, SUM(amount) AS total, COUNT(*) AS n FROM payments WHERE date = ? AND voided_at = '' GROUP BY mode").all(date);
  const totals = {};
  let count = 0;
  for (const r of rows) { totals[r.mode] = Number(r.total); count += r.n; }
  return { totals, count };
}

// Cash recorded for the day after it was closed, which the count could not have included.
export function cashAfter(db, date, at) {
  return Number(db.prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE date = ? AND mode = 'Cash' AND voided_at = '' AND at > ?").get(date, at).total);
}

function toClosing(row) {
  return row ? { ...row, totals: JSON.parse(row.totals), counted_cash: Number(row.counted_cash), expected_cash: Number(row.expected_cash) } : null;
}

export function getClosing(db, date) {
  return toClosing(db.prepare('SELECT * FROM closings WHERE date = ?').get(date));
}

export function saveClosing(db, c) {
  db.prepare('INSERT OR REPLACE INTO closings (date, counted_cash, expected_cash, totals, note, closed_by, closed_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(c.date, c.counted_cash, c.expected_cash, JSON.stringify(c.totals), c.note, c.closed_by, c.closed_at);
  return getClosing(db, c.date);
}

export function listClosings(db, { from, to }) {
  return db.prepare('SELECT * FROM closings WHERE date >= ? AND date <= ? ORDER BY date DESC').all(from, to).map(toClosing);
}

export function addAudit(db, { username, action, memberId = '', detail = '' }) {
  db.prepare('INSERT INTO audit (at, username, action, member_id, detail) VALUES (?, ?, ?, ?, ?)')
    .run(new Date().toISOString(), username, action, memberId, detail);
}

// Newest first. Pass the last id you have as `before` to get the next page.
export function listAudit(db, { before = Number.MAX_SAFE_INTEGER, limit = 100, user = '' } = {}) {
  return user
    ? db.prepare('SELECT * FROM audit WHERE id < ? AND username = ? ORDER BY id DESC LIMIT ?').all(before, user, limit)
    : db.prepare('SELECT * FROM audit WHERE id < ? ORDER BY id DESC LIMIT ?').all(before, limit);
}

export function hasData(db) {
  return Boolean(db.prepare('SELECT EXISTS (SELECT 1 FROM members) OR EXISTS (SELECT 1 FROM payments) AS n').get().n);
}

// A voided payment frees its reference, so a payment entered wrongly can be entered again.
export function referenceUsed(db, reference) {
  return Boolean(db.prepare("SELECT 1 FROM payments WHERE lower(reference) = lower(?) AND voided_at = '' LIMIT 1").get(reference));
}

// Replaces every member and payment, e.g. when loading sample data or clearing everything.
export function replaceMembers(db, members) {
  withTransaction(db, () => {
    db.exec('DELETE FROM payments; DELETE FROM members;');
    for (const m of members) insertMember(db, m);
  });
}

// Matches each row by member_id, then by phone, like the app's CSV import.
// A row whose ID and phone point at two different members is skipped and counted.
export function upsertImported(db, rows) {
  return withTransaction(db, () => {
    let imported = 0;
    const problems = [];
    for (const row of rows) {
      const byId = getMember(db, row.member_id);
      const byPhone = findMemberByPhone(db, row.phone);
      if (byId && byPhone && byId.member_id !== byPhone.member_id) {
        problems.push(`${row.name}: the phone number already belongs to ${byPhone.name} (${byPhone.member_id}).`);
        continue;
      }
      const existing = byId || byPhone;
      if (existing) updateMember(db, { ...row, member_id: existing.member_id });
      else insertMember(db, row);
      imported += 1;
    }
    return { imported, problems };
  });
}

export function countUsers(db) {
  return db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
}

export function getUser(db, id) {
  return db.prepare('SELECT id, username, role, created_at FROM users WHERE id = ?').get(id);
}

export function listUsers(db) {
  return db.prepare('SELECT id, username, role, created_at FROM users ORDER BY username COLLATE NOCASE').all();
}

export function findUserByName(db, username) {
  return db.prepare('SELECT * FROM users WHERE username = ?').get(username);
}

export function insertUser(db, { username, passwordHash, role }) {
  const result = db.prepare('INSERT INTO users (username, password_hash, role, created_at) VALUES (?, ?, ?, ?)')
    .run(username, passwordHash, role, new Date().toISOString());
  return Number(result.lastInsertRowid);
}

export function deleteUser(db, id) {
  return withTransaction(db, () => {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    return db.prepare('DELETE FROM users WHERE id = ?').run(id).changes;
  });
}

export function setPasswordHash(db, id, passwordHash) {
  withTransaction(db, () => {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, id);
    // Changing a password signs the user out everywhere, including the old session.
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  });
}

export function insertSession(db, tokenHash, userId, expiresAt) {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, last_seen) VALUES (?, ?, ?, ?)')
    .run(tokenHash, userId, expiresAt, Date.now());
}

// Returns the user for a valid, unexpired session, or undefined. last_seen is 0 for sessions from before idle tracking.
export function findSession(db, tokenHash) {
  return db.prepare(`
    SELECT users.id, users.username, users.role, sessions.expires_at, sessions.last_seen
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).get(tokenHash, Date.now());
}

export function touchSession(db, tokenHash, at) {
  db.prepare('UPDATE sessions SET last_seen = ? WHERE token_hash = ?').run(at, tokenHash);
}

export function deleteSession(db, tokenHash) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function getMeta(db, key) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : undefined;
}

export function setMeta(db, key, value) {
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, JSON.stringify(value));
}

export function listPayments(db, { from, to }) {
  return db
    .prepare('SELECT * FROM payments WHERE date >= ? AND date <= ? ORDER BY seq DESC')
    .all(from, to)
    .map(toPayment);
}

export function getSettings(db) {
  const stored = Object.fromEntries(
    db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, JSON.parse(r.value)]),
  );
  return { ...DEFAULT_SETTINGS, ...stored };
}

export function saveSettings(db, patch) {
  const save = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries(patch)) save.run(key, JSON.stringify(value));
}
