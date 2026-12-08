import { useEffect, useMemo, useState } from 'react';
import { Lock, Trash2 } from 'lucide-react';
import { addDays, addMonths, formatDate, isISODate, todayISO } from '../lib/dates.js';
import {
  SOURCES, formatPhone, formatRupees, isValidPhone, joiningCharge, normalizePhone, planMonths, validateMemberForm,
} from '../lib/members.js';
import { errorText } from '../lib/api.js';
import { useAuth } from '../auth.jsx';
import { useStore } from '../store.jsx';
import { Button, Field, Sheet } from './ui.jsx';

function emptyForm(settings) {
  const plan = settings.plans[0];
  return {
    name: '', phone: '', plan: plan?.name || 'Monthly', fee: String(plan?.fee ?? ''), start_date: todayISO(), expiry_date: '',
    joining_fee: String(Number(settings.joiningFee) || 0), discount: '', whatsapp_consent: true, source: '',
  };
}

const digits = (v) => v.replace(/[^\d]/g, '');

export function MemberSheet({ open, member, onClose, onSaved, toast }) {
  const { settings, saveMember, deleteMember, members } = useStore();
  const { user } = useAuth();
  const isOwner = user.role === 'owner';
  const [form, setForm] = useState(() => emptyForm(settings));
  const [errors, setErrors] = useState({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setConfirmDelete(false);
    setForm(member
      ? { ...member, fee: String(member.fee), whatsapp_consent: String(member.whatsapp_consent).toLowerCase() === 'yes' }
      : emptyForm(settings));
  }, [open, member, settings]);

  const set = (key, clean) => (e) => {
    const raw = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    const value = clean ? clean(raw) : raw;
    setForm((f) => {
      const next = { ...f, [key]: value };
      if (key === 'plan') {
        const plan = settings.plans.find((p) => p.name === value);
        if (plan) next.fee = String(plan.fee);
      }
      if (key === 'plan' || key === 'start_date') next.expiry_date = '';
      return next;
    });
  };

  const expiry = useMemo(() => {
    if (form.expiry_date) return form.expiry_date;
    return isISODate(form.start_date) ? addMonths(form.start_date, planMonths(form.plan, settings.plans)) : '';
  }, [form.expiry_date, form.start_date, form.plan, settings.plans]);

  const typedPhone = normalizePhone(form.phone);
  const duplicate = !member && isValidPhone(typedPhone) && members.find((m) => m.phone === typedPhone);
  const staffCap = Number(settings.maxStaffDiscount) || 0;
  const owes = joiningCharge(form);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const errs = validateMemberForm(form);
    if (member && form.expiry_date && !isISODate(form.expiry_date)) errs.expiry_date = 'Pick a valid expiry date.';
    if (!member && !isOwner && (Number(form.discount) || 0) > staffCap) {
      errs.discount = staffCap ? `Staff can give up to ${formatRupees(staffCap)}. Ask the owner for more.` : 'Only the owner can give a discount.';
    }
    if (!member && !isOwner && !errs.start_date
      && (form.start_date < addDays(todayISO(), -7) || form.start_date > addDays(todayISO(), 7))) {
      errs.start_date = 'Staff can set a start date up to 7 days either side of today. Ask the owner for other dates.';
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const { member: saved, updated } = await saveMember({ ...form, expiry_date: member ? expiry : '' }, member?.member_id);
      toast(updated && !member ? `${saved.name} was already registered, so their row was updated.` : `${saved.name} saved. Expires ${formatDate(saved.expiry_date)}.`, 'good');
      onSaved?.(saved);
      onClose();
    } catch (err) {
      if (err.errors) setErrors(err.errors);
      else toast(errorText(err), 'bad');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    try {
      await deleteMember(member.member_id);
      toast(`${member.name} removed.`, 'info');
      onClose();
    } catch (err) {
      toast(errorText(err), 'bad');
    }
  };

  // Staff can correct a name, number or consent, but plan, fee and dates stay with the owner.
  const locked = !isOwner && Boolean(member);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={member ? `Edit ${member.name}` : 'New member'}
      footer={
        <>
          {member && isOwner && !confirmDelete && <Button variant="ghost-danger" icon={Trash2} onClick={() => setConfirmDelete(true)}>Remove</Button>}
          {confirmDelete && (
            <div className="confirm-inline">
              <span>Remove {member.name}?</span>
              <Button variant="danger" size="sm" onClick={remove}>Yes, remove</Button>
              <Button size="sm" onClick={() => setConfirmDelete(false)}>Keep</Button>
            </div>
          )}
          <span className="spacer" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="member-form" disabled={busy}>
            {member ? 'Save changes' : `Add member${owes ? ` · ${formatRupees(owes)} due` : ''}`}
          </Button>
        </>
      }
    >
      <form id="member-form" className="form" onSubmit={submit} noValidate>
        {member && <p className="form-meta">{member.member_id} · {formatPhone(member.phone)}</p>}
        <Field label="Full name" htmlFor="m-name" error={errors.name}>
          <input id="m-name" value={form.name} onChange={set('name')} autoComplete="name" autoFocus placeholder="e.g. Rohit Kumar" />
        </Field>
        <Field
          label="WhatsApp number"
          htmlFor="m-phone"
          error={errors.phone}
          hint={duplicate
            ? (isOwner
              ? `${duplicate.name} already uses this number; saving will update their row.`
              : `${duplicate.name} already uses this number. Collect a payment from their row instead.`)
            : '10-digit mobile number. 91 is added automatically.'}
        >
          <input id="m-phone" value={form.phone} onChange={set('phone')} inputMode="tel" autoComplete="tel" placeholder="98765 43210" />
        </Field>
        <Field label="How did they find us?" htmlFor="m-source" hint="Shows which marketing brings members, in the monthly report.">
          <select id="m-source" value={form.source || ''} onChange={set('source')}>
            <option value="">Not asked</option>
            {SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <div className="form-row">
          <Field label="Plan" htmlFor="m-plan" error={errors.plan}>
            <select id="m-plan" value={form.plan} onChange={set('plan')} disabled={locked}>
              {settings.plans.map((p) => <option key={p.name} value={p.name}>{p.name} · {p.months} {p.months === 1 ? 'month' : 'months'}</option>)}
            </select>
          </Field>
          <Field label="Fee (₹)" htmlFor="m-fee" error={errors.fee} hint={!isOwner && !member ? 'Set by the owner in Settings.' : undefined}>
            <input id="m-fee" value={form.fee} onChange={set('fee', digits)} inputMode="numeric" className="num" readOnly={!isOwner} />
          </Field>
        </div>
        {!member && (
          <div className="form-row">
            <Field label="Joining fee (₹)" htmlFor="m-join" error={errors.joining_fee} hint={!isOwner ? 'Set by the owner in Settings.' : 'One time, added to the first payment.'}>
              <input id="m-join" value={form.joining_fee} onChange={set('joining_fee', digits)} inputMode="numeric" className="num" readOnly={!isOwner} />
            </Field>
            <Field label="Discount (₹)" htmlFor="m-disc" error={errors.discount}
              hint={isOwner ? 'Recorded in the activity log.' : staffCap ? `Up to ${formatRupees(staffCap)}. Recorded under your name.` : 'Only the owner can give a discount.'}>
              <input id="m-disc" value={form.discount} onChange={set('discount', digits)} inputMode="numeric" className="num" placeholder="0" readOnly={!isOwner && !staffCap} />
            </Field>
          </div>
        )}
        <div className="form-row">
          <Field label="Start date" htmlFor="m-start" error={errors.start_date}
            hint={!isOwner && !member ? 'Within 7 days of today. Ask the owner for other dates.' : undefined}>
            <input id="m-start" type="date" value={form.start_date} onChange={set('start_date')} disabled={locked}
              min={!isOwner && !member ? addDays(todayISO(), -7) : undefined}
              max={!isOwner && !member ? addDays(todayISO(), 7) : undefined} />
          </Field>
          {member ? (
            <Field label="Expiry date" htmlFor="m-expiry" error={errors.expiry_date}>
              <input id="m-expiry" type="date" value={expiry} onChange={set('expiry_date')} disabled={locked} />
            </Field>
          ) : (
            <div className="field">
              <span className="field-label">Expires on</span>
              <p className="readout">{expiry ? formatDate(expiry) : '—'}</p>
            </div>
          )}
        </div>
        {locked && <p className="form-meta lock-note"><Lock size={14} aria-hidden="true" /> Only the owner can change the plan, fee or dates.</p>}
        <label className="check">
          <input type="checkbox" checked={form.whatsapp_consent} onChange={set('whatsapp_consent')} />
          <span>Member agreed to get membership updates on WhatsApp</span>
        </label>
        {!member && (
          <div className="preview-line">
            <span>First payment due</span>
            <strong className="num">{formatRupees(owes)}</strong>
          </div>
        )}
      </form>
    </Sheet>
  );
}
