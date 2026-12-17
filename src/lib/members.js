import { addMonths, daysBetween, isISODate } from './dates.js';

export const COLUMNS = [
  'member_id', 'name', 'phone', 'plan', 'plan_months', 'fee', 'start_date', 'expiry_date',
  'payment_status', 'cycle_paid', 'cycle_charge', 'cycle_discount', 'last_payment_date', 'last_reminder_date', 'last_payment_ref', 'whatsapp_consent', 'source',
];

export const DEFAULT_PLANS = [
  { name: 'Monthly', months: 1, fee: 1200 },
  { name: 'Quarterly', months: 3, fee: 3000 },
  { name: 'Half-yearly', months: 6, fee: 5500 },
  { name: 'Yearly', months: 12, fee: 10000 },
];

export const EXPIRING_WINDOW = 3;

// Where new members come from, for the monthly report. '' means not recorded.
export const SOURCES = ['Walk-in', 'Referral', 'Instagram', 'Facebook', 'Google', 'Other'];

export function normalizeSource(raw) {
  const s = String(raw ?? '').trim().toLowerCase().replace(/[\s_-]/g, '');
  return SOURCES.find((x) => x.toLowerCase().replace(/[\s_-]/g, '') === s) || '';
}

export function normalizePhone(raw) {
  let phone = String(raw ?? '').replace(/\D/g, '');
  if (phone.length === 11 && phone.startsWith('0')) phone = phone.slice(1);
  if (phone.length === 10) phone = '91' + phone;
  return phone;
}

export function isValidPhone(phone) {
  return /^\d{11,15}$/.test(phone);
}

export function formatPhone(phone) {
  const p = String(phone || '');
  if (p.length === 12 && p.startsWith('91')) return `+91 ${p.slice(2, 7)} ${p.slice(7)}`;
  return p ? `+${p}` : '—';
}

export function newMemberId(existingIds = new Set(), now = Date.now()) {
  let n = now;
  let id;
  do {
    id = 'GYM-' + String(n).slice(-6);
    n += 1;
  } while (existingIds.has(id));
  return id;
}

export function planMonths(planName, plans = DEFAULT_PLANS) {
  return plans.find((p) => p.name === planName)?.months || 1;
}

// The first period's charge: plan fee plus joining fee, less the joining discount.
export function joiningCharge(form) {
  return Math.max(0, (Number(form.fee) || 0) + (Number(form.joining_fee) || 0) - (Number(form.discount) || 0));
}

export function buildMember(form, { plans = DEFAULT_PLANS, existingIds, now } = {}) {
  const months = planMonths(form.plan, plans);
  const start = String(form.start_date).slice(0, 10);
  const charge = joiningCharge(form);
  return {
    member_id: newMemberId(existingIds, now),
    name: String(form.name).trim(),
    phone: normalizePhone(form.phone),
    plan: form.plan,
    plan_months: months,
    fee: Number(form.fee) || 0,
    start_date: start,
    expiry_date: addMonths(start, months),
    payment_status: charge > 0 ? 'Pending' : 'Paid',
    cycle_paid: 0,
    cycle_charge: charge,
    cycle_discount: Number(form.discount) || 0,
    last_payment_date: '',
    last_reminder_date: '',
    last_payment_ref: '',
    whatsapp_consent: form.whatsapp_consent ? 'Yes' : 'No',
    source: normalizeSource(form.source),
  };
}

const notMoney = (v) => v !== undefined && v !== '' && (Number.isNaN(Number(v)) || Number(v) < 0);

export function validateMemberForm(form) {
  const errors = {};
  if (!String(form.name || '').trim()) errors.name = 'Enter the member’s name.';
  const phone = normalizePhone(form.phone);
  if (!phone) errors.phone = 'Enter a WhatsApp number.';
  else if (!isValidPhone(phone)) errors.phone = 'Use a 10-digit mobile number, or include the country code.';
  if (!form.plan) errors.plan = 'Choose a plan.';
  if (form.fee === '' || Number.isNaN(Number(form.fee)) || Number(form.fee) < 0) errors.fee = 'Enter the fee in rupees.';
  if (!isISODate(form.start_date)) errors.start_date = 'Pick the start date.';
  if (notMoney(form.joining_fee)) errors.joining_fee = 'Enter the joining fee in rupees, or 0.';
  if (notMoney(form.discount)) errors.discount = 'Enter the discount in rupees, or 0.';
  else if ((Number(form.discount) || 0) > (Number(form.fee) || 0) + (Number(form.joining_fee) || 0)) {
    errors.discount = 'The discount cannot be more than the fee plus joining fee.';
  }
  return errors;
}

// Appends a new member, or updates the existing row with the same phone number.
export function upsertMember(members, member) {
  const idx = members.findIndex((m) => m.phone === member.phone);
  if (idx === -1) return { members: [...members, member], updated: false, member };
  const merged = { ...members[idx], ...member, member_id: members[idx].member_id };
  const next = members.slice();
  next[idx] = merged;
  return { members: next, updated: true, member: merged };
}

const isBlank = (v) => v === undefined || v === null || v === '';
const round2 = (n) => Math.round(n * 100) / 100;

// What the member owes for the current plan period: the plan fee, plus the joining fee on the
// first period, less any discount given. Rows saved before this column existed fall back to the fee.
export function chargeOf(member) {
  return isBlank(member.cycle_charge) ? Number(member.fee) || 0 : Number(member.cycle_charge) || 0;
}

// Rupees collected toward the current plan period. Rows saved before this column existed
// (or imported without it) fall back to the old Paid/Pending status.
export function paidThisCycle(member) {
  const v = member.cycle_paid;
  if (isBlank(v)) return member.payment_status === 'Paid' ? chargeOf(member) : 0;
  return Number(v) || 0;
}

export function balanceDue(member) {
  return Math.max(0, chargeOf(member) - paidThisCycle(member));
}

// Part-paid plans show what is left; everything else collects the plan fee less any extra paid.
export function amountToCollect(member) {
  return balanceDue(member) || Math.max(0, (Number(member.fee) || 0) - extraPaid(member));
}

// Money paid beyond what was owed. It is credited against the next renewal.
export function extraPaid(member) {
  return Math.max(0, paidThisCycle(member) - chargeOf(member));
}

export function isPartPaid(member) {
  return paidThisCycle(member) > 0 && balanceDue(member) > 0;
}

// Whether a payment continues the current plan period (first or part payment) or starts the next one.
export function startsNewCycle(row, today) {
  const before = paidThisCycle(row);
  const partial = before > 0 && before < chargeOf(row);
  const firstPayment = !row.last_payment_date;
  // A first payment keeps the joining expiry, unless that expiry has already passed: paying must
  // still make the member active again, so the period restarts from today.
  return !((firstPayment && row.expiry_date >= today) || partial);
}

// True when extra money paid earlier is enough for the whole next period, so renewing needs no new payment.
export function coveredByCredit(row, today, discount = 0) {
  const credit = extraPaid(row);
  return startsNewCycle(row, today) && credit > 0 && credit >= (Number(row.fee) || 0) - (Number(discount) || 0);
}

// The most discount allowed on this payment: what would otherwise be owed for the period.
export function maxDiscount(row, today) {
  if (!startsNewCycle(row, today)) return balanceDue(row);
  return !row.last_payment_date ? chargeOf(row) : Number(row.fee) || 0;
}

// Discount already given in the period this payment belongs to. A payment that starts a new
// period starts again from 0, so staff limits apply per period, not per payment.
export function discountGiven(row, today) {
  return startsNewCycle(row, today) ? 0 : Number(row.cycle_discount) || 0;
}

// Owner corrected the fee: the member owes the difference too, and their status follows.
export function withFeeChange(row, newFee) {
  const delta = (Number(newFee) || 0) - (Number(row.fee) || 0);
  if (!delta) return {};
  const charge = Math.max(0, chargeOf(row) + delta);
  return { cycle_charge: charge, payment_status: paidThisCycle(row) >= charge ? 'Paid' : 'Pending' };
}

// Part-payments: a part-paid plan already set its expiry, so later instalments don't extend it again.
// A discount lowers what is owed for the period this payment belongs to.
export function computePayment(row, ref, today, amount = amountToCollect(row), { discount = 0 } = {}) {
  if (ref && row.last_payment_ref === ref) return null;
  const charge = chargeOf(row);
  const before = paidThisCycle(row);
  const firstPayment = !row.last_payment_date;
  const renew = startsNewCycle(row, today);
  const base = row.expiry_date > today ? row.expiry_date : today;
  const newExpiry = renew ? addMonths(base, Number(row.plan_months) || 1) : row.expiry_date;
  // A new period starts with any extra paid on the previous one, so the member pays only the rest.
  // A lapsed first payment keeps its joining fee, because that period was never paid.
  const carried = renew ? Math.max(0, before - charge) : before;
  const owed = renew ? (firstPayment ? charge : Number(row.fee) || 0) : charge;
  const cycleCharge = Math.max(0, owed - (Number(discount) || 0));
  const cyclePaid = carried + (Number(amount) || 0);
  return {
    member_id: row.member_id,
    payment_status: cyclePaid >= cycleCharge ? 'Paid' : 'Pending',
    cycle_paid: cyclePaid,
    cycle_charge: cycleCharge,
    cycle_discount: (renew ? 0 : Number(row.cycle_discount) || 0) + (Number(discount) || 0),
    last_payment_date: today,
    expiry_date: newExpiry,
    last_payment_ref: ref,
  };
}

// Indian financial year (April to March), e.g. 2026-12-07 -> "2026-27".
export function financialYear(iso) {
  const [y, m] = iso.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function formatReceiptNo(prefix, fy, n) {
  return `${prefix || 'RCP'}/${fy}/${String(n).padStart(4, '0')}`;
}

// Fees are quoted including GST, so the tax is taken out of the amount, split equally into CGST and SGST.
export function gstBreakdown(amount, rate) {
  const r = Number(rate) || 0;
  if (!r) return null;
  const taxable = round2((Number(amount) * 100) / (100 + r));
  const tax = round2(Number(amount) - taxable);
  const cgst = round2(tax / 2);
  return { rate: r, taxable, cgst, sgst: round2(tax - cgst), tax };
}

export function isValidUpiId(id) {
  return /^[\w.-]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/.test(String(id || ''));
}

// Standard UPI intent link. Any UPI app can scan it as a QR, with the amount filled in.
// Spaces are %20 and the @ stays as is, because some UPI apps show '+' or '%40' literally.
export function upiLink({ upiId, payee, amount, note }) {
  const enc = (v) => encodeURIComponent(v).replace(/%40/g, '@');
  const parts = [`pa=${enc(upiId)}`, `pn=${enc(payee || '')}`, `am=${Number(amount).toFixed(2)}`, 'cu=INR'];
  if (note) parts.push(`tn=${enc(note.slice(0, 50))}`);
  return `upi://pay?${parts.join('&')}`;
}

export function daysLeft(member, today) {
  if (!isISODate(member.expiry_date)) return null;
  return daysBetween(today, member.expiry_date);
}

export function memberState(member, today) {
  const d = daysLeft(member, today);
  if (d === null) return 'unknown';
  if (d < 0) return 'expired';
  if (d <= EXPIRING_WINDOW) return 'expiring';
  return 'active';
}

export function hasConsent(member) {
  return String(member.whatsapp_consent).toLowerCase() === 'yes';
}

// Picks members whose expiry is exactly remindDays away, and whether they agreed to be messaged.
export function reminderCandidates(members, today, remindDays = [3, 0]) {
  return members
    .filter((r) => r.expiry_date && r.phone)
    .map((r) => ({ member: r, days: daysBetween(today, r.expiry_date) }))
    .filter(({ days }) => remindDays.includes(days))
    .map(({ member, days }) => ({
      member,
      days,
      sentToday: member.last_reminder_date === today,
      consent: hasConsent(member),
    }));
}

// Daily owner report: counts, pending amount, and the plain-text version.
export function dailyReport(members, today, gymName = 'Gym') {
  const rows = members.filter((r) => r.member_id);
  const active = rows.filter((r) => r.expiry_date >= today);
  const expired = rows.filter((r) => r.expiry_date && r.expiry_date < today);
  const pending = rows.filter((r) => r.payment_status === 'Pending');
  const expiring = rows.filter((r) => {
    const d = daysLeft(r, today);
    return d !== null && d >= 0 && d <= EXPIRING_WINDOW;
  });
  const pendingAmount = pending.reduce((sum, r) => sum + balanceDue(r), 0);
  const names = (list) => (list.length ? list.map((r) => r.name).join(', ') : 'Koi nahi');
  const text =
    `${gymName} report ${today}\n` +
    `Active members: ${active.length}\n` +
    `Expiring in ${EXPIRING_WINDOW} days: ${expiring.length} (${names(expiring)})\n` +
    `Expired memberships: ${expired.length} (${names(expired)})\n` +
    `Pending payments: ${pending.length} (${names(pending)})`;
  return {
    date: today,
    total: rows.length,
    active: active.length,
    expired: expired.length,
    pending: pending.length,
    expiring: expiring.length,
    pendingAmount,
    lists: { active, expired, pending, expiring },
    text,
  };
}

export function fillTemplate(template, values) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => (values[key] ?? ''));
}

export function whatsappLink(phone, text) {
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

export function formatRupees(n) {
  return '₹' + Number(n || 0).toLocaleString('en-IN');
}
