// Monthly owner report: revenue and its trend, collections by mode, renewals and churn,
// new joins by source, and outstanding dues. Pure, so the server and tests share it.
import { addDays, addMonths, daysBetween, formatDate } from './dates.js';
import { SOURCES, balanceDue, formatRupees } from './members.js';

export const PAYMENT_MODES = ['Cash', 'UPI', 'Card', 'Razorpay'];
// Days after expiry before a member who has not renewed counts as lapsed (churned).
export const GRACE_DAYS = 7;
export const TREND_MONTHS = 6;
export const DUE_BUCKETS = [
  { label: 'Up to 30 days', max: 30 },
  { label: '31 to 60 days', max: 60 },
  { label: '61 to 90 days', max: 90 },
  { label: 'Over 90 days', max: Infinity },
];

export const isMonth = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(v ?? ''));
export const monthStart = (month) => `${month}-01`;
export const monthEnd = (month) => addDays(addMonths(monthStart(month), 1), -1);
export const shiftMonth = (month, n) => addMonths(monthStart(month), n).slice(0, 7);

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (month) => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

const pct = (part, whole) => (whole ? Math.round((part * 1000) / whole) / 10 : null);
const total = (list, key = 'amount') => list.reduce((s, p) => s + (Number(p[key]) || 0), 0);

// Payments are those loaded for the period; voided ones are ignored. `today` bounds the month in progress.
export function monthlyReport({ members, payments, month, today, gymName = 'Gym' }) {
  const from = monthStart(month);
  const to = monthEnd(month);
  const inProgress = today >= from && today <= to;
  const upTo = inProgress ? today : to;
  const live = payments.filter((p) => !p.voided);
  const between = (a, b) => live.filter((p) => p.date >= a && p.date <= b);

  // Revenue. For the month in progress, compare like with like: last month up to the same day.
  const paid = between(from, upTo);
  const revenue = total(paid);
  const prev = shiftMonth(month, -1);
  const prevUpTo = inProgress ? [addMonths(today, -1), monthEnd(prev)].sort()[0] : monthEnd(prev);
  const prevRevenue = total(between(monthStart(prev), prevUpTo));
  const trend = Array.from({ length: TREND_MONTHS }, (_, i) => {
    const m = shiftMonth(month, i - TREND_MONTHS + 1);
    return { month: m, amount: total(between(monthStart(m), m === month ? upTo : monthEnd(m))) };
  });

  const byMode = PAYMENT_MODES.map((mode) => {
    const list = paid.filter((p) => p.mode === mode);
    return { mode, amount: total(list), count: list.length, share: pct(total(list), revenue) };
  });

  // Renewals: a payment renewed a member if it moved forward an expiry that fell in this month.
  // A late renewal paid next month still counts for the month the plan ran out.
  const renewedBy = new Map();
  for (const p of live) {
    if (!p.first_payment && p.old_expiry >= from && p.old_expiry <= to && p.new_expiry > p.old_expiry) renewedBy.set(p.member_id, p);
  }
  const renewed = [...renewedBy.values()].map((p) => ({ member_id: p.member_id, name: p.name, date: p.old_expiry }));
  const lapsed = [];
  const stillDue = [];
  for (const m of members) {
    if (renewedBy.has(m.member_id) || m.expiry_date < from || m.expiry_date > to) continue;
    const row = { member_id: m.member_id, name: m.name, date: m.expiry_date };
    if (daysBetween(m.expiry_date, today) > GRACE_DAYS) lapsed.push(row);
    else stillDue.push(row);
  }
  // Members already training when the month began. Expiry only moves forward, so today's value tells.
  const activeAtStart = members.filter((m) => m.start_date < from && m.expiry_date >= from).length;
  const byDate = (a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name);
  [renewed, lapsed, stillDue].forEach((list) => list.sort(byDate));

  const joined = members
    .filter((m) => m.start_date >= from && m.start_date <= upTo)
    .sort((a, b) => a.start_date.localeCompare(b.start_date));
  const bySource = [...SOURCES, '']
    .map((source) => ({ source: source || 'Not recorded', count: joined.filter((m) => (m.source || '') === source).length }))
    .filter((s) => s.count)
    .sort((a, b) => b.count - a.count);

  const dues = duesReport(members, today);

  const report = {
    month,
    from,
    to,
    upTo,
    inProgress,
    revenue: {
      amount: revenue,
      payments: paid.length,
      discounts: total(paid, 'discount'),
      previous: { month: prev, upTo: prevUpTo, amount: prevRevenue },
      change: prevRevenue ? Math.round(((revenue - prevRevenue) * 1000) / prevRevenue) / 10 : null,
      trend,
    },
    byMode,
    renewals: {
      due: renewed.length + lapsed.length + stillDue.length,
      renewed,
      lapsed,
      stillDue,
      rate: pct(renewed.length, renewed.length + lapsed.length),
      activeAtStart,
      churnRate: pct(lapsed.length, activeAtStart),
    },
    joins: { count: joined.length, bySource, members: joined.map((m) => ({ member_id: m.member_id, name: m.name, date: m.start_date, source: m.source || '' })) },
    dues,
  };
  report.text = monthlyText(report, gymName);
  return report;
}

// Everyone who owes money now, oldest debt first. A debt dates from the start of the plan period it belongs to.
export function duesReport(members, today) {
  const list = members
    .filter((m) => balanceDue(m) > 0)
    .map((m) => {
      const since = [addMonths(m.expiry_date, -(Number(m.plan_months) || 1)), today].sort()[0];
      return { member_id: m.member_id, name: m.name, phone: m.phone, amount: balanceDue(m), since, days: daysBetween(since, today) };
    })
    .sort((a, b) => a.since.localeCompare(b.since) || b.amount - a.amount);
  const buckets = DUE_BUCKETS.map((b, i) => {
    const min = i ? DUE_BUCKETS[i - 1].max + 1 : 0;
    const rows = list.filter((d) => d.days >= min && d.days <= b.max);
    return { label: b.label, amount: total(rows), count: rows.length };
  });
  return { total: total(list), count: list.length, list, buckets };
}

function monthlyText(r, gymName) {
  const vs = r.revenue.previous.amount
    ? `${r.revenue.change >= 0 ? 'up' : 'down'} ${Math.abs(r.revenue.change)}% vs ${formatRupees(r.revenue.previous.amount)} ${r.inProgress ? `by ${formatDate(r.revenue.previous.upTo)}` : `in ${monthName(r.revenue.previous.month)}`}`
    : 'nothing collected last month to compare';
  const modes = r.byMode.filter((m) => m.amount).map((m) => `${m.mode} ${formatRupees(m.amount)}`).join(', ') || 'none';
  const sources = r.joins.bySource.map((s) => `${s.source} ${s.count}`).join(', ');
  return [
    `${gymName}: ${monthName(r.month)}${r.inProgress ? ` (to ${formatDate(r.upTo)})` : ''}`,
    `Revenue: ${formatRupees(r.revenue.amount)}, ${vs}`,
    `Collected by: ${modes}`,
    `Renewals: ${r.renewals.renewed.length} of ${r.renewals.renewed.length + r.renewals.lapsed.length}${r.renewals.rate === null ? '' : ` (${r.renewals.rate}%)`}, ${r.renewals.lapsed.length} lapsed${r.renewals.stillDue.length ? `, ${r.renewals.stillDue.length} still due` : ''}`,
    `New joins: ${r.joins.count}${sources ? ` (${sources})` : ''}`,
    `Outstanding dues: ${formatRupees(r.dues.total)} from ${r.dues.count} ${r.dues.count === 1 ? 'member' : 'members'}`,
  ].join('\n');
}
