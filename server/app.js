import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { addDays, addMonths, firstOfMonth, isISODate, todayISO } from '../src/lib/dates.js';
import { sampleMembers } from '../src/lib/defaults.js';
import {
  balanceDue, buildMember, chargeOf, computePayment, coveredByCredit, dailyReport, discountGiven, extraPaid, financialYear, hasConsent, isValidPhone,
  isValidUpiId, maxDiscount, newMemberId, normalizePhone, normalizeSource, planMonths, reminderCandidates, validateMemberForm, withFeeChange,
} from '../src/lib/members.js';
import {
  SESSION_HOURS, hashPassword, hashToken, newSessionToken, validPassword, validUsername, verifyPassword,
} from './auth.js';
import * as repo from './repository.js';
import { isMonth, monthStart, monthlyReport } from '../src/lib/reports.js';
import { KEEP_BACKUPS, copyDatabase, listBackups } from './backups.js';
import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const MODES = ['Cash', 'UPI', 'Card', 'Razorpay'];
// Minutes of no use before an owner session ends; 0 means never.
export const IDLE_CHOICES = [0, 5, 15, 30, 60];
// How far from today staff may set a new member's start date.
export const STAFF_START_WINDOW = 7;
const COOKIE = 'gym_session';
// Sent by the web app on every API call. Browsers never add it to a cross-site form, so it blocks CSRF.
const CSRF_HEADER = 'x-requested-with';
const CSRF_VALUE = 'gym-web';

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

function readCookie(req, name) {
  const cookies = String(req.get('cookie') ?? '').split(';');
  for (const part of cookies) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return undefined;
}

// mode: 'cross' when the web app is on another site (GitHub Pages), 'secure' for HTTPS on one address, else 'plain'.
function cookieAttrs(mode) {
  if (mode === 'cross') return 'SameSite=None; Secure';
  return mode === 'secure' ? 'SameSite=Strict; Secure' : 'SameSite=Strict';
}

function setSessionCookie(res, token, mode) {
  res.append('Set-Cookie', `${COOKIE}=${token}; HttpOnly; ${cookieAttrs(mode)}; Path=/; Max-Age=${SESSION_HOURS * 3600}`);
}

function clearSessionCookie(res, mode) {
  res.append('Set-Cookie', `${COOKIE}=; HttpOnly; ${cookieAttrs(mode)}; Path=/; Max-Age=0`);
}

// Creates a session for the user and sends its token back in a cookie.
function startSession(db, res, user, mode) {
  const token = newSessionToken();
  repo.insertSession(db, hashToken(token), user.id, Date.now() + SESSION_HOURS * 3600 * 1000);
  setSessionCookie(res, token, mode);
}

// Returns { user } for a live session, { idle: minutes } when an owner session was left unused too long, or {}.
// Use is recorded at most every 30 seconds, to keep writes down.
function readSession(db, req, nowMs = Date.now()) {
  const token = readCookie(req, COOKIE);
  if (!token) return {};
  const hash = hashToken(token);
  const row = repo.findSession(db, hash);
  if (!row) return {};
  const idle = row.role === 'owner' ? Number(repo.getSettings(db).ownerIdleMinutes) || 0 : 0;
  if (idle && row.last_seen && nowMs - row.last_seen > idle * 60000) {
    repo.deleteSession(db, hash);
    return { idle };
  }
  if (nowMs - row.last_seen > 30000) repo.touchSession(db, hash, nowMs);
  return { user: { id: row.id, username: row.username, role: row.role } };
}

const idleMessage = (minutes) => `Signed out after ${minutes} minutes of no use, so nobody else at the desk can use the owner account. Sign in again.`;

function csrfCheck(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  if (req.get(CSRF_HEADER) !== CSRF_VALUE) return next(new HttpError(403, 'Request blocked. The web app must send its own header.'));
  next();
}

function parseDay(value, fallback) {
  if (value === undefined || value === '') return fallback;
  if (!isISODate(String(value))) throw new HttpError(400, 'Use a date like 2026-12-07.');
  return String(value);
}

function validationError(errors) {
  return new HttpError(400, 'Check the highlighted fields.', { errors });
}

// Turns one CSV row from the browser into a full member record. Returns null if the row is unusable.
function normalizeImportRow(row, existingIds) {
  const phone = normalizePhone(row.phone);
  if (!String(row.name ?? '').trim() || !isValidPhone(phone) || !isISODate(String(row.expiry_date ?? ''))) return null;
  const fee = Number(row.fee) || 0;
  const months = Number(row.plan_months) || 1;
  const paid = row.cycle_paid === '' || row.cycle_paid == null
    ? (row.payment_status === 'Paid' ? fee : 0)
    : Number(row.cycle_paid) || 0;
  const member_id = String(row.member_id ?? '').trim() || newMemberId(existingIds);
  existingIds.add(member_id);
  return {
    member_id,
    name: String(row.name).trim(),
    phone,
    plan: row.plan || 'Monthly',
    plan_months: months,
    fee,
    start_date: isISODate(String(row.start_date ?? '')) ? row.start_date : addMonths(row.expiry_date, -months),
    expiry_date: row.expiry_date,
    payment_status: row.payment_status === 'Paid' ? 'Paid' : 'Pending',
    cycle_paid: paid,
    cycle_charge: row.cycle_charge === '' || row.cycle_charge == null ? fee : Number(row.cycle_charge) || 0,
    cycle_discount: Number(row.cycle_discount) || 0,
    last_payment_date: row.last_payment_date || '',
    last_reminder_date: row.last_reminder_date || '',
    last_payment_ref: row.last_payment_ref || '',
    whatsapp_consent: String(row.whatsapp_consent ?? '').toLowerCase() === 'yes' ? 'Yes' : 'No',
    source: normalizeSource(row.source),
  };
}

// Used when someone signs in with a username that does not exist, so the response takes as long as a real check.
const DUMMY_HASH = hashPassword('not-a-real-password');

const sha = (value) => createHash('sha256').update(String(value ?? '')).digest();

function publicUser(user) {
  return { id: user.id, username: user.username, role: user.role };
}

function checkNewAccount(body) {
  const username = String(body.username ?? '').trim().toLowerCase();
  const errors = {};
  if (!validUsername(username)) errors.username = 'Use 3 to 32 letters, numbers, dots, dashes or underscores.';
  if (!validPassword(body.password)) errors.password = 'Use at least 8 characters.';
  return { username, errors };
}

export function createApp({ db, staticDir, secureCookies = false, trustProxy = false, now = () => todayISO(), backupDir, allowedOrigins = [], setupToken = '' }) {
  const cookieMode = allowedOrigins.length ? 'cross' : secureCookies ? 'secure' : 'plain';
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);

  // A web app hosted on another site (GitHub Pages) may call the API with its cookie. Only the listed
  // origins get CORS headers; the X-Requested-With check below still needs a preflight that only they pass.
  if (allowedOrigins.length) {
    app.use((req, res, next) => {
      res.append('Vary', 'Origin');
      const origin = req.get('origin');
      if (!origin || !allowedOrigins.includes(origin)) return next();
      res.set({
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Expose-Headers': 'Content-Disposition',
      });
      if (req.method !== 'OPTIONS') return next();
      res.set({
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE',
        'Access-Control-Allow-Headers': 'Content-Type, X-Requested-With',
        'Access-Control-Max-Age': '600',
      });
      res.status(204).end();
    });
  }
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
      },
    },
  }));
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  const loginLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many attempts. Wait 15 minutes and try again.' },
  });

  // Public routes: who is signed in, first-time setup, login and logout.
  const auth = express.Router();
  auth.use(csrfCheck);

  // Public on purpose: the sign-in screen needs to know whether setup is open, and which gym it is for.
  auth.get('/status', (req, res) => {
    const { user, idle } = readSession(db, req);
    res.json({
      setupRequired: repo.countUsers(db) === 0,
      setupTokenRequired: Boolean(setupToken),
      gymName: repo.getSettings(db).gymName,
      user: user ? publicUser(user) : null,
      ...(idle ? { notice: idleMessage(idle) } : {}),
    });
  });

  // The first owner account. Only possible while no account exists.
  auth.post('/setup', loginLimit, (req, res) => {
    if (repo.countUsers(db) > 0) throw new HttpError(409, 'An account already exists. Sign in instead.');
    const { username, errors } = checkNewAccount(req.body ?? {});
    if (setupToken && !timingSafeEqual(sha(req.body?.setup_token), sha(setupToken))) errors.setup_token = 'That setup code is not right.';
    if (Object.keys(errors).length) throw validationError(errors);
    const id = repo.insertUser(db, { username, passwordHash: hashPassword(req.body.password), role: 'owner' });
    const user = { id, username, role: 'owner' };
    startSession(db, res, user, cookieMode);
    res.status(201).json({ user: publicUser(user) });
  });

  auth.post('/login', loginLimit, (req, res) => {
    const username = String(req.body?.username ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const row = repo.findUserByName(db, username);
    // Unknown usernames still run a password check, so the timing does not reveal which usernames exist.
    if (!row) verifyPassword(password, DUMMY_HASH);
    const ok = Boolean(row) && verifyPassword(password, row.password_hash);
    if (!ok) throw new HttpError(401, 'Wrong username or password.');
    startSession(db, res, row, cookieMode);
    res.json({ user: publicUser(row) });
  });

  auth.post('/logout', (req, res) => {
    const token = readCookie(req, COOKIE);
    if (token) repo.deleteSession(db, hashToken(token));
    clearSessionCookie(res, cookieMode);
    res.status(204).end();
  });

  app.use('/api/auth', auth);

  // Everything below needs a signed-in user.
  const requireSession = (req, res, next) => {
    const { user, idle } = readSession(db, req);
    if (idle) return next(new HttpError(401, idleMessage(idle), { reason: 'idle' }));
    if (!user) return next(new HttpError(401, 'Sign in to continue.'));
    req.user = user;
    next();
  };
  const requireOwner = (req, res, next) => {
    if (req.user.role !== 'owner') return next(new HttpError(403, 'Only the owner can do that.'));
    next();
  };

  const api = express.Router();
  api.use(csrfCheck, requireSession);

  const isOwner = (req) => req.user.role === 'owner';
  const log = (req, action, memberId = '', detail = '') => repo.addAudit(db, {
    username: req.user.username, action, memberId, detail,
  });
  const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
  // Staff may give up to the owner's limit; the owner has no limit.
  const staffDiscountError = (req, discount, settings) => {
    if (isOwner(req) || discount <= (Number(settings.maxStaffDiscount) || 0)) return null;
    return settings.maxStaffDiscount
      ? `Staff can give up to ${rupees(settings.maxStaffDiscount)} discount. Ask the owner for more.`
      : 'Only the owner can give a discount.';
  };

  const memberOr404 = (id) => {
    const member = repo.getMember(db, id);
    if (!member) throw new HttpError(404, 'No member with that ID.');
    return member;
  };

  const planExists = (plan, plans) => plans.some((p) => p.name === plan);

  // Everything the app needs on startup, in one call. Payments are limited to a recent window;
  // older months are fetched on demand from /api/payments.
  api.get('/bootstrap', (req, res) => {
    const paymentsFrom = firstOfMonth(addDays(now(), -60));
    res.json({
      members: repo.listMembers(db),
      payments: repo.listPayments(db, { from: paymentsFrom, to: '9999-12-31' }),
      paymentsFrom,
      settings: repo.getSettings(db),
      isSample: repo.getMeta(db, 'isSample') === true,
    });
  });

  // Members ----------------------------------------------------------------

  api.get('/members', (req, res) => {
    res.json({ members: repo.listMembers(db, String(req.query.q ?? '')) });
  });

  api.get('/members/:id', (req, res) => {
    res.json({ member: memberOr404(req.params.id) });
  });

  // Same phone number updates the existing member's details, but keeps their payment state.
  // Only the owner can do that; for staff it would be a way round the rules on fees and dates.
  api.post('/members', (req, res) => {
    const body = req.body ?? {};
    const settings = repo.getSettings(db);
    const plan = settings.plans.find((p) => p.name === body.plan);
    const joining = body.joining_fee === undefined || body.joining_fee === '' ? Number(settings.joiningFee) || 0 : body.joining_fee;
    const discount = body.discount === undefined || body.discount === '' ? 0 : body.discount;
    const form = { ...body, joining_fee: joining, discount };
    const errors = validateMemberForm(form);
    if (body.plan && !plan) errors.plan = 'Choose a plan from Settings.';
    if (!isOwner(req) && !errors.fee && plan && Number(body.fee) !== plan.fee) {
      errors.fee = `Only the owner can change the fee. The ${plan.name} fee is ${rupees(plan.fee)}.`;
    }
    if (!isOwner(req) && !errors.joining_fee && Number(joining) !== (Number(settings.joiningFee) || 0)) {
      errors.joining_fee = `Only the owner can change the joining fee (${rupees(settings.joiningFee)}).`;
    }
    const discountError = !errors.discount && staffDiscountError(req, Number(discount) || 0, settings);
    if (discountError) errors.discount = discountError;
    // A start date months ahead would give staff a way to hand out free months, since expiry follows it.
    if (!isOwner(req) && !errors.start_date) {
      const lo = addDays(now(), -STAFF_START_WINDOW);
      const hi = addDays(now(), STAFF_START_WINDOW);
      if (body.start_date < lo || body.start_date > hi) {
        errors.start_date = `Staff can set a start date up to ${STAFF_START_WINDOW} days either side of today. Ask the owner for other dates.`;
      }
    }
    if (Object.keys(errors).length) throw validationError(errors);

    const member = buildMember(form, { plans: settings.plans, existingIds: repo.memberIds(db) });
    const existing = repo.findMemberByPhone(db, member.phone);
    if (existing) {
      if (!isOwner(req)) {
        throw new HttpError(409, `${existing.name} already uses this number. Collect a payment from their row, or ask the owner to change their details.`);
      }
      const merged = {
        ...existing,
        ...withFeeChange(existing, member.fee),
        name: member.name,
        plan: member.plan,
        plan_months: member.plan_months,
        fee: member.fee,
        start_date: member.start_date,
        expiry_date: member.expiry_date,
        whatsapp_consent: member.whatsapp_consent,
        source: member.source || existing.source,
      };
      repo.updateMember(db, merged);
      log(req, 'member.update', merged.member_id, `Re-registered ${merged.name}: ${merged.plan}, fee ${rupees(merged.fee)}, expires ${merged.expiry_date}`);
      return res.status(200).json({ member: merged, updated: true });
    }
    repo.insertMember(db, member);
    const extras = [
      Number(joining) ? `joining fee ${rupees(joining)}` : '',
      Number(discount) ? `discount ${rupees(discount)}` : '',
    ].filter(Boolean).join(', ');
    log(req, 'member.add', member.member_id, `${member.name}: ${member.plan}, fee ${rupees(member.fee)}${extras ? `, ${extras}` : ''}, owes ${rupees(member.cycle_charge)}`);
    res.status(201).json({ member, updated: false });
  });

  const OWNER_FIELDS = ['plan', 'fee', 'start_date', 'expiry_date'];

  api.patch('/members/:id', (req, res) => {
    const prev = memberOr404(req.params.id);
    const body = req.body ?? {};
    if (!isOwner(req)) {
      const changed = OWNER_FIELDS.filter((k) => k in body && String(body[k]) !== String(prev[k]));
      if (changed.length) throw new HttpError(403, 'Only the owner can change the plan, fee or dates.');
    }
    const settings = repo.getSettings(db);
    const form = {
      name: prev.name,
      phone: prev.phone,
      plan: prev.plan,
      fee: prev.fee,
      start_date: prev.start_date,
      expiry_date: prev.expiry_date,
      whatsapp_consent: prev.whatsapp_consent === 'Yes',
      source: prev.source,
      ...body,
    };
    const errors = validateMemberForm(form);
    if (!planExists(form.plan, settings.plans)) errors.plan = 'Choose a plan from Settings.';
    if (form.expiry_date && !isISODate(String(form.expiry_date))) errors.expiry_date = 'Pick a valid expiry date.';
    if (Object.keys(errors).length) throw validationError(errors);

    const phone = normalizePhone(form.phone);
    const clash = repo.findMemberByPhone(db, phone);
    if (clash && clash.member_id !== prev.member_id) throw new HttpError(409, `${clash.name} already uses this number.`);

    // Same rule as the app: changing the start date or plan recalculates the expiry.
    const months = planMonths(form.plan, settings.plans);
    const startChanged = form.start_date !== prev.start_date || form.plan !== prev.plan;
    const updated = {
      ...prev,
      ...withFeeChange(prev, form.fee),
      name: String(form.name).trim(),
      phone,
      plan: form.plan,
      plan_months: months,
      fee: Number(form.fee) || 0,
      start_date: form.start_date,
      expiry_date: form.expiry_date && !startChanged ? form.expiry_date : addMonths(form.start_date, months),
      whatsapp_consent: form.whatsapp_consent ? 'Yes' : 'No',
      source: normalizeSource(form.source),
    };
    repo.updateMember(db, updated);
    const fields = ['name', 'phone', 'plan', 'fee', 'start_date', 'expiry_date', 'whatsapp_consent', 'source'];
    const diff = fields.filter((k) => String(prev[k]) !== String(updated[k])).map((k) => `${k}: ${prev[k]} → ${updated[k]}`);
    if (diff.length) log(req, 'member.update', updated.member_id, `${updated.name}: ${diff.join('; ')}`);
    res.json({ member: updated });
  });

  api.delete('/members/:id', requireOwner, (req, res) => {
    const member = memberOr404(req.params.id);
    repo.deleteMember(db, req.params.id);
    log(req, 'member.delete', member.member_id, `${member.name}, ${member.phone}, owed ${rupees(balanceDue(member))}`);
    res.status(204).end();
  });

  api.post('/members/:id/consent', (req, res) => {
    const member = memberOr404(req.params.id);
    const consent = req.body?.consent;
    if (typeof consent !== 'boolean') throw validationError({ consent: 'Send true or false.' });
    const updated = { ...member, whatsapp_consent: consent ? 'Yes' : 'No' };
    repo.updateMember(db, updated);
    log(req, 'member.consent', member.member_id, `${member.name}: WhatsApp consent ${consent ? 'given' : 'withdrawn'}`);
    res.json({ member: updated });
  });

  // Members from the browser's CSV import. Matches by member_id, then by phone.
  api.post('/members/import', requireOwner, (req, res) => {
    const rows = req.body?.rows;
    if (!Array.isArray(rows)) throw new HttpError(400, 'Send the rows as an array.');
    const existingIds = repo.memberIds(db);
    const members = [];
    const problems = [];
    for (const row of rows) {
      const member = normalizeImportRow(row, existingIds);
      if (!member) {
        problems.push(`${String(row?.name ?? '').trim() || 'A row with no name'}: needs a name, a 10-digit phone and an expiry date like 2026-12-08.`);
        continue;
      }
      // A fee changed in the spreadsheet moves what the member owes, the same as editing it in the app,
      // unless the spreadsheet also set what they owe.
      const saved = repo.getMember(db, member.member_id);
      if (saved && member.fee !== saved.fee && member.cycle_charge === chargeOf(saved)) {
        Object.assign(member, withFeeChange({ ...saved, ...member, fee: saved.fee, cycle_charge: chargeOf(saved) }, member.fee));
      }
      members.push(member);
    }
    const result = repo.upsertImported(db, members);
    problems.push(...result.problems);
    log(req, 'data.import', '', `${result.imported} members imported, ${problems.length} skipped`);
    res.json({ imported: result.imported, skipped: problems.length, problems });
  });

  // Sample data and clearing ------------------------------------------------

  api.post('/admin/sample', requireOwner, (req, res) => {
    if (repo.hasData(db)) {
      throw new HttpError(409, 'Sample members can only be loaded into an empty app, so they never replace your real members and payments.');
    }
    repo.replaceMembers(db, sampleMembers(now()));
    repo.setMeta(db, 'isSample', true);
    log(req, 'data.sample', '', 'Replaced all members and payments with sample data');
    res.json({ members: repo.listMembers(db) });
  });

  api.post('/admin/clear', requireOwner, (req, res) => {
    const count = repo.listMembers(db).length;
    repo.replaceMembers(db, []);
    repo.setMeta(db, 'isSample', false);
    log(req, 'data.clear', '', `Deleted ${count} members and their payments`);
    res.status(204).end();
  });

  // Payments ---------------------------------------------------------------

  api.post('/members/:id/payments', (req, res) => {
    const row = memberOr404(req.params.id);
    const body = req.body ?? {};
    const settings = repo.getSettings(db);
    const amount = Number(body.amount);
    const discount = body.discount === undefined || body.discount === '' ? 0 : Number(body.discount);
    const mode = body.mode;
    const ref = String(body.ref ?? '').trim();
    const today = now();

    const errors = {};
    const creditOnly = body.amount !== '' && body.amount != null && amount === 0 && coveredByCredit(row, today, discount);
    if (!(Number.isFinite(amount) && (amount > 0 || creditOnly))) errors.amount = 'Enter the amount received.';
    if (!MODES.includes(mode)) errors.mode = `Use one of: ${MODES.join(', ')}.`;
    if (mode === 'Razorpay' && !ref) errors.ref = 'Send the Razorpay payment link ID (starts with plink_).';
    if (!Number.isFinite(discount) || discount < 0) errors.discount = 'Enter the discount in rupees, or 0.';
    else if (discount > maxDiscount(row, today)) errors.discount = `The discount cannot be more than ${rupees(maxDiscount(row, today))}.`;
    else {
      // Staff limits add up over the whole period, so splitting a fee into part payments
      // cannot be used to give the discount again on each one.
      const capError = staffDiscountError(req, discount + (discount ? discountGiven(row, today) : 0), settings);
      if (capError) errors.discount = discountGiven(row, today) && discount
        ? `${capError} ${rupees(discountGiven(row, today))} was already given on this period.`
        : capError;
    }
    if (Object.keys(errors).length) throw validationError(errors);

    if (ref && (mode === 'UPI' || mode === 'Razorpay') && repo.referenceUsed(db, ref)) {
      throw new HttpError(409, `Payment ${ref} was already recorded. Check the Payments screen.`);
    }

    const reference = ref || `manual-${Date.now()}`;
    const update = computePayment(row, reference, today, amount, { discount });
    if (!update) throw new HttpError(409, `Payment ${reference} was already recorded for ${row.name}.`);

    const updated = { ...row, ...update };
    const receipt = {
      id: reference,
      member_id: row.member_id,
      name: row.name,
      phone: row.phone,
      plan: row.plan,
      amount,
      balance: balanceDue(updated),
      extra: extraPaid(updated),
      mode,
      date: today,
      at: new Date().toISOString(),
      old_expiry: row.expiry_date,
      new_expiry: update.expiry_date,
      first_payment: update.expiry_date === row.expiry_date,
      recorded_by: req.user.username,
      discount,
      gst_rate: Number(settings.gstRate) || 0,
      snapshot: Object.fromEntries(repo.MONEY_FIELDS.map((k) => [k, row[k]])),
    };
    const saved = repo.recordPayment(db, updated, receipt, { prefix: settings.receiptPrefix, fy: financialYear(today) });
    log(req, 'payment.record', row.member_id,
      `${saved.receipt_no}: ${row.name} paid ${rupees(amount)} by ${mode}${discount ? `, discount ${rupees(discount)}` : ''}${saved.balance ? `, ${rupees(saved.balance)} still due` : ''}`);
    res.status(201).json({ receipt: saved, member: updated });
  });

  api.get('/payments', (req, res) => {
    const from = parseDay(req.query.from, '0000-01-01');
    const to = parseDay(req.query.to, '9999-12-31');
    res.json({ payments: repo.listPayments(db, { from, to }) });
  });

  api.get('/payments/:seq', (req, res) => {
    const payment = repo.getPayment(db, Number(req.params.seq));
    if (!payment) throw new HttpError(404, 'No payment with that number.');
    res.json({ payment });
  });

  // Owner only. Puts the member back exactly as before the payment. Only the member's newest
  // payment can be voided, so every later payment's maths stays correct.
  api.post('/payments/:seq/void', requireOwner, (req, res) => {
    const seq = Number(req.params.seq);
    const payment = repo.getPayment(db, seq);
    if (!payment) throw new HttpError(404, 'No payment with that number.');
    if (payment.voided) throw new HttpError(409, `${payment.receipt_no || payment.id} is already void.`);
    const reason = String(req.body?.reason ?? '').trim();
    if (reason.length < 3) throw validationError({ reason: 'Say why this payment is being voided.' });
    const latest = repo.latestActivePaymentSeq(db, payment.member_id);
    if (latest !== seq) {
      const newer = repo.getPayment(db, latest);
      throw new HttpError(409, `Void ${payment.name}’s newer payment${newer?.receipt_no ? ` ${newer.receipt_no}` : ''} first.`);
    }
    const member = repo.getMember(db, payment.member_id);
    const snapshot = repo.paymentSnapshot(db, seq);
    // Payments recorded before voids existed have no saved "before" state. Voiding them would mark
    // the payment void but leave the member Paid with the longer expiry, so refuse instead.
    if (member && !snapshot) {
      throw new HttpError(409, `${payment.receipt_no || payment.id} was recorded before voids were possible, so the app cannot undo it safely. Correct ${payment.name}’s details by editing the member instead.`);
    }
    const restored = member ? { ...member, ...snapshot } : undefined;
    const voided = repo.voidPayment(db, seq, { by: req.user.username, reason, member: restored });
    log(req, 'payment.void', payment.member_id, `${payment.receipt_no || payment.id}: ${payment.name} ${rupees(payment.amount)} ${payment.mode}. Reason: ${reason}`);
    res.json({ payment: voided, member: restored ?? null });
  });

  // Cash closing -----------------------------------------------------------
  // Staff count the drawer without seeing what the system expects; the owner sees the difference.

  const closingView = (req, date) => {
    const closing = repo.getClosing(db, date);
    if (!isOwner(req)) {
      return { date, closing: closing ? { closed_by: closing.closed_by, closed_at: closing.closed_at } : null };
    }
    const { totals, count } = repo.totalsByMode(db, date);
    const expectedCash = totals.Cash || 0;
    return {
      date,
      totals,
      count,
      expectedCash,
      closing,
      // Cash recorded or voided after the count changes what the drawer should hold.
      changedSinceClose: closing ? expectedCash - closing.expected_cash : 0,
      cashAfterClose: closing ? repo.cashAfter(db, date, closing.closed_at) : 0,
    };
  };

  api.get('/closings', requireOwner, (req, res) => {
    const to = parseDay(req.query.to, now());
    const from = parseDay(req.query.from, addDays(to, -30));
    res.json({ closings: repo.listClosings(db, { from, to }) });
  });

  api.get('/closings/:date', (req, res) => {
    res.json(closingView(req, parseDay(req.params.date)));
  });

  api.post('/closings/:date', (req, res) => {
    const date = parseDay(req.params.date);
    if (date > now()) throw new HttpError(400, 'You can only close today or an earlier day.');
    const counted = Number(req.body?.counted_cash);
    if (req.body?.counted_cash === '' || !Number.isFinite(counted) || counted < 0) {
      throw validationError({ counted_cash: 'Enter the cash in the drawer, in rupees.' });
    }
    const existing = repo.getClosing(db, date);
    if (existing && !isOwner(req)) {
      throw new HttpError(409, `This day was already closed by ${existing.closed_by}. Ask the owner to recount.`);
    }
    const { totals } = repo.totalsByMode(db, date);
    const expected = totals.Cash || 0;
    repo.saveClosing(db, {
      date,
      counted_cash: counted,
      expected_cash: expected,
      totals,
      note: String(req.body?.note ?? '').trim().slice(0, 300),
      closed_by: req.user.username,
      closed_at: new Date().toISOString(),
    });
    const diff = counted - expected;
    log(req, existing ? 'closing.recount' : 'closing.submit', '',
      `${date}: counted ${rupees(counted)}, expected ${rupees(expected)}, ${diff === 0 ? 'matches' : diff < 0 ? `short ${rupees(-diff)}` : `over ${rupees(diff)}`}`);
    res.status(201).json(closingView(req, date));
  });

  // Activity log (owner only) -------------------------------------------------

  api.get('/audit', requireOwner, (req, res) => {
    const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
    res.json({ entries: repo.listAudit(db, { before, limit, user: String(req.query.user ?? '') }) });
  });

  // Reminders and reports --------------------------------------------------

  // Owner only: revenue figures would also undo the blind cash count for staff.
  api.get('/reports/monthly', requireOwner, (req, res) => {
    const month = req.query.month === undefined ? now().slice(0, 7) : String(req.query.month);
    if (!isMonth(month)) throw new HttpError(400, 'Use a month like 2026-12.');
    // Renewals can be paid up to a year early, or late in a later month, so read that whole window.
    const payments = repo.listPayments(db, { from: addMonths(monthStart(month), -12), to: '9999-12-31' });
    res.json({ report: monthlyReport({ members: repo.listMembers(db), payments, month, today: now(), gymName: repo.getSettings(db).gymName }) });
  });

  api.get('/reminders', (req, res) => {
    const date = parseDay(req.query.date, now());
    const { remindDays } = repo.getSettings(db);
    const reminders = reminderCandidates(repo.listMembers(db), date, remindDays)
      .sort((a, b) => a.days - b.days || a.member.name.localeCompare(b.member.name));
    res.json({ date, reminders });
  });

  // Records that a reminder went out today. The caller is responsible for actually sending it.
  api.post('/members/:id/reminder', (req, res) => {
    const member = memberOr404(req.params.id);
    if (!hasConsent(member)) throw new HttpError(409, `${member.name} has not agreed to WhatsApp messages.`);
    const updated = { ...member, last_reminder_date: now() };
    repo.updateMember(db, updated);
    res.json({ member: updated });
  });

  api.get('/reports/daily', (req, res) => {
    const date = parseDay(req.query.date, now());
    const { gymName } = repo.getSettings(db);
    res.json(dailyReport(repo.listMembers(db), date, gymName));
  });

  // Settings ---------------------------------------------------------------

  api.get('/settings', (req, res) => {
    res.json({ settings: repo.getSettings(db) });
  });

  api.put('/settings', requireOwner, (req, res) => {
    const body = req.body ?? {};
    const patch = {};
    const errors = {};
    const before = repo.getSettings(db);

    const money = (key, label) => {
      if (!(key in body)) return;
      const n = Number(body[key]);
      if (body[key] !== '' && Number.isFinite(n) && n >= 0) patch[key] = n;
      else errors[key] = `Enter the ${label} in rupees, or 0.`;
    };
    money('joiningFee', 'joining fee');
    money('maxStaffDiscount', 'staff discount limit');
    if ('upiId' in body) {
      const id = String(body.upiId ?? '').trim();
      if (!id || isValidUpiId(id)) patch.upiId = id;
      else errors.upiId = 'Use a UPI ID like yourgym@okaxis.';
    }
    if ('receiptPrefix' in body) {
      const p = String(body.receiptPrefix ?? '').trim().toUpperCase();
      if (/^[A-Z0-9-]{1,10}$/.test(p)) patch.receiptPrefix = p;
      else errors.receiptPrefix = 'Use 1 to 10 letters, numbers or dashes.';
    }
    if ('legalName' in body) patch.legalName = String(body.legalName ?? '').trim().slice(0, 200);
    if ('address' in body) patch.address = String(body.address ?? '').trim().slice(0, 500);
    if ('gstin' in body) {
      const g = String(body.gstin ?? '').trim().toUpperCase();
      if (!g || /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) patch.gstin = g;
      else errors.gstin = 'A GSTIN has 15 characters, like 27ABCDE1234F1Z5.';
    }
    if ('gstRate' in body) {
      const r = Number(body.gstRate);
      if ([0, 5, 12, 18].includes(r)) patch.gstRate = r;
      else errors.gstRate = 'Choose 0, 5, 12 or 18%.';
    }
    if ('ownerIdleMinutes' in body) {
      const m = Number(body.ownerIdleMinutes);
      if (IDLE_CHOICES.includes(m)) patch.ownerIdleMinutes = m;
      else errors.ownerIdleMinutes = 'Choose 5, 15, 30 or 60 minutes, or never.';
    }
    if ((patch.gstRate ?? before.gstRate) > 0 && !(patch.gstin ?? before.gstin) && !errors.gstin) {
      errors.gstin = 'Add your GSTIN to charge GST.';
    }

    if ('gymName' in body) {
      if (typeof body.gymName === 'string' && body.gymName.trim()) patch.gymName = body.gymName.trim();
      else errors.gymName = 'Enter the gym name.';
    }
    if ('ownerPhone' in body) {
      const phone = body.ownerPhone ? normalizePhone(body.ownerPhone) : '';
      if (phone && !isValidPhone(phone)) errors.ownerPhone = 'Use a 10-digit mobile number.';
      else patch.ownerPhone = phone;
    }
    if ('ownerEmail' in body) patch.ownerEmail = String(body.ownerEmail ?? '').trim();
    if ('reminderTemplate' in body) {
      if (typeof body.reminderTemplate === 'string') patch.reminderTemplate = body.reminderTemplate;
      else errors.reminderTemplate = 'Send the message as text.';
    }
    if ('remindDays' in body) {
      const days = body.remindDays;
      const valid = Array.isArray(days) && days.length > 0
        && days.every((d) => Number.isInteger(d) && d >= 0 && d <= 30);
      if (valid) patch.remindDays = [...new Set(days)].sort((a, b) => b - a);
      else errors.remindDays = 'Use whole numbers from 0 to 30, like [3, 0].';
    }
    if ('plans' in body) {
      const plans = body.plans;
      const valid = Array.isArray(plans) && plans.length > 0 && plans.every((p) => (
        typeof p.name === 'string' && p.name.trim() && Number.isInteger(p.months) && p.months >= 1
        && Number.isFinite(p.fee) && p.fee >= 0
      ));
      if (valid) patch.plans = plans.map((p) => ({ name: p.name.trim(), months: p.months, fee: p.fee }));
      else errors.plans = 'Each plan needs a name, whole months of 1 or more, and a fee.';
    }

    if (Object.keys(errors).length) throw validationError(errors);
    repo.saveSettings(db, patch);
    const changed = Object.keys(patch).filter((k) => JSON.stringify(patch[k]) !== JSON.stringify(before[k]));
    const show = (v) => (v === '' ? '(blank)' : typeof v === 'object' ? JSON.stringify(v) : String(v));
    const LABEL = {
      gymName: 'Gym name', ownerPhone: 'Owner WhatsApp', ownerEmail: 'Owner email', joiningFee: 'Joining fee',
      maxStaffDiscount: 'Staff discount limit', upiId: 'UPI ID', receiptPrefix: 'Receipt prefix', legalName: 'Business name',
      address: 'Address', gstin: 'GSTIN', gstRate: 'GST %', remindDays: 'Reminder days', plans: 'Plans and fees',
      reminderTemplate: 'Reminder message', ownerIdleMinutes: 'Owner idle sign-out (minutes)',
    };
    if (changed.length) {
      log(req, 'settings.change', '', changed.map((k) => (k === 'plans' || k === 'reminderTemplate'
        ? `${LABEL[k]} changed`
        : `${LABEL[k] || k}: ${show(before[k])} → ${show(patch[k])}`)).join('; '));
    }
    res.json({ settings: repo.getSettings(db) });
  });

  // Backups (owner only) ----------------------------------------------------

  api.get('/backup', requireOwner, (req, res) => {
    const copies = backupDir ? listBackups(backupDir) : [];
    res.json({
      automatic: Boolean(backupDir),
      latestAt: copies[0] ? new Date(copies[0].at).toISOString() : null,
      count: copies.length,
      keep: KEEP_BACKUPS,
      lastDownload: repo.getMeta(db, 'lastBackupDownload') ?? null,
    });
  });

  // A full copy of the database, for keeping somewhere other than this computer.
  api.get('/backup/download', requireOwner, (req, res, next) => {
    const dir = mkdtempSync(join(tmpdir(), 'gym-backup-'));
    const file = copyDatabase(db, join(dir, 'gym.db'));
    repo.setMeta(db, 'lastBackupDownload', { at: new Date().toISOString(), by: req.user.username });
    log(req, 'backup.download', '', 'Full backup downloaded');
    res.download(file, `gym-backup-${now()}.db`, (err) => {
      rmSync(dir, { recursive: true, force: true });
      if (err && !res.headersSent) next(err);
    });
  });

  // Staff accounts (owner only) ---------------------------------------------

  api.get('/users', requireOwner, (req, res) => {
    res.json({ users: repo.listUsers(db).map(publicUser) });
  });

  api.post('/users', requireOwner, (req, res) => {
    const { username, errors } = checkNewAccount(req.body ?? {});
    const role = req.body?.role;
    if (role !== 'owner' && role !== 'staff') errors.role = 'Choose owner or staff.';
    if (Object.keys(errors).length) throw validationError(errors);
    if (repo.findUserByName(db, username)) throw new HttpError(409, `The username ${username} is already taken.`);
    const id = repo.insertUser(db, { username, passwordHash: hashPassword(req.body.password), role });
    log(req, 'user.add', '', `${username} (${role})`);
    res.status(201).json({ user: { id, username, role } });
  });

  api.delete('/users/:id', requireOwner, (req, res) => {
    const target = repo.getUser(db, Number(req.params.id));
    if (!target) throw new HttpError(404, 'No account with that ID.');
    if (target.id === req.user.id) throw new HttpError(400, 'You cannot remove your own account.');
    repo.deleteUser(db, target.id);
    log(req, 'user.remove', '', `${target.username} (${target.role})`);
    res.status(204).end();
  });

  // Any signed-in user can change their own password. All other sessions are signed out.
  api.post('/account/password', (req, res) => {
    const { current, newPassword } = req.body ?? {};
    const row = repo.findUserByName(db, req.user.username);
    if (!verifyPassword(String(current ?? ''), row.password_hash)) throw validationError({ current: 'The current password is wrong.' });
    if (!validPassword(newPassword)) throw validationError({ newPassword: 'Use at least 8 characters.' });
    repo.setPasswordHash(db, req.user.id, hashPassword(newPassword));
    startSession(db, res, req.user, cookieMode);
    res.status(204).end();
  });

  app.use('/api', api);

  // In production the built web app is served from the same address as the API.
  if (staticDir) app.use(express.static(staticDir));

  app.use((req, res) => res.status(404).json({ error: 'Not found.' }));

  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...err.extra });
    if (err.expose) return res.status(err.status).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong.' });
  });

  return app;
}
