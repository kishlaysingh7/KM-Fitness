import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, FileText, MessageCircle, Send } from 'lucide-react';
import { formatDate, todayISO } from '../lib/dates.js';
import {
  amountToCollect, balanceDue, computePayment, coveredByCredit, discountGiven, extraPaid, formatPhone, formatRupees, maxDiscount, whatsappLink,
} from '../lib/members.js';
import { errorText } from '../lib/api.js';
import { useAuth } from '../auth.jsx';
import { useStore } from '../store.jsx';
import { Button, Field, Segmented, Sheet } from './ui.jsx';
import { UpiQr } from './UpiQr.jsx';

const MODES = [
  { value: 'Cash', label: 'Cash' },
  { value: 'UPI', label: 'UPI' },
  { value: 'Card', label: 'Card' },
  { value: 'Razorpay', label: 'Razorpay link' },
];

function receiptText(r, gym) {
  return `${gym}: payment received.\nReceipt ${r.receipt_no}\n${r.name}, ${formatRupees(r.amount)} by ${r.mode} on ${formatDate(r.date)}.\n` +
    (r.discount > 0 ? `Discount: ${formatRupees(r.discount)}.\n` : '') +
    (r.balance > 0 ? `Balance due: ${formatRupees(r.balance)}.\n` : '') +
    (r.extra > 0 ? `Extra paid: ${formatRupees(r.extra)}, adjusted on your next renewal.\n` : '') +
    `Membership valid till ${formatDate(r.new_expiry)}.\nAlways ask for this receipt when you pay. Dhanyavaad!`;
}

function upiRequestText(member, amount, settings) {
  return `${settings.gymName}: please pay ${formatRupees(amount)} for your ${member.plan} membership.\n` +
    `UPI ID: ${settings.upiId}\nAfter paying, send us the screenshot or show it at the desk. Dhanyavaad!`;
}

const money = (v) => v.replace(/[^\d.]/g, '');

export function PaymentSheet({ open, memberId, onClose, toast }) {
  const { members, settings, recordPayment } = useStore();
  const { user } = useAuth();
  const isOwner = user.role === 'owner';
  const [form, setForm] = useState({ memberId: '', amount: '', discount: '', mode: 'Cash', ref: '' });
  const [showDiscount, setShowDiscount] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState(null);
  const [busy, setBusy] = useState(false);

  const sorted = useMemo(() => members.slice().sort((a, b) => a.name.localeCompare(b.name)), [members]);
  const member = members.find((m) => m.member_id === form.memberId);
  const today = todayISO();

  useEffect(() => {
    if (!open) return;
    const m = members.find((x) => x.member_id === memberId);
    setForm({ memberId: m?.member_id || '', amount: m ? String(amountToCollect(m)) : '', discount: '', mode: 'Cash', ref: '' });
    setShowDiscount(false);
    setError('');
    setReceipt(null);
    // Only reset when the sheet opens, not on every member edit.
  }, [open, memberId]);

  const discount = Number(form.discount) || 0;
  const staffCap = Number(settings.maxStaffDiscount) || 0;
  const alreadyGiven = member ? discountGiven(member, today) : 0;
  const discountLimit = member
    ? (isOwner ? maxDiscount(member, today) : Math.min(Math.max(0, staffCap - alreadyGiven), maxDiscount(member, today)))
    : 0;
  const preview = member ? computePayment(member, '__preview__', today, Number(form.amount), { discount }) : null;
  const stillDue = preview ? balanceDue({ ...member, ...preview }) : 0;
  const extraAfter = preview ? extraPaid({ ...member, ...preview }) : 0;

  const pick = (e) => {
    const m = members.find((x) => x.member_id === e.target.value);
    setForm((f) => ({ ...f, memberId: e.target.value, discount: '', amount: m ? String(amountToCollect(m)) : f.amount }));
  };

  // Lowering the price lowers the suggested amount by the same rupees.
  const setDiscount = (e) => {
    const value = money(e.target.value);
    setForm((f) => (member
      ? { ...f, discount: value, amount: String(Math.max(0, amountToCollect(member) - (Number(value) || 0))) }
      : { ...f, discount: value }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!member) return setError('Choose the member who paid.');
    const creditOnly = form.amount !== '' && Number(form.amount) === 0 && coveredByCredit(member, today, discount);
    if (!(Number(form.amount) > 0) && !creditOnly) return setError('Enter the amount received.');
    if (discount > discountLimit) {
      return setError(isOwner || discountLimit === maxDiscount(member, today)
        ? `The discount cannot be more than ${formatRupees(discountLimit)}.`
        : staffCap
          ? `Staff can give up to ${formatRupees(staffCap)} discount per period${alreadyGiven ? ` and ${formatRupees(alreadyGiven)} was already given` : ''}. Ask the owner for more.`
          : 'Only the owner can give a discount.');
    }
    if (form.mode === 'Razorpay' && !form.ref.trim()) return setError('Paste the Razorpay payment link ID (starts with plink_).');
    setBusy(true);
    try {
      setReceipt(await recordPayment({ memberId: member.member_id, amount: form.amount, mode: form.mode, ref: form.ref, discount }));
      setError('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (receipt) {
    return (
      <Sheet open={open} onClose={onClose} title="Payment received" labelledBy="receipt-title"
        footer={
          <>
            <Button icon={MessageCircle} onClick={() => window.open(whatsappLink(receipt.phone, receiptText(receipt, settings.gymName)), '_blank', 'noopener')}>
              Send receipt on WhatsApp
            </Button>
            <Button icon={FileText} onClick={() => { onClose(); window.location.hash = `/invoice/${receipt.seq}`; }}>Invoice</Button>
            <span className="spacer" />
            <Button variant="primary" onClick={onClose}>Done</Button>
          </>
        }
      >
        <div className="receipt">
          <svg className="receipt-tick" viewBox="0 0 64 64" aria-hidden="true">
            <circle cx="32" cy="32" r="30" />
            <path d="M19 33.5l8.5 8.5L45 24" />
          </svg>
          <p className="receipt-amount num">{formatRupees(receipt.amount)}</p>
          <p className="receipt-who">{receipt.name} · {receipt.mode}</p>
          <dl className="receipt-lines">
            <div><dt>Receipt</dt><dd className="ref">{receipt.receipt_no}</dd></div>
            <div><dt>Date</dt><dd>{formatDate(receipt.date)}</dd></div>
            <div><dt>Plan</dt><dd>{receipt.plan}</dd></div>
            {receipt.discount > 0 && <div><dt>Discount</dt><dd className="num">{formatRupees(receipt.discount)}</dd></div>}
            {receipt.balance > 0 && <div><dt>Still due</dt><dd className="num">{formatRupees(receipt.balance)}</dd></div>}
            {receipt.extra > 0 && <div><dt>Extra paid</dt><dd className="num">{formatRupees(receipt.extra)}</dd></div>}
            <div><dt>Collected by</dt><dd>{receipt.recorded_by}</dd></div>
            <div className="receipt-expiry">
              <dt>Valid till</dt>
              <dd>
                {receipt.first_payment
                  ? <strong>{formatDate(receipt.new_expiry)}</strong>
                  : <><s>{formatDate(receipt.old_expiry)}</s> <ArrowRight size={16} aria-label="extended to" /> <strong>{formatDate(receipt.new_expiry)}</strong></>}
              </dd>
            </div>
          </dl>
          <p className="receipt-note">Send the receipt to the member every time. It is their proof of payment, and yours.</p>
        </div>
      </Sheet>
    );
  }

  const showQr = form.mode === 'UPI' && member && settings.upiId;

  return (
    <Sheet open={open} onClose={onClose} title="Collect payment" labelledBy="pay-title"
      footer={
        <>
          <span className="spacer" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="pay-form" disabled={busy}>
            {form.amount !== '' && Number(form.amount) === 0 && member && coveredByCredit(member, today, discount)
              ? 'Renew using credit'
              : <>Collect {Number(form.amount) > 0 ? formatRupees(form.amount) : ''}</>}
          </Button>
        </>
      }
    >
      <form id="pay-form" className="form" onSubmit={submit} noValidate>
        <Field label="Member" htmlFor="p-member">
          <select id="p-member" value={form.memberId} onChange={pick}>
            <option value="">Choose a member…</option>
            {sorted.map((m) => <option key={m.member_id} value={m.member_id}>{m.name} · {formatPhone(m.phone)}</option>)}
          </select>
        </Field>
        <Field label="Amount received (₹)" htmlFor="p-amount">
          <input id="p-amount" className="num input-amount" inputMode="numeric" value={form.amount}
            onChange={(e) => setForm((f) => ({ ...f, amount: money(e.target.value) }))} />
        </Field>
        {member && (showDiscount || discount > 0) ? (
          <Field label="Discount (₹)" htmlFor="p-disc"
            hint={isOwner ? 'Lowers what this member owes for the period. Recorded in the activity log.'
              : discountLimit ? `Up to ${formatRupees(discountLimit)}${alreadyGiven ? ` (${formatRupees(alreadyGiven)} already given this period)` : ''}. Recorded under your name.` : 'Only the owner can give a discount.'}>
            <input id="p-disc" className="num" inputMode="numeric" value={form.discount} onChange={setDiscount} placeholder="0" readOnly={!discountLimit} />
          </Field>
        ) : member && discountLimit > 0 && (
          <Button size="sm" variant="ghost" className="self-start" onClick={() => setShowDiscount(true)}>Give a discount</Button>
        )}
        <div className="field">
          <span className="field-label">Paid by</span>
          <Segmented name="Payment mode" value={form.mode} options={MODES} onChange={(mode) => setForm((f) => ({ ...f, mode }))} />
        </div>
        {showQr && (
          <>
            <UpiQr upiId={settings.upiId} payee={settings.gymName} amount={Number(form.amount)} note={`${member.member_id} ${member.plan}`} />
            <Button size="sm" icon={Send} className="self-start"
              onClick={() => window.open(whatsappLink(member.phone, upiRequestText(member, Number(form.amount), settings)), '_blank', 'noopener')}>
              Send UPI details on WhatsApp
            </Button>
          </>
        )}
        {form.mode === 'UPI' && !settings.upiId && isOwner && (
          <p className="form-meta">Add your UPI ID in <a href="#/settings" onClick={onClose}>Settings</a> to show a payment QR here.</p>
        )}
        <Field label={form.mode === 'Razorpay' ? 'Payment link ID' : 'Reference (optional)'} htmlFor="p-ref"
          hint={form.mode === 'UPI' ? 'UPI transaction ID (UTR), so the same payment is never counted twice.' : form.mode === 'Razorpay' ? 'The payment link ID, so the same payment is never counted twice.' : 'Leave blank and one is created for you.'}>
          <input id="p-ref" value={form.ref} onChange={(e) => setForm((f) => ({ ...f, ref: e.target.value }))} placeholder={form.mode === 'Razorpay' ? 'plink_…' : ''} />
        </Field>
        {member && preview && (
          <div className="preview-line">
            <span>Membership</span>
            {preview.expiry_date !== member.expiry_date
              ? <span><s>{formatDate(member.expiry_date)}</s> <ArrowRight size={14} aria-label="extends to" /> <strong>{formatDate(preview.expiry_date)}</strong></span>
              : <span>stays till <strong>{formatDate(member.expiry_date)}</strong>{!member.last_payment_date && ' (first payment)'}</span>}
          </div>
        )}
        {member && stillDue > 0 && (
          <div className="preview-line">
            <span>Still due after this</span>
            <strong className="num">{formatRupees(stillDue)}</strong>
          </div>
        )}
        {member && extraAfter > 0 && (
          <div className="preview-line">
            <span>Extra paid, used on renewal</span>
            <strong className="num">{formatRupees(extraAfter)}</strong>
          </div>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
