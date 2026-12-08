import { describe, expect, it } from 'vitest';
import { duesReport, monthlyReport } from './reports.js';

const TODAY = '2026-12-07';
const member = (id, start, expiry, extra = {}) => ({
  member_id: id, name: id, phone: `9190000000${id.length}`, plan: 'Monthly', plan_months: 1, fee: 1200,
  start_date: start, expiry_date: expiry, payment_status: 'Paid', cycle_paid: 1200, cycle_charge: 1200, source: '', ...extra,
});
const pay = (memberId, date, amount, mode, oldExpiry, newExpiry, extra = {}) => ({
  member_id: memberId, name: memberId, date, amount, mode, old_expiry: oldExpiry, new_expiry: newExpiry, first_payment: false, discount: 0, voided: false, ...extra,
});

const members = [
  member('A', '2026-06-03', '2027-01-03'),
  member('B', '2026-10-20', '2026-11-20', { source: 'Instagram', payment_status: 'Pending', cycle_paid: 0 }),
  member('C', '2026-10-30', '2026-11-30'),
  member('D', '2026-09-10', '2026-12-31'),
  member('E', '2026-11-03', '2026-12-03', { source: 'Referral' }),
  member('F', '2026-08-21', '2026-12-21'),
  member('G', '2026-11-15', '2026-12-15', { payment_status: 'Pending', cycle_paid: 500, cycle_charge: 1500 }),
];
const payments = [
  pay('A', '2026-12-02', 1200, 'Cash', '2026-12-03', '2027-01-03'),
  pay('D', '2026-12-01', 1000, 'UPI', '2026-11-10', '2026-12-31', { discount: 200 }),
  pay('E', '2026-11-03', 900, 'UPI', '2026-12-03', '2026-12-03', { first_payment: true }),
  pay('F', '2026-11-20', 2000, 'Cash', '2026-11-21', '2026-12-21'),
  pay('B', '2026-12-05', 500, 'Card', '2026-11-20', '2026-12-20', { voided: true }),
];

describe('monthly report', () => {
  it('compares the month so far with last month up to the same day, and splits it by mode', () => {
    const r = monthlyReport({ members, payments, month: '2026-12', today: TODAY });
    expect(r.revenue).toMatchObject({ amount: 2200, payments: 2, discounts: 200, change: 144.4 });
    expect(r.revenue.previous).toEqual({ month: '2026-11', upTo: '2026-11-07', amount: 900 });
    expect(r.byMode.map((m) => [m.mode, m.amount])).toEqual([['Cash', 1200], ['UPI', 1000], ['Card', 0], ['Razorpay', 0]]);
    expect(r.revenue.trend.map((t) => t.amount)).toEqual([0, 0, 0, 0, 2900, 2200]);
    expect(r.text).toMatch(/Revenue: ₹2,200, up 144.4% vs ₹900 by 7 Nov 2026/);
  });

  it('counts renewals (late ones too), lapses after the grace days, and churn', () => {
    const r = monthlyReport({ members, payments, month: '2026-11', today: TODAY });
    expect(r.renewals.renewed.map((x) => x.member_id).sort()).toEqual(['D', 'F']);
    expect(r.renewals.lapsed.map((x) => x.member_id)).toEqual(['B']);
    expect(r.renewals.stillDue.map((x) => x.member_id)).toEqual(['C']);
    expect(r.renewals).toMatchObject({ rate: 66.7, activeAtStart: 5, churnRate: 20 });
    expect(r.revenue).toMatchObject({ amount: 2900, change: null });
  });

  it('counts new joins by where they came from', () => {
    const r = monthlyReport({ members, payments, month: '2026-11', today: TODAY });
    expect(r.joins.count).toBe(2);
    expect(r.joins.bySource).toEqual([{ source: 'Referral', count: 1 }, { source: 'Not recorded', count: 1 }]);
  });

  it('lists dues oldest first, aged from the start of the unpaid period', () => {
    const d = duesReport(members, TODAY);
    expect(d.list.map((x) => [x.member_id, x.amount, x.since, x.days])).toEqual([
      ['B', 1200, '2026-10-20', 48],
      ['G', 1000, '2026-11-15', 22],
    ]);
    expect(d.total).toBe(2200);
    expect(d.buckets.map((b) => b.amount)).toEqual([1000, 1200, 0, 0]);
  });
});
