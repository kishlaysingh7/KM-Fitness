import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, BellOff, MessageCircle, Pencil } from 'lucide-react';
import { formatDate } from '../lib/dates.js';
import { amountToCollect, balanceDue, daysLeft, extraPaid, formatPhone, formatRupees, hasConsent, isPartPaid } from '../lib/members.js';
import { useActions } from '../actions.jsx';
import { DaysPill, PaymentPill } from './pills.jsx';
import { Button } from './ui.jsx';

const SORTS = {
  name: (a, b) => a.name.localeCompare(b.name),
  expiry: (a, b) => (a.expiry_date || '').localeCompare(b.expiry_date || ''),
  plan: (a, b) => (a.plan_months - b.plan_months) || a.name.localeCompare(b.name),
  fee: (a, b) => a.fee - b.fee,
};

function SortHead({ id, label, sort, setSort, className }) {
  const active = sort.key === id;
  const Icon = sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th className={className} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="th-sort" onClick={() => setSort({ key: id, dir: active && sort.dir === 'asc' ? 'desc' : 'asc' })}>
        {label}{active && <Icon size={14} aria-hidden="true" />}
      </button>
    </th>
  );
}

export function MemberTable({ members, today, defaultSort = { key: 'expiry', dir: 'asc' }, showEdit = true, caption }) {
  const { openPayment, openMember, remind } = useActions();
  const [sort, setSort] = useState(defaultSort);
  const rows = useMemo(() => {
    const list = members.slice().sort(SORTS[sort.key]);
    return sort.dir === 'desc' ? list.reverse() : list;
  }, [members, sort]);

  return (
    <table className="mtable">
      {caption && <caption className="sr-only">{caption}</caption>}
      <thead>
        <tr>
          <th className="c-due">Due</th>
          <SortHead id="name" label="Member" sort={sort} setSort={setSort} />
          <SortHead id="plan" label="Plan" sort={sort} setSort={setSort} />
          <SortHead id="expiry" label="Expiry" sort={sort} setSort={setSort} className="c-exp" />
          <th>Payment</th>
          <th className="c-actions"><span className="sr-only">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        {rows.map((m) => (
          <tr key={m.member_id}>
            <td className="c-due"><DaysPill member={m} today={today} /></td>
            <td className="c-name">
              <strong>{m.name}</strong>
              <span className="sub num">{formatPhone(m.phone)}</span>
            </td>
            <td className="c-plan" data-exp={formatDate(m.expiry_date)}>{m.plan}<span className="sub num">{formatRupees(m.fee)}</span></td>
            <td className="c-exp num">{formatDate(m.expiry_date)}</td>
            <td className="c-pay">
              <PaymentPill status={m.payment_status} expired={daysLeft(m, today) < 0} />
              {isPartPaid(m) && <span className="sub num">{formatRupees(balanceDue(m))} left</span>}
              {extraPaid(m) > 0 && <span className="sub num">{formatRupees(extraPaid(m))} extra</span>}
            </td>
            <td className="c-actions">
              <div className="row-actions">
                {hasConsent(m) ? (
                  <Button size="sm" icon={MessageCircle} onClick={() => remind(m)}
                    title={`Send a renewal reminder to ${m.name}`} aria-label={`WhatsApp reminder to ${m.name}`}>
                    <span className="lbl">WhatsApp</span>
                  </Button>
                ) : (
                  <span className="no-consent" title="This member has not agreed to WhatsApp messages">
                    <BellOff size={16} aria-hidden="true" /> No consent
                  </span>
                )}
                <Button size="sm" variant={(daysLeft(m, today) ?? 1) <= 0 ? 'primary' : undefined} onClick={() => openPayment(m.member_id)} aria-label={`Collect ${formatRupees(amountToCollect(m))} from ${m.name}`}>
                  Collect {formatRupees(amountToCollect(m))}
                </Button>
                {showEdit && (
                  <button type="button" className="icon-btn" onClick={() => openMember(m)} aria-label={`Edit ${m.name}`}>
                    <Pencil size={17} aria-hidden="true" />
                  </button>
                )}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
