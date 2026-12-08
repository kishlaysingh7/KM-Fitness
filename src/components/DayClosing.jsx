import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Lock } from 'lucide-react';
import { useAuth } from '../auth.jsx';
import { useActions } from '../actions.jsx';
import { useStore, useToday } from '../store.jsx';
import { api, errorText } from '../lib/api.js';
import { formatDate } from '../lib/dates.js';
import { formatRupees } from '../lib/members.js';
import { Button, Field } from './ui.jsx';

const time = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

function Difference({ counted, expected }) {
  const diff = counted - expected;
  if (diff === 0) return <span className="diff ok">Matches</span>;
  return <span className={`diff ${diff < 0 ? 'bad' : 'warn'}`}>{diff < 0 ? 'Short' : 'Over'} {formatRupees(Math.abs(diff))}</span>;
}

// End-of-day cash count. Staff count the drawer without seeing what the system expects, so the
// count is honest; the owner sees the expected cash and the difference.
export function DayClosing() {
  const { user } = useAuth();
  const { payments } = useStore();
  const { toast } = useActions();
  const today = useToday();
  const isOwner = user.role === 'owner';
  const [view, setView] = useState(null);
  const [history, setHistory] = useState([]);
  const [form, setForm] = useState({ counted: '', note: '' });
  const [recount, setRecount] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setView(await api('GET', `/closings/${today}`));
      if (isOwner) setHistory((await api('GET', '/closings')).closings.filter((c) => c.date !== today).slice(0, 7));
    } catch (err) {
      toast(errorText(err), 'bad');
    }
  }, [today, isOwner, toast]);

  // Reload when a payment is recorded or voided, so the expected cash stays current.
  useEffect(() => { load(); }, [load, payments]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (form.counted === '') return toast('Enter the cash in the drawer.', 'bad');
    setBusy(true);
    try {
      setView(await api('POST', `/closings/${today}`, { counted_cash: Number(form.counted), note: form.note }));
      setForm({ counted: '', note: '' });
      setRecount(false);
      toast(isOwner ? 'Day closed.' : 'Cash count submitted. The owner will see it.', 'good');
      if (isOwner) load();
    } catch (err) {
      toast(errorText(err), 'bad');
    } finally {
      setBusy(false);
    }
  };

  if (!view) return null;
  const closing = view.closing;
  const showForm = !closing || (isOwner && recount);

  return (
    <section className="card closing" aria-labelledby="closing-title">
      <header className="card-head wrap">
        <div>
          <h2 id="closing-title">Close the day</h2>
          <p className="card-sub">
            {isOwner
              ? 'Count the cash drawer at closing. Match UPI and card totals with your bank or UPI app.'
              : 'Count the cash in the drawer and enter it. The owner checks it against the day’s payments.'}
          </p>
        </div>
      </header>

      {isOwner && (
        <dl className="mode-totals">
          {['Cash', 'UPI', 'Card', 'Razorpay'].map((m) => (
            <div key={m}><dt>{m}</dt><dd className="num">{formatRupees(view.totals?.[m] || 0)}</dd></div>
          ))}
        </dl>
      )}

      {closing && (
        <div className="closing-result">
          <CheckCircle2 size={20} aria-hidden="true" />
          <p>
            Closed by <strong>{closing.closed_by}</strong> at {time(closing.closed_at)}.
            {isOwner && <> Counted <strong className="num">{formatRupees(closing.counted_cash)}</strong> against <span className="num">{formatRupees(closing.expected_cash)}</span> expected. <Difference counted={closing.counted_cash} expected={closing.expected_cash} /></>}
            {isOwner && closing.note && <span className="muted"> “{closing.note}”</span>}
          </p>
          {isOwner && !recount && <Button size="sm" onClick={() => setRecount(true)}>Recount</Button>}
        </div>
      )}
      {isOwner && view.changedSinceClose !== 0 && view.changedSinceClose !== undefined && (
        <p className="form-error">
          Cash payments changed by {view.changedSinceClose > 0 ? '+' : '−'}{formatRupees(Math.abs(view.changedSinceClose))} after the day was closed
          (recorded or voided later). The drawer should now hold {formatRupees(view.expectedCash)}. Recount it.
        </p>
      )}

      {showForm && (
        <form className="closing-form" onSubmit={submit} noValidate>
          <Field label="Cash in drawer (₹)" htmlFor="c-cash">
            <input id="c-cash" className="num" inputMode="numeric" value={form.counted} autoComplete="off"
              onChange={(e) => setForm((f) => ({ ...f, counted: e.target.value.replace(/[^\d.]/g, '') }))} />
          </Field>
          <Field label="Note (optional)" htmlFor="c-note">
            <input id="c-note" value={form.note} maxLength={300} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} placeholder="e.g. ₹500 paid to cleaner" />
          </Field>
          <div className="action-row">
            <Button type="submit" variant="primary" icon={Lock} disabled={busy}>{closing ? 'Save recount' : 'Close the day'}</Button>
            {recount && <Button onClick={() => setRecount(false)}>Cancel</Button>}
          </div>
        </form>
      )}

      {isOwner && history.length > 0 && (
        <table className="closing-history">
          <caption>Last closings</caption>
          <thead><tr><th>Day</th><th>By</th><th className="r">Counted</th><th className="r">Expected</th><th className="r">Result</th></tr></thead>
          <tbody>
            {history.map((c) => (
              <tr key={c.date}>
                <td>{formatDate(c.date)}</td>
                <td>{c.closed_by}</td>
                <td className="r num">{formatRupees(c.counted_cash)}</td>
                <td className="r num">{formatRupees(c.expected_cash)}</td>
                <td className="r"><Difference counted={c.counted_cash} expected={c.expected_cash} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
