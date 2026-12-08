import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, MessageCircle } from 'lucide-react';
import { useStore, useToday } from '../store.jsx';
import { useActions } from '../actions.jsx';
import { api, errorText } from '../lib/api.js';
import { formatDate } from '../lib/dates.js';
import { formatRupees, whatsappLink } from '../lib/members.js';
import { GRACE_DAYS, monthName, shiftMonth } from '../lib/reports.js';
import { Button } from '../components/ui.jsx';

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortMonth = (m) => SHORT[Number(m.slice(5, 7)) - 1];
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Horizontal bars: one row per item, value on the right.
function Bars({ rows, format = (v) => v, empty }) {
  const max = Math.max(...rows.map((r) => r.value), 0);
  if (!max) return <p className="muted">{empty}</p>;
  return (
    <ul className="hbars">
      {rows.map((r) => (
        <li key={r.label}>
          <span className="hbar-label">{r.label}</span>
          <span className="hbar-track" aria-hidden="true"><span className="hbar-fill" style={{ width: `${(r.value / max) * 100}%` }} /></span>
          <span className="hbar-value num">{format(r.value)}{r.note && <small> {r.note}</small>}</span>
        </li>
      ))}
    </ul>
  );
}

function Trend({ trend, month }) {
  const max = Math.max(...trend.map((t) => t.amount), 1);
  return (
    <ol className="vbars" aria-label="Revenue by month">
      {trend.map((t) => (
        <li key={t.month} className={t.month === month ? 'on' : ''}>
          <span className="vbar-value num">{t.amount ? formatRupees(t.amount) : '—'}</span>
          <span className="vbar-track" aria-hidden="true"><span className="vbar-fill" style={{ height: `${Math.max(2, (t.amount / max) * 100)}%` }} /></span>
          <span className="vbar-label">{shortMonth(t.month)}</span>
        </li>
      ))}
    </ol>
  );
}

function Change({ revenue, inProgress }) {
  const { previous, change } = revenue;
  const when = inProgress ? `by ${formatDate(previous.upTo).replace(/ \d{4}$/, '')}` : `in ${shortMonth(previous.month)}`;
  if (change === null) return <span className="delta">Nothing collected {when} last month</span>;
  const tone = change > 0 ? 'up' : change < 0 ? 'down' : '';
  return (
    <span className={`delta ${tone}`}>
      {change > 0 ? 'Up' : change < 0 ? 'Down' : 'Same as'} {change ? `${Math.abs(change)}% vs ` : ''}{formatRupees(previous.amount)} {when}
    </span>
  );
}

function People({ list, empty, action }) {
  if (!list.length) return <p className="muted">{empty}</p>;
  return (
    <ul className="people">
      {list.map((p) => (
        <li key={p.member_id}>
          <span>{p.name}</span>
          <span className="sub num">{formatDate(p.date)}</span>
          {action && action(p)}
        </li>
      ))}
    </ul>
  );
}

export default function MonthlyReport() {
  const { members, payments, settings } = useStore();
  const { toast, openPayment } = useActions();
  const today = useToday();
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [state, setState] = useState({ report: null, error: '', loading: true });

  // Reload when the month changes, or when a payment or member change lands in the store.
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    api('GET', `/reports/monthly?month=${month}`)
      .then(({ report }) => live && setState({ report, error: '', loading: false }))
      .catch((err) => live && setState({ report: null, error: errorText(err), loading: false }));
    return () => { live = false; };
  }, [month, members, payments]);

  const r = state.report?.month === month ? state.report : null;
  const collect = (p) => <Button size="sm" variant="ghost" onClick={() => openPayment(p.member_id)}>Collect</Button>;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(r.text);
      toast('Monthly summary copied.', 'good');
    } catch {
      toast('Copy was blocked by the browser. Select the text and copy it manually.', 'bad');
    }
  };

  return (
    <div className="stack monthly">
      <section className="card" aria-labelledby="mr-title">
        <header className="card-head wrap">
          <div className="month-nav">
            <button type="button" className="icon-btn" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month"><ChevronLeft size={20} aria-hidden="true" /></button>
            <div>
              <h2 id="mr-title">{monthName(month)}</h2>
              <p className="card-sub">{r?.inProgress ? `So far, to ${formatDate(r.upTo)}` : 'Whole month'}</p>
            </div>
            <button type="button" className="icon-btn" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= thisMonth} aria-label="Next month"><ChevronRight size={20} aria-hidden="true" /></button>
          </div>
          <div className="head-actions">
            <Button size="sm" icon={Copy} onClick={copy} disabled={!r}>Copy summary</Button>
            <Button size="sm" icon={MessageCircle} disabled={!r || !settings.ownerPhone} title={settings.ownerPhone ? '' : 'Add the owner WhatsApp number in Settings'}
              onClick={() => window.open(whatsappLink(settings.ownerPhone, r.text), '_blank', 'noopener')}>
              WhatsApp owner
            </Button>
          </div>
        </header>
        {state.error && <p className="card-foot-note text-bad">{state.error}</p>}
        {!r && !state.error && <p className="card-foot-note">Working out {monthName(month)}…</p>}
        {r && (
          <dl className="report-figures">
            <div>
              <dt>Revenue</dt>
              <dd className="num">{formatRupees(r.revenue.amount)}</dd>
              <Change revenue={r.revenue} inProgress={r.inProgress} />
            </div>
            <div>
              <dt>Renewal rate</dt>
              <dd className="num">{r.renewals.rate === null ? '—' : `${r.renewals.rate}%`}</dd>
              <span className="delta">{r.renewals.renewed.length} of {r.renewals.renewed.length + r.renewals.lapsed.length} renewed</span>
            </div>
            <div>
              <dt>New joins</dt>
              <dd className="num">{r.joins.count}</dd>
              <span className="delta">{r.joins.bySource[0] ? `Most from ${r.joins.bySource[0].source}` : 'None yet'}</span>
            </div>
            <div className={r.dues.total ? 'bad' : ''}>
              <dt>Outstanding dues</dt>
              <dd className="num">{formatRupees(r.dues.total)}</dd>
              <span className="delta">{plural(r.dues.count, 'member')}, as of today</span>
            </div>
          </dl>
        )}
      </section>

      {r && (
        <>
          <div className="report-grid">
            <section className="card report-panel" aria-labelledby="mr-trend">
              <h3 id="mr-trend">Revenue, last 6 months</h3>
              <Trend trend={r.revenue.trend} month={month} />
            </section>

            <section className="card report-panel" aria-labelledby="mr-modes">
              <h3 id="mr-modes">Collected by</h3>
              <Bars
                rows={r.byMode.filter((m) => m.amount || m.mode !== 'Razorpay').map((m) => ({ label: m.mode, value: m.amount, note: m.share ? `· ${m.share}%` : '' }))}
                format={formatRupees}
                empty="Nothing collected this month yet."
              />
              <p className="panel-foot">{plural(r.revenue.payments, 'payment')}{r.revenue.discounts ? ` · ${formatRupees(r.revenue.discounts)} given as discounts` : ''}</p>
            </section>

            <section className="card report-panel" aria-labelledby="mr-renew">
              <h3 id="mr-renew">Renewals and churn</h3>
              <dl className="mini-figures">
                <div className="good"><dt>Renewed</dt><dd className="num">{r.renewals.renewed.length}</dd></div>
                <div className={r.renewals.lapsed.length ? 'bad' : ''}><dt>Lapsed</dt><dd className="num">{r.renewals.lapsed.length}</dd></div>
                <div><dt>Still due</dt><dd className="num">{r.renewals.stillDue.length}</dd></div>
                <div><dt>Churn</dt><dd className="num">{r.renewals.churnRate === null ? '—' : `${r.renewals.churnRate}%`}</dd></div>
              </dl>
              <p className="panel-foot">
                Of the {plural(r.renewals.due, 'plan')} ending in {shortMonth(month)}. Lapsed means not renewed {GRACE_DAYS} days after expiry.
                Churn is lapsed members out of the {r.renewals.activeAtStart} active on 1 {shortMonth(month)}.
              </p>
              {r.renewals.lapsed.length > 0 && (
                <>
                  <h4>Lapsed: call these to win them back</h4>
                  <People list={r.renewals.lapsed} action={collect} />
                </>
              )}
              {r.renewals.stillDue.length > 0 && (
                <>
                  <h4>Still due to renew</h4>
                  <People list={r.renewals.stillDue} action={collect} />
                </>
              )}
            </section>

            <section className="card report-panel" aria-labelledby="mr-joins">
              <h3 id="mr-joins">New joins by source</h3>
              <Bars rows={r.joins.bySource.map((s) => ({ label: s.source, value: s.count }))} empty={`No one joined in ${shortMonth(month)}.`} />
              {r.joins.bySource.some((s) => s.source === 'Not recorded') && (
                <p className="panel-foot">Ask every new member how they found you; it is on the new member form.</p>
              )}
              {r.joins.members.length > 0 && <People list={r.joins.members} />}
            </section>
          </div>

          <section className="card" aria-labelledby="mr-dues">
            <header className="card-head wrap">
              <div>
                <h2 id="mr-dues">Outstanding dues</h2>
                <p className="card-sub">Everyone who owes money today, oldest first. Age counts from the start of the unpaid plan period.</p>
              </div>
              <strong className="dues-total num">{formatRupees(r.dues.total)}</strong>
            </header>
            {r.dues.count ? (
              <>
                <dl className="dues-buckets">
                  {r.dues.buckets.map((b, i) => (
                    <div key={b.label} className={b.amount && i >= 2 ? 'bad' : ''}>
                      <dt>{b.label}</dt>
                      <dd className="num">{formatRupees(b.amount)}<small> · {b.count}</small></dd>
                    </div>
                  ))}
                </dl>
                <table className="dues-table">
                  <thead><tr><th>Member</th><th>Owing since</th><th className="r">Days</th><th className="r">Amount</th><th><span className="sr-only">Collect</span></th></tr></thead>
                  <tbody>
                    {r.dues.list.map((d) => (
                      <tr key={d.member_id} className={d.days > 60 ? 'old' : ''}>
                        <td>{d.name}</td>
                        <td className="num">{formatDate(d.since)}</td>
                        <td className="r num">{d.days}</td>
                        <td className="r num"><strong>{formatRupees(d.amount)}</strong></td>
                        <td className="r">{collect(d)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : <p className="card-foot-note">Nobody owes anything. Every plan is paid up.</p>}
          </section>
        </>
      )}
    </div>
  );
}
