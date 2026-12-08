import { useEffect, useState } from 'react';
import { ArrowLeft, Printer } from 'lucide-react';
import { useStore } from '../store.jsx';
import { api, errorText } from '../lib/api.js';
import { formatDate } from '../lib/dates.js';
import { formatPhone, formatRupees, gstBreakdown } from '../lib/members.js';
import { Button, Empty } from '../components/ui.jsx';

const paise = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// A printable receipt, or a tax invoice when GST was charged. Print it, or save it as PDF from the print dialog.
export default function Invoice({ seq }) {
  const { payments, settings } = useStore();
  const [payment, setPayment] = useState(() => payments.find((p) => p.seq === seq));
  const [error, setError] = useState('');

  useEffect(() => {
    const local = payments.find((p) => p.seq === seq);
    if (local) { setPayment(local); return; }
    api('GET', `/payments/${seq}`).then((r) => setPayment(r.payment)).catch((err) => setError(errorText(err)));
  }, [seq, payments]);

  if (error) return <Empty title="Invoice not found">{error}</Empty>;
  if (!payment) return <p className="notice">Loading the invoice…</p>;

  const gst = settings.gstin ? gstBreakdown(payment.amount, payment.gst_rate) : null;
  const seller = settings.legalName || settings.gymName;

  return (
    <div className="invoice-wrap">
      <div className="invoice-actions">
        <Button icon={ArrowLeft} onClick={() => { window.location.hash = '/payments'; }}>Payments</Button>
        <Button variant="primary" icon={Printer} onClick={() => window.print()}>Print or save as PDF</Button>
      </div>
      <article className="invoice" aria-label={`Invoice ${payment.receipt_no}`}>
        {payment.voided && <p className="invoice-void">VOID · {payment.void_reason}</p>}
        <header className="invoice-head">
          <div>
            <h2>{seller}</h2>
            {seller !== settings.gymName && <p>{settings.gymName}</p>}
            {settings.address && <p className="invoice-addr">{settings.address}</p>}
            {settings.gstin && <p>GSTIN {settings.gstin}</p>}
          </div>
          <div className="invoice-title">
            <h3>{gst ? 'Tax invoice' : 'Payment receipt'}</h3>
            <p className="ref">{payment.receipt_no || payment.id}</p>
            <p>{formatDate(payment.date)}</p>
          </div>
        </header>

        <section className="invoice-to">
          <h4>Received from</h4>
          <p><strong>{payment.name}</strong></p>
          <p>{payment.member_id} · {formatPhone(payment.phone)}</p>
        </section>

        <table className="invoice-lines">
          <thead>
            <tr><th>Description</th>{gst && <th>SAC</th>}<th className="r">Amount</th></tr>
          </thead>
          <tbody>
            <tr>
              <td>
                {payment.plan} gym membership
                <span className="sub">
                  {payment.first_payment ? `Valid till ${formatDate(payment.new_expiry)}` : `${formatDate(payment.old_expiry)} to ${formatDate(payment.new_expiry)}`}
                  {payment.discount > 0 && ` · after ${formatRupees(payment.discount)} discount`}
                  {payment.balance > 0 && ` · part payment, ${formatRupees(payment.balance)} still due`}
                </span>
              </td>
              {gst && <td>999723</td>}
              <td className="r num">{paise(gst ? gst.taxable : payment.amount)}</td>
            </tr>
          </tbody>
          <tfoot>
            {gst && (
              <>
                <tr><td colSpan={2}>CGST {gst.rate / 2}%</td><td className="r num">{paise(gst.cgst)}</td></tr>
                <tr><td colSpan={2}>SGST {gst.rate / 2}%</td><td className="r num">{paise(gst.sgst)}</td></tr>
              </>
            )}
            <tr className="total"><td colSpan={gst ? 2 : 1}>Total paid</td><td className="r num">{paise(payment.amount)}</td></tr>
          </tfoot>
        </table>

        <dl className="invoice-meta">
          <div><dt>Paid by</dt><dd>{payment.mode}</dd></div>
          {!String(payment.id).startsWith('manual-') && <div><dt>Transaction ref</dt><dd className="ref">{payment.id}</dd></div>}
          {payment.recorded_by && <div><dt>Collected by</dt><dd>{payment.recorded_by}</dd></div>}
        </dl>
        <p className="invoice-foot">{gst ? 'Amounts include GST.' : 'This is a computer-generated receipt.'} Thank you for training with {settings.gymName}.</p>
      </article>
    </div>
  );
}
