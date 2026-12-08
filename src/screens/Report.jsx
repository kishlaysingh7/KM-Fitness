import { useMemo, useState } from 'react';
import { Copy, Mail, MessageCircle } from 'lucide-react';
import { useStore, useToday } from '../store.jsx';
import { useActions } from '../actions.jsx';
import { useAuth } from '../auth.jsx';
import { formatDate, formatLongToday } from '../lib/dates.js';
import { dailyReport, formatRupees, whatsappLink } from '../lib/members.js';
import { Button, Segmented } from '../components/ui.jsx';
import MonthlyReport from './MonthlyReport.jsx';

function NameList({ title, list, empty, action }) {
  return (
    <div className="namelist">
      <h3>{title} <span className="muted num">{list.length}</span></h3>
      {list.length ? (
        <ul>
          {list.map((m) => (
            <li key={m.member_id}>
              <span>{m.name}</span>
              <span className="sub num">{formatDate(m.expiry_date)}</span>
              {action && action(m)}
            </li>
          ))}
        </ul>
      ) : <p className="muted">{empty}</p>}
    </div>
  );
}

export default function Report() {
  const isOwner = useAuth().user.role === 'owner';
  const [view, setView] = useState('month');
  if (!isOwner) return <DailyReport />;
  return (
    <div className="stack">
      <div className="report-switch">
        <Segmented name="Report period" value={view} onChange={setView}
          options={[{ value: 'month', label: 'This month' }, { value: 'today', label: 'Today' }]} />
      </div>
      {view === 'month' ? <MonthlyReport /> : <DailyReport />}
    </div>
  );
}

function DailyReport() {
  const { members, settings } = useStore();
  const { toast, openPayment } = useActions();
  const today = useToday();
  const report = useMemo(() => dailyReport(members, today, settings.gymName), [members, today, settings.gymName]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report.text);
      toast('Report copied. Paste it anywhere.', 'good');
    } catch {
      toast('Copy was blocked by the browser. Select the text and copy it manually.', 'bad');
    }
  };

  const owner = settings.ownerPhone;
  const collect = (m) => <Button size="sm" variant="ghost" onClick={() => openPayment(m.member_id)}>Collect</Button>;

  return (
    <div className="stack">
      <section className="card" aria-labelledby="rep-title">
        <header className="card-head wrap">
          <div>
            <h2 id="rep-title">Daily report</h2>
            <p className="card-sub">{formatLongToday()}</p>
          </div>
          <div className="head-actions">
            <Button size="sm" icon={Copy} onClick={copy}>Copy</Button>
            <Button size="sm" icon={Mail} disabled={!settings.ownerEmail} title={settings.ownerEmail ? '' : 'Add the owner email in Settings'}
              onClick={() => { window.location.href = `mailto:${settings.ownerEmail}?subject=${encodeURIComponent(`${settings.gymName} report ${today}`)}&body=${encodeURIComponent(report.text)}`; }}>
              Email owner
            </Button>
            <Button size="sm" icon={MessageCircle} disabled={!owner} title={owner ? '' : 'Add the owner WhatsApp number in Settings'}
              onClick={() => window.open(whatsappLink(owner, report.text), '_blank', 'noopener')}>
              WhatsApp owner
            </Button>
          </div>
        </header>
        <dl className="report-figures">
          <div><dt>Active</dt><dd className="num">{report.active}</dd></div>
          <div className={report.expiring ? 'warn' : ''}><dt>Expiring in 3 days</dt><dd className="num">{report.expiring}</dd></div>
          <div className={report.expired ? 'bad' : ''}><dt>Expired</dt><dd className="num">{report.expired}</dd></div>
          <div className={report.pending ? 'bad' : ''}><dt>Pending payments</dt><dd className="num">{formatRupees(report.pendingAmount)}<small> · {report.pending} {report.pending === 1 ? 'member' : 'members'}</small></dd></div>
        </dl>
        <pre className="report-text">{report.text}</pre>
        {(!settings.ownerEmail || !owner) && (
          <p className="card-foot-note">
            Add the owner’s {!owner && 'WhatsApp number'}{!owner && !settings.ownerEmail && ' and '}{!settings.ownerEmail && 'email'} in <a href="#/settings">Settings</a> to send this report in one tap.
          </p>
        )}
      </section>
      <section className="card lists" aria-label="Who is behind the numbers">
        <NameList title="Expiring in 3 days" list={report.lists.expiring} empty="No one." />
        <NameList title="Expired" list={report.lists.expired} empty="No one has lapsed." action={collect} />
        <NameList title="Pending payments" list={report.lists.pending} empty="All payments are in." action={collect} />
      </section>
    </div>
  );
}
