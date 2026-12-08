import { COLUMNS, formatPhone, isValidPhone, normalizePhone } from './members.js';
import { addMonths, isISODate } from './dates.js';

function escapeCell(value) {
  const s = String(value ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Phones go out as "+91 95468 52230": Excel keeps that as text, but turns 919546852230 into
// 9.19547E+11 and loses digits when it saves. Importing strips the spaces again.
export function toCSV(rows, columns = COLUMNS) {
  const lines = [columns.join(',')];
  const cell = (row, c) => (c === 'phone' && row.phone ? formatPhone(row.phone) : row[c]);
  for (const row of rows) lines.push(columns.map((c) => escapeCell(cell(row, c))).join(','));
  return lines.join('\r\n') + '\r\n';
}

export function parseCSV(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const src = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const DATE_COLUMNS = ['start_date', 'expiry_date', 'last_payment_date', 'last_reminder_date'];

// Excel re-saves dates in the computer's format. Indian Excel uses day/month/year (08/12/2026);
// month/day is only assumed when the day would be over 12 (12/25/2026). Returns null if it is not a date.
export function parseLooseDate(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (isISODate(s)) return s;
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/) || s.match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/);
  if (!m) return null;
  let [y, mo, d] = m[1].length === 4 ? [m[1], m[2], m[3]] : [m[3], m[2], m[1]];
  if (m[1].length !== 4 && Number(mo) > 12 && Number(d) <= 12) [mo, d] = [d, mo];
  const iso = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return isISODate(iso) ? iso : null;
}

// Reads a members CSV in any column order. Missing columns get safe defaults. Rows that cannot be
// imported are returned in `problems` with the reason, instead of being dropped silently.
// `existing` lets a row keep the saved phone number when Excel has damaged it.
export function membersFromCSV(text, existing = []) {
  const [header, ...body] = parseCSV(text);
  if (!header) throw new Error('The file is empty.');
  const keys = header.map((h) => h.trim().toLowerCase());
  const missing = ['name', 'phone'].filter((k) => !keys.includes(k));
  if (!keys.includes('expiry_date') && !keys.includes('start_date')) missing.push('expiry_date or start_date');
  if (missing.length) throw new Error(`Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`);
  const byId = new Map(existing.map((m) => [m.member_id, m]));
  const rows = [];
  const problems = [];
  const notes = [];
  body.forEach((cells, i) => {
    const m = Object.fromEntries(COLUMNS.map((c) => [c, '']));
    keys.forEach((k, j) => { if (COLUMNS.includes(k)) m[k] = (cells[j] ?? '').trim(); });
    const saved = byId.get(m.member_id);
    const label = `Row ${i + 2}${m.name ? ` (${m.name})` : ''}`;
    const reasons = [];
    const rowNotes = [];

    if (!m.name) reasons.push('the name is empty');

    const rawPhone = m.phone;
    m.phone = normalizePhone(rawPhone);
    if (!isValidPhone(m.phone)) {
      const damaged = /e\+?\d/i.test(rawPhone);
      if (saved && (damaged || !rawPhone)) {
        m.phone = saved.phone;
        rowNotes.push(`${label}: kept the saved phone number, because ${damaged ? `Excel changed it to ${rawPhone}` : 'the phone was empty'}.`);
      } else if (damaged) {
        reasons.push(`Excel changed the phone to ${rawPhone} and lost digits. Type the full number again`);
      } else {
        reasons.push(rawPhone ? `the phone ${rawPhone} is not a 10-digit mobile number` : 'the phone is empty');
      }
    }

    for (const col of DATE_COLUMNS) {
      const iso = parseLooseDate(m[col]);
      if (iso === null) reasons.push(`${col.replace(/_/g, ' ')} "${m[col]}" is not a date (use 08/12/2026 or 2026-12-08)`);
      else m[col] = iso;
    }
    m.plan_months = Number(m.plan_months) || 1;
    if (!m.expiry_date && m.start_date) m.expiry_date = addMonths(m.start_date, m.plan_months);
    if (!m.expiry_date && !reasons.some((r) => r.includes('date'))) reasons.push('there is no expiry date or start date');

    m.fee = Number(m.fee) || 0;
    m.payment_status = m.payment_status || 'Pending';
    if (reasons.length) problems.push(`${label}: ${reasons.join('; ')}.`);
    else {
      rows.push(m);
      notes.push(...rowNotes);
    }
  });
  return { rows, problems, notes };
}
export function downloadFile(filename, content, type = 'text/csv;charset=utf-8') {
  const blob = new Blob(['\uFEFF' + content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
