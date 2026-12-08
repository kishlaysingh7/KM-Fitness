import { useMemo, useState } from 'react';
import { PartyPopper, Users } from 'lucide-react';
import { useStore, useToday } from '../store.jsx';
import { useActions } from '../actions.jsx';
import { dailyReport, formatRupees, memberState } from '../lib/members.js';
import { MemberTable } from '../components/MemberTable.jsx';
import { Button, Empty } from '../components/ui.jsx';

export function CountStrip({ report, filter, setFilter }) {
  const items = [
    { id: 'active', label: 'Active members', value: report.active },
    { id: 'expiring', label: 'Expiring in 3 days', value: report.expiring, tone: report.expiring ? 'warn' : '' },
    { id: 'expired', label: 'Expired', value: report.expired, tone: report.expired ? 'bad' : '' },
    { id: 'pending', label: 'Pending payments', value: formatRupees(report.pendingAmount), sub: `${report.pending} ${report.pending === 1 ? 'member' : 'members'}`, tone: report.pending ? 'bad' : '' },
  ];
  return (
    <div className="counts" role="group" aria-label="Filter the queue">
      {items.map((it) => (
        <button key={it.id} type="button" className={`count ${it.tone || ''} ${filter === it.id ? 'on' : ''}`}
          aria-pressed={filter === it.id} onClick={() => setFilter(filter === it.id ? 'due' : it.id)}>
          <span className="count-label">{it.label}</span>
          <span className="count-value num">{it.value}</span>
          {it.sub && <span className="count-sub">{it.sub}</span>}
        </button>
      ))}
    </div>
  );
}

export function filterMembers(members, filter, today) {
  switch (filter) {
    case 'active': return members.filter((m) => m.expiry_date >= today);
    case 'expiring': return members.filter((m) => memberState(m, today) === 'expiring');
    case 'expired': return members.filter((m) => memberState(m, today) === 'expired');
    case 'pending': return members.filter((m) => m.payment_status === 'Pending');
    case 'due': return members.filter((m) => {
      const s = memberState(m, today);
      return s === 'expiring' || s === 'expired' || m.payment_status === 'Pending';
    });
    default: return members;
  }
}

const TITLES = {
  due: 'Renewal queue',
  active: 'Active members',
  expiring: 'Expiring in the next 3 days',
  expired: 'Expired memberships',
  pending: 'Pending payments',
};

export default function Today() {
  const { members, settings } = useStore();
  const { openMember } = useActions();
  const today = useToday();
  const [filter, setFilter] = useState('due');
  const report = useMemo(() => dailyReport(members, today, settings.gymName), [members, today, settings.gymName]);
  const list = useMemo(() => filterMembers(members, filter, today), [members, filter, today]);

  if (!members.length) {
    return (
      <Empty icon={Users} title="No members yet"
        action={<Button variant="primary" onClick={() => openMember()}>Add your first member</Button>}>
        Add members one by one, or import a members CSV from Settings. Today’s renewals and pending payments will show up here.
      </Empty>
    );
  }

  return (
    <>
      <CountStrip report={report} filter={filter} setFilter={setFilter} />
      <section className="card" aria-labelledby="queue-title">
        <header className="card-head">
          <h2 id="queue-title">{TITLES[filter]} <span className="muted num">{list.length}</span></h2>
          {filter !== 'due' && <Button size="sm" variant="ghost" onClick={() => setFilter('due')}>Show renewal queue</Button>}
        </header>
        {list.length ? (
          <MemberTable members={list} today={today} caption={TITLES[filter]} />
        ) : (
          <Empty icon={PartyPopper} title={filter === 'due' ? 'Nothing due today' : 'No one here'}>
            {filter === 'due'
              ? 'No membership expires in the next 3 days and every payment is in. Check back tomorrow.'
              : 'No member matches this filter right now.'}
          </Empty>
        )}
      </section>
    </>
  );
}
