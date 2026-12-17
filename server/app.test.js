import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { createApp } from './app.js';
import { openDatabase } from './db.js';
import * as repo from './repository.js';
import { hashToken } from './auth.js';
import { listBackups, writeBackup } from './backups.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TODAY = '2026-12-07';
const OWNER = { username: 'owner', password: 'owner-pass-1' };

let server;
let base;
let db;
let cookie = '';

beforeAll(async () => {
  db = openDatabase(':memory:');
  const app = createApp({ db, now: () => TODAY });
  server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const setup = await fetch(`${base}/api/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gym-web' },
    body: JSON.stringify(OWNER),
  });
  cookie = setup.headers.get('set-cookie').split(';')[0];
});

afterAll(() => {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(resolve));
});

// Calls the API as the signed-in owner, or as another session cookie if given.
async function api(method, path, body, sessionCookie = cookie) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gym-web', Cookie: sessionCookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function addMember(fields) {
  const res = await api('POST', '/members', fields);
  expect(res.status).toBe(201);
  return res.body.member;
}

describe('access', () => {
  it('leaves health open, but the API needs a signed-in session', async () => {
    expect((await fetch(`${base}/api/health`)).status).toBe(200);
    expect((await api('GET', '/members', undefined, '')).status).toBe(401);
    expect((await api('GET', '/members', undefined, 'gym_session=not-a-real-token')).status).toBe(401);
  });

  it('blocks state-changing requests that do not carry the web app header', async () => {
    const res = await fetch(`${base}/api/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'Blocked' }),
    });
    expect(res.status).toBe(403);
  });

  it('reports the signed-in user, and setup is closed once an account exists', async () => {
    const status = await api('GET', '/auth/status', undefined, cookie);
    expect(status.body).toMatchObject({ setupRequired: false, user: { username: 'owner', role: 'owner' } });
    const again = await api('POST', '/auth/setup', { username: 'intruder', password: 'another-pass-1' }, '');
    expect(again.status).toBe(409);
  });

  it('tells the sign-in screen which gym it is for, without needing a session', async () => {
    const status = await api('GET', '/auth/status', undefined, '');
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({ setupRequired: false, user: null, gymName: expect.any(String) });
  });

  it('rejects a wrong password and accepts the right one', async () => {
    const login = (body) => fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gym-web' },
      body: JSON.stringify(body),
    });
    expect((await login({ username: 'owner', password: 'wrong-password' })).status).toBe(401);
    expect((await login({ username: 'nobody', password: 'wrong-password' })).status).toBe(401);
    const ok = await login(OWNER);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('set-cookie')).toMatch(/HttpOnly/);
    expect(ok.headers.get('set-cookie')).toMatch(/SameSite=Strict/);
  });

  it('signs out by ending the session on the server', async () => {
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gym-web' },
      body: JSON.stringify(OWNER),
    });
    const mine = login.headers.get('set-cookie').split(';')[0];
    expect((await api('GET', '/members', undefined, mine)).status).toBe(200);
    await api('POST', '/auth/logout', undefined, mine);
    expect((await api('GET', '/members', undefined, mine)).status).toBe(401);
  });
});

describe('staff accounts', () => {
  it('lets the owner add a staff member, who can work but cannot manage accounts', async () => {
    const created = await api('POST', '/users', { username: 'front.desk', password: 'desk-pass-1', role: 'staff' });
    expect(created.status).toBe(201);

    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gym-web' },
      body: JSON.stringify({ username: 'front.desk', password: 'desk-pass-1' }),
    });
    const staffCookie = login.headers.get('set-cookie').split(';')[0];

    expect((await api('GET', '/members', undefined, staffCookie)).status).toBe(200);
    expect((await api('GET', '/users', undefined, staffCookie)).status).toBe(403);
    expect((await api('POST', '/users', { username: 'x.y', password: 'long-enough-1', role: 'owner' }, staffCookie)).status).toBe(403);
  });

  it('does not let the owner remove their own account, and removes a staff account', async () => {
    const list = await api('GET', '/users');
    const me = list.body.users.find((u) => u.username === 'owner');
    expect((await api('DELETE', `/users/${me.id}`)).status).toBe(400);

    const staff = list.body.users.find((u) => u.username === 'front.desk');
    expect((await api('DELETE', `/users/${staff.id}`)).status).toBe(204);
    expect((await api('GET', '/users')).body.users.map((u) => u.username)).not.toContain('front.desk');
  });

  it('rejects a wrong current password when changing it', async () => {
    const res = await api('POST', '/account/password', { current: 'wrong-current', newPassword: 'new-pass-123' });
    expect(res.status).toBe(400);
  });
});

describe('members', () => {
  it('adds a member with a normalised phone and the plan expiry', async () => {
    const m = await addMember({ name: 'Piyush', phone: '9876543210', plan: 'Quarterly', fee: 3000, start_date: TODAY, whatsapp_consent: true });
    expect(m).toMatchObject({ phone: '919876543210', plan_months: 3, expiry_date: '2027-03-07', payment_status: 'Pending', whatsapp_consent: 'Yes' });
  });

  it('updates the same phone number instead of duplicating it', async () => {
    await addMember({ name: 'Dup One', phone: '9000000100', plan: 'Monthly', fee: 1200, start_date: TODAY });
    const res = await api('POST', '/members', { name: 'Dup Two', phone: '9000000100', plan: 'Monthly', fee: 1200, start_date: TODAY });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ updated: true, member: { name: 'Dup Two' } });
    const found = await api('GET', '/members?q=9000000100');
    expect(found.body.members).toHaveLength(1);
  });

  it('returns field errors for bad input', async () => {
    const res = await api('POST', '/members', { name: '', phone: '12', plan: 'Gold', fee: '', start_date: 'nope' });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.errors)).toEqual(expect.arrayContaining(['name', 'phone', 'plan', 'fee', 'start_date']));
  });

  it('recalculates the expiry when the plan changes on edit', async () => {
    const m = await addMember({ name: 'Plan Change', phone: '9000000200', plan: 'Monthly', fee: 1200, start_date: TODAY });
    const res = await api('PATCH', `/members/${m.member_id}`, { plan: 'Yearly', fee: 10000 });
    expect(res.status).toBe(200);
    expect(res.body.member).toMatchObject({ plan_months: 12, expiry_date: '2027-12-07', fee: 10000 });
  });

  it('blocks a phone number already used by another member on edit', async () => {
    const a = await addMember({ name: 'Clash A', phone: '9000000300', plan: 'Monthly', fee: 1200, start_date: TODAY });
    await addMember({ name: 'Clash B', phone: '9000000301', plan: 'Monthly', fee: 1200, start_date: TODAY });
    const res = await api('PATCH', `/members/${a.member_id}`, { phone: '9000000301' });
    expect(res.status).toBe(409);
  });
});

describe('payments', () => {
  it('leaves the rest due after a part payment, then clears it without moving the expiry', async () => {
    const m = await addMember({ name: 'Part Payer', phone: '9000000400', plan: 'Quarterly', fee: 3000, start_date: TODAY });

    const first = await api('POST', `/members/${m.member_id}/payments`, { amount: 1000, mode: 'Cash' });
    expect(first.status).toBe(201);
    expect(first.body.receipt).toMatchObject({ amount: 1000, balance: 2000, extra: 0 });
    expect(first.body.member).toMatchObject({ payment_status: 'Pending', expiry_date: '2027-03-07' });

    const second = await api('POST', `/members/${m.member_id}/payments`, { amount: 2000, mode: 'UPI' });
    expect(second.body.member).toMatchObject({ payment_status: 'Paid', expiry_date: '2027-03-07' });
  });

  it('credits extra paid to the next renewal', async () => {
    const m = await addMember({ name: 'Extra Payer', phone: '9000000500', plan: 'Monthly', fee: 1200, start_date: '2026-11-07' });

    await api('POST', `/members/${m.member_id}/payments`, { amount: 1100, mode: 'Cash' });
    const over = await api('POST', `/members/${m.member_id}/payments`, { amount: 700, mode: 'Cash' });
    expect(over.body.receipt).toMatchObject({ balance: 0, extra: 600 });

    const renewal = await api('POST', `/members/${m.member_id}/payments`, { amount: 600, mode: 'Cash' });
    expect(renewal.body.member).toMatchObject({ payment_status: 'Paid', cycle_paid: 1200, expiry_date: '2027-01-07' });
  });

  it('refuses a repeated reference', async () => {
    const m = await addMember({ name: 'Repeat Ref', phone: '9000000600', plan: 'Monthly', fee: 1200, start_date: TODAY });
    const body = { amount: 500, mode: 'UPI', ref: 'UPI-REPEAT-1' };
    expect((await api('POST', `/members/${m.member_id}/payments`, body)).status).toBe(201);
    expect((await api('POST', `/members/${m.member_id}/payments`, body)).status).toBe(409);
  });

  it('needs a Razorpay link ID for Razorpay payments', async () => {
    const m = await addMember({ name: 'Razor', phone: '9000000700', plan: 'Monthly', fee: 1200, start_date: TODAY });
    const res = await api('POST', `/members/${m.member_id}/payments`, { amount: 1200, mode: 'Razorpay' });
    expect(res.status).toBe(400);
    expect(res.body.errors).toHaveProperty('ref');
  });

  it('keeps payment history after a member is deleted', async () => {
    const m = await addMember({ name: 'Gone Soon', phone: '9000000800', plan: 'Monthly', fee: 1200, start_date: TODAY });
    await api('POST', `/members/${m.member_id}/payments`, { amount: 1200, mode: 'Cash', ref: 'CASH-GONE-1' });
    expect((await api('DELETE', `/members/${m.member_id}`)).status).toBe(204);
    const payments = await api('GET', `/payments?from=${TODAY}&to=${TODAY}`);
    expect(payments.body.payments.map((p) => p.id)).toContain('CASH-GONE-1');
  });
});

describe('reminders and report', () => {
  it('only reminds members who consented', async () => {
    const m = await addMember({ name: 'No Consent', phone: '9000000900', plan: 'Monthly', fee: 1200, start_date: '2026-11-07', whatsapp_consent: false });
    expect((await api('POST', `/members/${m.member_id}/reminder`)).status).toBe(409);

    await api('POST', `/members/${m.member_id}/consent`, { consent: true });
    const sent = await api('POST', `/members/${m.member_id}/reminder`);
    expect(sent.body.member.last_reminder_date).toBe(TODAY);
  });

  it('lists members whose expiry is due for a reminder today', async () => {
    const m = await addMember({ name: 'Due Today', phone: '9000001000', plan: 'Monthly', fee: 1200, start_date: '2026-11-07', whatsapp_consent: true });
    const res = await api('GET', `/reminders?date=${TODAY}`);
    expect(res.body.reminders.map((r) => r.member.member_id)).toContain(m.member_id);
  });

  it('counts only what is still due in the pending amount', async () => {
    const before = (await api('GET', `/reports/daily?date=${TODAY}`)).body.pendingAmount;
    const m = await addMember({ name: 'Report Part', phone: '9000001100', plan: 'Quarterly', fee: 3000, start_date: TODAY });
    await api('POST', `/members/${m.member_id}/payments`, { amount: 1000, mode: 'Cash' });
    const after = (await api('GET', `/reports/daily?date=${TODAY}`)).body.pendingAmount;
    expect(after - before).toBe(2000);
  });
});

describe('startup, import and sample data', () => {
  it('loads everything the app needs in one bootstrap call', async () => {
    const res = await api('GET', '/bootstrap');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({
      members: expect.any(Array),
      payments: expect.any(Array),
      paymentsFrom: '2026-10-01',
      settings: expect.objectContaining({ gymName: expect.any(String), remindDays: expect.any(Array) }),
      isSample: expect.any(Boolean),
    }));
  });

  it('keeps older payments out of startup, but serves them by month', async () => {
    const m = await addMember({ name: 'Old Payer', phone: '9000003000', plan: 'Monthly', fee: 1200, start_date: '2026-08-01' });
    repo.recordPayment(db, { ...m, payment_status: 'Paid', cycle_paid: 1200, last_payment_date: '2026-08-15' }, {
      id: 'OLD-AUG-1', member_id: m.member_id, name: m.name, phone: m.phone, plan: m.plan, amount: 1200, balance: 0, extra: 0,
      mode: 'Cash', date: '2026-08-15', at: '2026-08-15T10:00:00.000Z', old_expiry: m.expiry_date, new_expiry: '2026-09-01', first_payment: false,
    });

    const boot = await api('GET', '/bootstrap');
    expect(boot.body.payments.map((p) => p.id)).not.toContain('OLD-AUG-1');

    const aug = await api('GET', '/payments?from=2026-08-01&to=2026-08-31');
    expect(aug.body.payments.map((p) => p.id)).toContain('OLD-AUG-1');
  });

  it('imports CSV rows: new members are added, and a known phone updates the existing member', async () => {
    const existing = await addMember({ name: 'Import Target', phone: '9000002000', plan: 'Monthly', fee: 1200, start_date: TODAY });
    const rows = [
      { member_id: '', name: 'Import New', phone: '9000002001', plan: 'Monthly', plan_months: 1, fee: 1200, start_date: '2026-11-07', expiry_date: '2026-12-07', payment_status: 'Pending', cycle_paid: '', whatsapp_consent: 'Yes' },
      { member_id: 'GYM-ZZZZZZ', name: 'Import Renamed', phone: '9000002000', plan: 'Monthly', plan_months: 1, fee: 1200, start_date: TODAY, expiry_date: '2027-01-07', payment_status: 'Pending', cycle_paid: '', whatsapp_consent: 'No' },
      { member_id: 'GYM-BAD', name: '', phone: '12', expiry_date: 'nope' },
    ];
    const res = await api('POST', '/members/import', { rows });
    expect(res.body).toMatchObject({ imported: 2, skipped: 1 });
    expect(res.body.problems[0]).toMatch(/needs a name/);

    const renamed = await api('GET', `/members/${existing.member_id}`);
    expect(renamed.body.member).toMatchObject({ name: 'Import Renamed', expiry_date: '2027-01-07', whatsapp_consent: 'No' });
    const created = await api('GET', '/members?q=Import%20New');
    expect(created.body.members[0]).toMatchObject({ phone: '919000002001', whatsapp_consent: 'Yes', cycle_paid: 0 });
  });

  it('moves what a member owes when an imported sheet changes the fee', async () => {
    const m = await addMember({ name: 'Sheet Fee', phone: '9000002002', plan: 'Monthly', fee: 1200, start_date: TODAY });
    const res = await api('POST', '/members/import', { rows: [{ ...m, fee: 1100 }] });
    expect(res.body.imported).toBe(1);
    expect((await api('GET', `/members/${m.member_id}`)).body.member).toMatchObject({ fee: 1100, cycle_charge: 1100 });
  });

  it('loads sample members and clears everything', async () => {
    await api('POST', '/admin/clear');
    const sample = await api('POST', '/admin/sample');
    expect(sample.body.members.length).toBeGreaterThan(0);
    const boot = await api('GET', '/bootstrap');
    expect(boot.body).toMatchObject({ isSample: true, payments: [] });

    expect((await api('POST', '/admin/clear')).status).toBe(204);
    const cleared = await api('GET', '/bootstrap');
    expect(cleared.body).toMatchObject({ members: [], payments: [], isSample: false });
  });
});

describe('settings', () => {
  it('rejects a bad reminder schedule and saves a good one', async () => {
    expect((await api('PUT', '/settings', { remindDays: [3, 40] })).status).toBe(400);
    const ok = await api('PUT', '/settings', { remindDays: [3, 0], gymName: 'Iron House' });
    expect(ok.status).toBe(200);
    expect(ok.body.settings).toMatchObject({ remindDays: [3, 0], gymName: 'Iron House' });
  });
});

describe('money controls', () => {
  let staff;

  beforeAll(async () => {
    await api('POST', '/users', { username: 'counter.staff', password: 'counter-pass-1', role: 'staff' });
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gym-web' },
      body: JSON.stringify({ username: 'counter.staff', password: 'counter-pass-1' }),
    });
    staff = login.headers.get('set-cookie').split(';')[0];
    await api('PUT', '/settings', { joiningFee: 500, maxStaffDiscount: 100 });
  });

  it('keeps deleting, importing, wiping data and settings with the owner', async () => {
    const m = await addMember({ name: 'Locked Member', phone: '9000005001', plan: 'Monthly', fee: 1200, start_date: TODAY });
    expect((await api('DELETE', `/members/${m.member_id}`, undefined, staff)).status).toBe(403);
    expect((await api('POST', '/members/import', { rows: [] }, staff)).status).toBe(403);
    expect((await api('POST', '/admin/clear', undefined, staff)).status).toBe(403);
    expect((await api('POST', '/admin/sample', undefined, staff)).status).toBe(403);
    expect((await api('PUT', '/settings', { gymName: 'Staff Gym' }, staff)).status).toBe(403);
    expect((await api('GET', `/members/${m.member_id}`)).status).toBe(200);
  });

  it('lets staff fix a name, but not the fee, plan or dates', async () => {
    const m = await addMember({ name: 'Edit Me', phone: '9000005002', plan: 'Monthly', fee: 1200, start_date: TODAY });
    expect((await api('PATCH', `/members/${m.member_id}`, { name: 'Edited Name' }, staff)).status).toBe(200);
    expect((await api('PATCH', `/members/${m.member_id}`, { fee: 100 }, staff)).status).toBe(403);
    expect((await api('PATCH', `/members/${m.member_id}`, { expiry_date: '2030-01-01' }, staff)).status).toBe(403);
    expect((await api('PATCH', `/members/${m.member_id}`, { expiry_date: '2030-01-01' })).status).toBe(200);
  });

  it('holds staff to the plan fee, the joining fee and the discount limit', async () => {
    const base = { name: 'New Joiner', phone: '9000005003', plan: 'Monthly', start_date: TODAY };
    expect((await api('POST', '/members', { ...base, fee: 800 }, staff)).body.errors.fee).toMatch(/Only the owner/);
    expect((await api('POST', '/members', { ...base, fee: 1200, joining_fee: 0 }, staff)).body.errors.joining_fee).toMatch(/Only the owner/);
    expect((await api('POST', '/members', { ...base, fee: 1200, discount: 300 }, staff)).body.errors.discount).toMatch(/up to ₹100/);
    const ok = await api('POST', '/members', { ...base, fee: 1200, discount: 100 }, staff);
    expect(ok.status).toBe(201);
    expect(ok.body.member).toMatchObject({ cycle_charge: 1600, payment_status: 'Pending' });
    const again = await api('POST', '/members', { ...base, name: 'Overwrite', fee: 1200 }, staff);
    expect(again.status).toBe(409);
  });

  it('numbers receipts, records who took them, and tracks the balance after a part payment', async () => {
    const m = await addMember({ name: 'Part Payer', phone: '9000005004', plan: 'Monthly', fee: 1200, start_date: TODAY });
    expect(m.cycle_charge).toBe(1700);
    const first = await api('POST', `/members/${m.member_id}/payments`, { amount: 1000, mode: 'Cash' }, staff);
    expect(first.status).toBe(201);
    expect(first.body.receipt).toMatchObject({ recorded_by: 'counter.staff', balance: 700, receipt_no: expect.stringMatching(/^RCP\/2026-27\/\d{4}$/) });
    const second = await api('POST', `/members/${m.member_id}/payments`, { amount: 700, mode: 'UPI' });
    expect(second.body.member).toMatchObject({ payment_status: 'Paid', expiry_date: m.expiry_date });
    const n = (r) => Number(r.split('/').pop());
    expect(n(second.body.receipt.receipt_no)).toBe(n(first.body.receipt.receipt_no) + 1);
  });

  it('caps renewal discounts for staff', async () => {
    const m = await addMember({ name: 'Renewer', phone: '9000005005', plan: 'Monthly', fee: 1200, start_date: TODAY, joining_fee: 0 });
    await api('POST', `/members/${m.member_id}/payments`, { amount: 1200, mode: 'Cash' });
    const big = await api('POST', `/members/${m.member_id}/payments`, { amount: 900, discount: 300, mode: 'Cash' }, staff);
    expect(big.body.errors.discount).toMatch(/up to ₹100/);
    const owner = await api('POST', `/members/${m.member_id}/payments`, { amount: 900, discount: 300, mode: 'Cash' });
    expect(owner.body.member).toMatchObject({ payment_status: 'Paid', cycle_charge: 900, expiry_date: '2027-02-07' });
  });

  it('lets only the owner void the newest payment, with a reason, and restores the member', async () => {
    const m = await addMember({ name: 'Voided', phone: '9000005006', plan: 'Monthly', fee: 1200, start_date: TODAY, joining_fee: 0 });
    const p1 = (await api('POST', `/members/${m.member_id}/payments`, { amount: 1200, mode: 'Cash' })).body.receipt;
    const p2 = (await api('POST', `/members/${m.member_id}/payments`, { amount: 1200, mode: 'Cash' })).body.receipt;
    expect((await api('POST', `/payments/${p2.seq}/void`, { reason: 'typo' }, staff)).status).toBe(403);
    expect((await api('POST', `/payments/${p2.seq}/void`, { reason: '' })).status).toBe(400);
    expect((await api('POST', `/payments/${p1.seq}/void`, { reason: 'wrong member' })).status).toBe(409);
    const v = await api('POST', `/payments/${p2.seq}/void`, { reason: 'entered twice' });
    expect(v.status).toBe(200);
    expect(v.body.payment).toMatchObject({ voided: true, voided_by: 'owner', void_reason: 'entered twice' });
    expect(v.body.member).toMatchObject({ expiry_date: m.expiry_date, payment_status: 'Paid', cycle_paid: 1200 });
    expect((await api('POST', `/payments/${p2.seq}/void`, { reason: 'again' })).status).toBe(409);
  });

  it('runs a blind cash count: staff never see the expected figure, the owner sees the difference', async () => {
    const day = TODAY;
    const ownerView = (await api('GET', `/closings/${day}`)).body;
    const staffView = (await api('GET', `/closings/${day}`, undefined, staff)).body;
    expect(staffView).not.toHaveProperty('expectedCash');
    expect(staffView).not.toHaveProperty('totals');
    const submitted = await api('POST', `/closings/${day}`, { counted_cash: ownerView.expectedCash - 200, note: 'short?' }, staff);
    expect(submitted.status).toBe(201);
    expect(submitted.body.closing).not.toHaveProperty('expected_cash');
    expect((await api('POST', `/closings/${day}`, { counted_cash: 0 }, staff)).status).toBe(409);
    const owner = (await api('GET', `/closings/${day}`)).body;
    expect(owner.closing).toMatchObject({ closed_by: 'counter.staff', expected_cash: ownerView.expectedCash });
    expect(owner.closing.counted_cash - owner.closing.expected_cash).toBe(-200);
    expect((await api('POST', '/closings/2999-01-01', { counted_cash: 0 })).status).toBe(400);
  });

  it('keeps an activity log the owner can read and staff cannot', async () => {
    expect((await api('GET', '/audit', undefined, staff)).status).toBe(403);
    const log = await api('GET', '/audit?limit=200');
    const actions = log.body.entries.map((e) => `${e.username}:${e.action}`);
    expect(actions).toEqual(expect.arrayContaining([
      'counter.staff:payment.record', 'owner:payment.void', 'counter.staff:closing.submit', 'owner:settings.change', 'counter.staff:member.add',
    ]));
    const staffOnly = await api('GET', '/audit?user=counter.staff');
    expect(staffOnly.body.entries.every((e) => e.username === 'counter.staff')).toBe(true);
  });
});

describe('money control gaps', () => {
  let staff;
  beforeAll(async () => {
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gym-web' },
      body: JSON.stringify({ username: 'counter.staff', password: 'counter-pass-1' }),
    });
    staff = login.headers.get('set-cookie').split(';')[0];
    await api('PUT', '/settings', { joiningFee: 0, maxStaffDiscount: 100 });
  });

  it('moves what the member owes when the owner corrects the fee', async () => {
    const m = await addMember({ name: 'Fee Fix', phone: '9000006001', plan: 'Monthly', fee: 1200, start_date: TODAY });
    const res = await api('PATCH', `/members/${m.member_id}`, { fee: 1000 });
    expect(res.body.member).toMatchObject({ fee: 1000, cycle_charge: 1000, payment_status: 'Pending' });
    await api('POST', `/members/${m.member_id}/payments`, { amount: 1000, mode: 'Cash' });
    const up = await api('PATCH', `/members/${m.member_id}`, { fee: 1200 });
    expect(up.body.member).toMatchObject({ cycle_charge: 1200, payment_status: 'Pending' });
  });

  it('refuses to void a payment that has no saved "before" state, instead of half-undoing it', async () => {
    const m = await addMember({ name: 'Legacy Pay', phone: '9000006002', plan: 'Monthly', fee: 1200, start_date: TODAY });
    const saved = repo.recordPayment(db, { ...m, payment_status: 'Paid', cycle_paid: 1200, last_payment_date: TODAY }, {
      id: 'LEGACY-1', member_id: m.member_id, name: m.name, phone: m.phone, plan: m.plan, amount: 1200, balance: 0, extra: 0,
      mode: 'Cash', date: TODAY, at: new Date().toISOString(), old_expiry: m.expiry_date, new_expiry: m.expiry_date, first_payment: true,
    });
    const res = await api('POST', `/payments/${saved.seq}/void`, { reason: 'test legacy' });
    expect(res.status).toBe(409);
    expect((await api('GET', `/payments/${saved.seq}`)).body.payment.voided).toBe(false);
  });

  it('adds up staff discounts over a period, so part payments cannot each take the full discount', async () => {
    const m = await addMember({ name: 'Stacker', phone: '9000006003', plan: 'Monthly', fee: 1200, start_date: TODAY });
    expect((await api('POST', `/members/${m.member_id}/payments`, { amount: 300, discount: 100, mode: 'Cash' }, staff)).status).toBe(201);
    const again = await api('POST', `/members/${m.member_id}/payments`, { amount: 300, discount: 100, mode: 'Cash' }, staff);
    expect(again.body.errors.discount).toMatch(/already given/);
    expect((await api('POST', `/members/${m.member_id}/payments`, { amount: 300, mode: 'Cash' }, staff)).status).toBe(201);
  });

  it('keeps staff start dates near today, so they cannot hand out free months', async () => {
    const res = await api('POST', '/members', { name: 'Future', phone: '9000006004', plan: 'Monthly', fee: 1200, start_date: '2027-02-07' }, staff);
    expect(res.body.errors.start_date).toMatch(/7 days/);
    expect((await api('POST', '/members', { name: 'Future', phone: '9000006004', plan: 'Monthly', fee: 1200, start_date: '2027-02-07' })).status).toBe(201);
  });

  it('flags cash voided after the day was closed', async () => {
    const day = '2026-12-06';
    const m = await addMember({ name: 'Late Void', phone: '9000006005', plan: 'Monthly', fee: 1200, start_date: TODAY });
    const p = repo.recordPayment(db, { ...m, payment_status: 'Paid', cycle_paid: 1200, last_payment_date: day }, {
      id: 'LV-1', member_id: m.member_id, name: m.name, phone: m.phone, plan: m.plan, amount: 1200, balance: 0, extra: 0,
      mode: 'Cash', date: day, at: '2026-12-06T10:00:00.000Z', old_expiry: m.expiry_date, new_expiry: m.expiry_date, first_payment: true,
      snapshot: { payment_status: 'Pending', cycle_paid: 0 },
    });
    await api('POST', `/closings/${day}`, { counted_cash: 1200 });
    expect((await api('GET', `/closings/${day}`)).body.changedSinceClose).toBe(0);
    await api('POST', `/payments/${p.seq}/void`, { reason: 'wrong day' });
    expect((await api('GET', `/closings/${day}`)).body.changedSinceClose).toBe(-1200);
  });
});

describe('trust and safety', () => {
  // Straight into the sessions table, so these tests don't use up the login rate limit.
  const login = async (username) => {
    const token = `test-${username}-${Math.random()}`;
    repo.insertSession(db, hashToken(token), repo.findUserByName(db, username).id, Date.now() + 3600000);
    return `gym_session=${token}`;
  };
  const age = (sessionCookie, minutes) => repo.touchSession(db, hashToken(sessionCookie.split('=')[1]), Date.now() - minutes * 60000);

  it('signs the owner out after the idle limit, and says why', async () => {
    const owner = await login(OWNER.username, OWNER.password);
    age(owner, 16);
    const res = await api('GET', '/members', undefined, owner);
    expect(res.status).toBe(401);
    expect(res.body.reason).toBe('idle');
    const status = await fetch(`${base}/api/auth/status`, { headers: { Cookie: owner } }).then((r) => r.json());
    expect(status.user).toBeNull();
  });

  it('keeps staff and recently active owners signed in, and can be turned off', async () => {
    const staff = await login('counter.staff', 'counter-pass-1');
    age(staff, 120);
    expect((await api('GET', '/members', undefined, staff)).status).toBe(200);
    const owner = await login(OWNER.username, OWNER.password);
    age(owner, 10);
    expect((await api('GET', '/members', undefined, owner)).status).toBe(200);
    expect((await api('PUT', '/settings', { ownerIdleMinutes: 7 })).body.errors.ownerIdleMinutes).toBeDefined();
    await api('PUT', '/settings', { ownerIdleMinutes: 0 });
    age(owner, 600);
    expect((await api('GET', '/members', undefined, owner)).status).toBe(200);
    await api('PUT', '/settings', { ownerIdleMinutes: 15 });
  });

  it('lets only the owner download a full backup, and remembers when', async () => {
    const staff = await login('counter.staff', 'counter-pass-1');
    expect((await fetch(`${base}/api/backup/download`, { headers: { Cookie: staff } })).status).toBe(403);
    const res = await fetch(`${base}/api/backup/download`, { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/gym-backup-2026-12-07\.db/);
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.subarray(0, 15).toString()).toBe('SQLite format 3');
    const status = await api('GET', '/backup');
    expect(status.body.lastDownload.by).toBe('owner');
    expect((await api('GET', '/audit')).body.entries.some((e) => e.action === 'backup.download')).toBe(true);
  });

  it('keeps only the newest copies in the backup folder', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gym-test-backups-'));
    try {
      for (let i = 0; i < 3; i += 1) {
        writeBackup(db, dir, 2);
        await new Promise((r) => setTimeout(r, 5));
      }
      expect(listBackups(dir)).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('monthly report API', () => {
  it('is for the owner only, checks the month, and records where members came from', async () => {
    const staffToken = `test-report-${Math.random()}`;
    repo.insertSession(db, hashToken(staffToken), repo.findUserByName(db, 'counter.staff').id, Date.now() + 3600000);
    expect((await api('GET', '/reports/monthly', undefined, `gym_session=${staffToken}`)).status).toBe(403);
    expect((await api('GET', '/reports/monthly?month=2026-13')).status).toBe(400);

    const m = await addMember({ name: 'Insta Lead', phone: '9000007001', plan: 'Monthly', fee: 1200, start_date: TODAY, source: 'instagram' });
    expect(m.source).toBe('Instagram');
    const res = await api('GET', '/reports/monthly?month=2026-12');
    expect(res.status).toBe(200);
    expect(res.body.report.joins.members.some((j) => j.member_id === m.member_id && j.source === 'Instagram')).toBe(true);
    expect(res.body.report.dues.list.some((d) => d.member_id === m.member_id)).toBe(true);
  });
});

describe('web app on another site (GitHub Pages)', () => {
  it('answers CORS only for allowed origins and uses a cross-site cookie', async () => {
    const pages = 'https://kishlaysingh7.github.io';
    const app = createApp({ db: openDatabase(':memory:'), allowedOrigins: [pages] });
    const srv = createServer(app);
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${srv.address().port}/api`;
    try {
      const pre = await fetch(`${url}/auth/setup`, { method: 'OPTIONS', headers: { Origin: pages, 'Access-Control-Request-Method': 'POST' } });
      expect(pre.status).toBe(204);
      expect(pre.headers.get('access-control-allow-origin')).toBe(pages);
      expect(pre.headers.get('access-control-allow-headers')).toMatch(/X-Requested-With/);
      const other = await fetch(`${url}/auth/status`, { headers: { Origin: 'https://evil.example' } });
      expect(other.headers.get('access-control-allow-origin')).toBeNull();
      const setup = await fetch(`${url}/auth/setup`, {
        method: 'POST',
        headers: { Origin: pages, 'Content-Type': 'application/json', 'X-Requested-With': 'gym-web' },
        body: JSON.stringify(OWNER),
      });
      expect(setup.headers.get('access-control-allow-credentials')).toBe('true');
      expect(setup.headers.get('set-cookie')).toMatch(/SameSite=None; Secure/);
    } finally {
      srv.closeAllConnections();
      await new Promise((resolve) => srv.close(resolve));
    }
  });
});

describe('regressions', () => {
  async function withApp(options, run) {
    const srv = createServer(createApp({ db: openDatabase(':memory:'), now: () => TODAY, ...options }));
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    let session = '';
    const call = async (path, body) => {
      const res = await fetch(`http://127.0.0.1:${srv.address().port}/api${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gym-web', Cookie: session },
        body: JSON.stringify(body),
      });
      const set = res.headers.get('set-cookie');
      if (set) session = set.split(';')[0];
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };
    try { await run(call); } finally { srv.closeAllConnections(); srv.close(); }
  }
  const setupWithMember = async (call) => {
    await call('/auth/setup', OWNER);
    const res = await call('/members', { name: 'A', phone: '9876543210', plan: 'Monthly', fee: 1200, start_date: TODAY });
    return `/members/${res.body.member.member_id}/payments`;
  };

  it('does not let sample data replace real members', () => withApp({}, async (call) => {
    await setupWithMember(call);
    expect((await call('/admin/sample', {})).status).toBe(409);
  }));

  it('rejects a UTR used by any earlier payment, not just the last one', () => withApp({}, async (call) => {
    const path = await setupWithMember(call);
    const pay = (ref) => call(path, { amount: 1200, mode: 'UPI', ref });
    expect((await pay('UTR111')).status).toBe(201);
    expect((await pay('UTR222')).status).toBe(201);
    expect((await pay('utr111')).status).toBe(409);
  }));

  it('renews from advance credit with no new money, only while the credit is enough', () => withApp({}, async (call) => {
    const path = await setupWithMember(call);
    expect((await call(path, { amount: 2400, mode: 'Cash' })).status).toBe(201);
    const renewed = await call(path, { amount: 0, mode: 'Cash', ref: 'credit-1' });
    expect(renewed.status).toBe(201);
    expect(renewed.body.member).toMatchObject({ payment_status: 'Paid', expiry_date: '2027-02-07' });
    expect((await call(path, { amount: 0, mode: 'Cash', ref: 'credit-2' })).status).toBe(400);
  }));

  it('asks for the setup code when one is configured', () => withApp({ setupToken: 'open-sesame' }, async (call) => {
    expect((await call('/auth/setup', OWNER)).status).toBe(400);
    expect((await call('/auth/setup', { ...OWNER, setup_token: 'wrong' })).status).toBe(400);
    expect((await call('/auth/setup', { ...OWNER, setup_token: 'open-sesame' })).status).toBe(201);
  }));
});
