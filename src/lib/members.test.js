import { describe, expect, it } from 'vitest';
import { addMonths } from './dates.js';
import {
  amountToCollect, balanceDue, buildMember, computePayment, dailyReport, extraPaid, financialYear, gstBreakdown,
  maxDiscount, normalizePhone, reminderCandidates, upiLink, upsertMember,
} from './members.js';
import { membersFromCSV, parseLooseDate, toCSV } from './csv.js';

const base = {
  member_id: 'GYM-000001', name: 'Rohit', phone: '919000000001', plan: 'Monthly', plan_months: 1, fee: 1200,
  start_date: '2026-11-01', expiry_date: '2026-12-01', payment_status: 'Pending', last_payment_date: '',
  last_reminder_date: '', last_payment_ref: '', whatsapp_consent: 'Yes',
};

describe('addMonths', () => {
  it('clamps to month end and crosses years', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-11-15', 3)).toBe('2027-02-15');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
  });
});

describe('member entry', () => {
  it('normalises phone and computes expiry for a new member', () => {
    expect(normalizePhone('+91 98765-43210')).toBe('919876543210');
    expect(normalizePhone('09876543210')).toBe('919876543210');
    const m = buildMember({ name: ' Neha ', phone: '9876543210', plan: 'Quarterly', fee: '3000', start_date: '2026-11-30', whatsapp_consent: true });
    expect(m).toMatchObject({ name: 'Neha', phone: '919876543210', plan_months: 3, expiry_date: '2027-02-28', payment_status: 'Pending', whatsapp_consent: 'Yes' });
  });

  it('updates instead of duplicating the same phone', () => {
    const r = upsertMember([base], { ...base, member_id: 'GYM-999999', name: 'Rohit K' });
    expect(r.updated).toBe(true);
    expect(r.members).toHaveLength(1);
    expect(r.members[0]).toMatchObject({ member_id: 'GYM-000001', name: 'Rohit K' });
  });
});

describe('computePayment', () => {
  it('keeps expiry on the first payment', () => {
    expect(computePayment(base, 'p1', '2026-11-02')).toMatchObject({ payment_status: 'Paid', expiry_date: '2026-12-01', last_payment_ref: 'p1' });
  });
  it('reactivates a member whose first payment comes after expiry', () => {
    expect(computePayment(base, 'p1', '2026-12-10').expiry_date).toBe('2027-01-10');
  });
  it('extends from current expiry while active, from today once expired', () => {
    const paid = { ...base, last_payment_date: '2026-11-01' };
    expect(computePayment(paid, 'p2', '2026-11-20').expiry_date).toBe('2027-01-01');
    expect(computePayment(paid, 'p3', '2026-12-10').expiry_date).toBe('2027-01-10');
  });
  it('ignores a repeated payment reference', () => {
    expect(computePayment({ ...base, last_payment_ref: 'p1' }, 'p1', '2026-11-02')).toBeNull();
  });
  it('keeps the member pending with the rest due after a part payment', () => {
    const quarterly = { ...base, plan: 'Quarterly', plan_months: 3, fee: 3000 };
    const first = computePayment(quarterly, 'p1', '2026-11-02', 1500);
    expect(first).toMatchObject({ payment_status: 'Pending', cycle_paid: 1500, expiry_date: '2026-12-01' });
    expect(balanceDue({ ...quarterly, ...first })).toBe(1500);
    expect(amountToCollect({ ...quarterly, ...first })).toBe(1500);
  });
  it('clears the balance on the next instalment without extending expiry again', () => {
    const part = { ...base, plan: 'Quarterly', plan_months: 3, fee: 3000, last_payment_date: '2026-11-02', cycle_paid: 1500 };
    expect(computePayment(part, 'p2', '2026-11-20', 1500)).toMatchObject({ payment_status: 'Paid', cycle_paid: 3000, expiry_date: '2026-12-01' });
  });
  it('extends a fully paid plan on renewal and collects the full fee again', () => {
    const paid = { ...base, plan: 'Quarterly', plan_months: 3, fee: 3000, payment_status: 'Paid', cycle_paid: 3000, last_payment_date: '2026-11-01' };
    expect(amountToCollect(paid)).toBe(3000);
    expect(computePayment(paid, 'p3', '2026-11-20', 3000).expiry_date).toBe('2027-03-01');
  });
  it('reads legacy rows without cycle_paid from their status', () => {
    expect(balanceDue({ ...base, payment_status: 'Paid', cycle_paid: '' })).toBe(0);
    expect(balanceDue({ ...base, payment_status: 'Pending', cycle_paid: '' })).toBe(1200);
  });
  it('turns an overpayment into extra paid', () => {
    const due100 = { ...base, last_payment_date: '2026-11-01', cycle_paid: 1100 };
    const r = computePayment(due100, 'p4', '2026-11-20', 700);
    expect(r).toMatchObject({ payment_status: 'Paid', cycle_paid: 1800, expiry_date: '2026-12-01' });
    expect(extraPaid({ ...due100, ...r })).toBe(600);
  });
  it('credits extra paid against the next renewal', () => {
    const extra = { ...base, payment_status: 'Paid', cycle_paid: 1800, last_payment_date: '2026-11-20', expiry_date: '2026-12-01' };
    expect(amountToCollect(extra)).toBe(600);
    expect(computePayment(extra, 'p5', '2026-11-25', 600)).toMatchObject({ payment_status: 'Paid', cycle_paid: 1200, expiry_date: '2027-01-01' });
  });
});

describe('reminders and report', () => {
  const today = '2026-11-28';
  const rows = [
    { ...base, member_id: 'A', phone: '1', expiry_date: '2026-12-01' },
    { ...base, member_id: 'B', phone: '2', expiry_date: today, last_reminder_date: today },
    { ...base, member_id: 'C', phone: '3', expiry_date: '2026-12-05' },
    { ...base, member_id: 'D', phone: '4', expiry_date: '2026-11-01', payment_status: 'Paid' },
  ];
  it('picks members 3 days out and on expiry day, flagging ones already sent', () => {
    const c = reminderCandidates(rows, today);
    expect(c.map((x) => [x.member.member_id, x.days, x.sentToday])).toEqual([['A', 3, false], ['B', 0, true]]);
  });
  it('counts active, expired and pending', () => {
    const r = dailyReport(rows, today, 'Iron');
    expect([r.active, r.expired, r.pending, r.expiring]).toEqual([3, 1, 3, 2]);
    expect(r.text.split('\n')[0]).toBe('Iron report 2026-11-28');
  });
  it('sums what is still due on pending members, not their full fee', () => {
    const part = { ...base, member_id: 'E', phone: '5', fee: 3000, cycle_paid: 1500, last_payment_date: '2026-11-01' };
    expect(dailyReport([part], today).pendingAmount).toBe(1500);
  });
});

describe('CSV', () => {
  it('round-trips rows with commas and missing columns default safely', () => {
    const back = membersFromCSV(toCSV([{ ...base, name: 'Verma, Amit' }])).rows;
    expect(back[0]).toMatchObject({ name: 'Verma, Amit', plan_months: 1, fee: 1200 });
    const legacy = membersFromCSV('member_id,name,phone,expiry_date\nGYM-1,Amit,9876543210,2026-12-01\n').rows;
    expect(legacy[0]).toMatchObject({ phone: '919876543210', payment_status: 'Pending', whatsapp_consent: '' });
  });

  it('reads a sheet that Excel re-saved: day/month dates, damaged phones explained, saved phones kept', () => {
    const excel = '\uFEFFmember_id,name,phone,plan,plan_months,fee,start_date,expiry_date,payment_status\n'
      + 'GYM-625142,Kishlay kumar,9.19547E+11,Monthly,1,1100,08/12/2026,08/01/2027,Pending\n'
      + 'GYM-625143,Kaushik Prateek,9.19547E+11,Monthly,1,1100,08/12/2026,08/01/2027,Pending\n'
      + ',New Person,98765 43211,Monthly,1,1200,8-12-2026,,Pending\n';
    const { rows, problems, notes } = membersFromCSV(excel, [{ member_id: 'GYM-625142', phone: '919546852230' }]);
    expect(rows.map((r) => [r.name, r.phone, r.start_date, r.expiry_date])).toEqual([
      ['Kishlay kumar', '919546852230', '2026-12-08', '2027-01-08'],
      ['New Person', '919876543211', '2026-12-08', '2027-01-08'],
    ]);
    expect(notes[0]).toMatch(/kept the saved phone/);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/Row 3 \(Kaushik Prateek\): Excel changed the phone/);
  });

  it('reads US-style dates only when the day cannot be a month', () => {
    expect(parseLooseDate('25/12/2026')).toBe('2026-12-25');
    expect(parseLooseDate('12/25/2026')).toBe('2026-12-25');
    expect(parseLooseDate('31/02/2026')).toBeNull();
    expect(parseLooseDate('soon')).toBeNull();
  });
});

describe('joining fee, discounts and receipts', () => {
  it('charges the joining fee less discount on the first period only', () => {
    const m = buildMember({ name: 'A', phone: '9876543210', plan: 'Monthly', fee: 1200, joining_fee: 500, discount: 200, start_date: '2026-11-01' });
    expect(m).toMatchObject({ cycle_charge: 1500, payment_status: 'Pending' });
    expect(balanceDue(m)).toBe(1500);
    const paid = { ...m, ...computePayment(m, 'p1', '2026-11-02', 1500) };
    expect(paid).toMatchObject({ payment_status: 'Paid', expiry_date: '2026-12-01' });
    const renewed = computePayment(paid, 'p2', '2026-11-25', 1200);
    expect(renewed).toMatchObject({ cycle_charge: 1200, payment_status: 'Paid', expiry_date: '2027-01-01' });
  });

  it('keeps the joining fee when a lapsed first payment restarts the period', () => {
    const m = { ...base, cycle_charge: 1700 };
    expect(computePayment(m, 'p1', '2026-12-10', 1700)).toMatchObject({ cycle_charge: 1700, payment_status: 'Paid', expiry_date: '2027-01-10' });
  });

  it('applies a renewal discount to the new period, capped at what is owed', () => {
    const paid = { ...base, payment_status: 'Paid', cycle_paid: 1200, cycle_charge: 1200, last_payment_date: '2026-11-01' };
    expect(maxDiscount(paid, '2026-11-20')).toBe(1200);
    expect(computePayment(paid, 'p2', '2026-11-20', 1000, { discount: 200 })).toMatchObject({ cycle_charge: 1000, payment_status: 'Paid' });
    const part = { ...base, cycle_paid: 500, cycle_charge: 1200, last_payment_date: '2026-11-01' };
    expect(maxDiscount(part, '2026-11-20')).toBe(700);
  });

  it('uses the April–March financial year and takes inclusive GST out of the amount', () => {
    expect(financialYear('2026-12-07')).toBe('2026-27');
    expect(financialYear('2027-03-31')).toBe('2026-27');
    expect(financialYear('2027-04-01')).toBe('2027-28');
    expect(gstBreakdown(1180, 18)).toEqual({ rate: 18, taxable: 1000, cgst: 90, sgst: 90, tax: 180 });
    expect(gstBreakdown(1200, 0)).toBeNull();
  });

  it('builds a UPI link with the amount filled in', () => {
    expect(upiLink({ upiId: 'gym@okaxis', payee: 'Iron Gym', amount: 1200, note: 'GYM-1 fee' }))
      .toBe('upi://pay?pa=gym@okaxis&pn=Iron%20Gym&am=1200.00&cu=INR&tn=GYM-1%20fee');
  });
});
