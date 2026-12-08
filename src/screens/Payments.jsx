import { useMemo, useState } from 'react';
import { ArrowRight, Ban, Download, FileText, IndianRupee } from 'lucide-react';
import { useStore, useToday } from '../store.jsx';
import { useActions } from '../actions.jsx';
import { useAuth } from '../auth.jsx';
import { errorText } from '../lib/api.js';
import { addMonths, formatDate, formatMonth } from '../lib/dates.js';
import { formatRupees } from '../lib/members.js';
import { downloadFile, toCSV } from '../lib/csv.js';
import { Button, Empty, Pill } from '../components/ui.jsx';
import { DayClosing } from '../components/DayClosing.jsx';

const PAY_COLUMNS = [
  'receipt_no', 'date', 'member_id', 'name', 'phone', 'plan', 'amount', 'discount', 'balance', 'extra', 'mode', 'id',
  'recorded_by', 'old_expiry', 'new_expiry', 'voided', 'voided_by', 'void_reason',
];

// Owner only: void a payment with a reason. The server refuses anything but the member's newest payment.
function VoidControl({ payment }) {
  const { voidPayment } = useStore();
  const { toast } = useActions();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  if (!open) {
    return <Button size="sm" variant="ghost-danger" icon={Ban} onClick={() => setOpen(true)} aria-label={`Void ${payment.receipt_no}`}>Void</Button>;
  }
  const confirm = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await voidPayment(payment.seq, reason);
      toast(`${payment.receipt_no} voided. ${payment.name}’s membership was put back.`, 'info');
      setOpen(false);
    } catch (err) {
      toast(errorText(err), 'bad');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="void-form" onSubmit={confirm}>
      <label className="sr-only" htmlFor={`void-${payment.seq}`}>Reason for voiding</label>
      <input id={`void-${payment.seq}`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why? e.g. entered twice" autoFocus />
      <Button size="sm" variant="danger" type="submit" disabled={busy || reason.trim().length < 3}>Void</Button>
      <Button size="sm" onClick={() => setOpen(false)}>Keep</Button>
    </form>
  );
}

export default function Payments() {
  const { payments, paymentsFrom, loadOlderPayments } = useStore();
  const { openPayment, toast } = useActions();
  const { user } = useAuth();
  const isOwner = user.role === 'owner';
  const today = useToday();
  const month = today.slice(0, 7);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const totals = useMemo(() => {
    const live = payments.filter((p) => !p.voided);
    const sum = (list) => list.reduce((s, p) => s + p.amount, 0);
    const todays = live.filter((p) => p.date === today);
    const months = live.filter((p) => p.date.startsWith(month));
    const discounts = months.reduce((s, p) => s + (p.discount || 0), 0);
    return { today: sum(todays), todayCount: todays.length, month: sum(months), monthCount: months.length, discounts };
  }, [payments, today, month]);

  const olderMonth = paymentsFrom ? formatMonth(addMonths(paymentsFrom, -1)) : '';

  const loadOlder = async () => {
    setLoadingOlder(true);
    try {
      const found = await loadOlderPayments();
      if (!found) toast(`No payments recorded in ${olderMonth}.`, 'info');
    } catch (err) {
      toast(errorText(err), 'bad');
    } finally {
      setLoadingOlder(false);
    }
  };

  return (
    <div className="stack">
      <DayClosing />
      <section className="card" aria-label="Payments">
        <header className="card-head wrap">
          <p className="card-count">
            {payments.length ? `${payments.length} ${payments.length === 1 ? 'payment' : 'payments'}` : 'No payments'} since {formatDate(paymentsFrom)}
          </p>
          <div className="head-actions">
            {isOwner && <Button size="sm" icon={Download} disabled={!payments.length} onClick={() => downloadFile(`payments-${today}.csv`, toCSV(payments, PAY_COLUMNS))}>Export CSV</Button>}
            <Button size="sm" variant="primary" icon={IndianRupee} onClick={() => openPayment()}>Collect payment</Button>
          </div>
        </header>
        {/* Staff don't see the totals, so the end-of-day cash count stays a real count. */}
        {isOwner && payments.length > 0 && (
          <p className="totals">
            Collected today <strong className="num">{formatRupees(totals.today)}</strong>
            <span className="muted"> · {totals.todayCount} {totals.todayCount === 1 ? 'payment' : 'payments'}</span>
            <span className="sep" aria-hidden="true" />
            This month <strong className="num">{formatRupees(totals.month)}</strong>
            <span className="muted"> · {totals.monthCount}</span>
            {isOwner && totals.discounts > 0 && (
              <>
                <span className="sep" aria-hidden="true" />
                Discounts this month <strong className="num">{formatRupees(totals.discounts)}</strong>
              </>
            )}
          </p>
        )}
        {!payments.length ? (
          <Empty icon={IndianRupee} title="No payments recorded yet">
            Use “Collect payment” above, or “Collect” on any member, to record cash, UPI or card. Each payment gets a receipt number.
          </Empty>
        ) : (
          <ul className="ledger">
            {payments.map((p) => (
              <li key={p.seq ?? p.id + p.at} className={p.voided ? 'voided' : ''}>
                <div className="ledger-main">
                  <strong>{p.name}</strong>
                  <span className="sub">
                    {formatDate(p.date)} · <span className="ref">{p.receipt_no || p.id}</span>
                    {p.recorded_by && <> · by {p.recorded_by}</>}
                    {p.discount > 0 && <> · {formatRupees(p.discount)} off</>}
                  </span>
                  {p.voided && <span className="sub void-note">Void by {p.voided_by}: {p.void_reason}</span>}
                </div>
                <Pill tone={p.voided ? 'bad' : 'neutral'}>{p.voided ? 'Void' : p.mode}</Pill>
                <span className="ledger-exp num">
                  {p.first_payment ? <>till {formatDate(p.new_expiry)}</> : <>{formatDate(p.old_expiry)} <ArrowRight size={14} aria-label="to" /> {formatDate(p.new_expiry)}</>}
                </span>
                <span className="ledger-amt num">
                  {formatRupees(p.amount)}
                  {!p.voided && p.balance > 0 && <span className="sub">{formatRupees(p.balance)} left</span>}
                  {!p.voided && p.extra > 0 && <span className="sub">{formatRupees(p.extra)} extra</span>}
                </span>
                <span className="ledger-act">
                  {p.seq && <a className="icon-btn" href={`#/invoice/${p.seq}`} aria-label={`Invoice ${p.receipt_no || p.id}`} title="Invoice"><FileText size={17} aria-hidden="true" /></a>}
                  {isOwner && p.seq && !p.voided && <VoidControl payment={p} />}
                </span>
              </li>
            ))}
          </ul>
        )}
        {paymentsFrom && (
          <p className="card-foot-note">
            <Button size="sm" variant="ghost" onClick={loadOlder} disabled={loadingOlder}>
              {loadingOlder ? 'Loading…' : `Load ${olderMonth}`}
            </Button>
          </p>
        )}
      </section>
    </div>
  );
}
