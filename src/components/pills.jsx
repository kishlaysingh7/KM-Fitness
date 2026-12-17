import { describeDaysLeft } from '../lib/dates.js';
import { daysLeft } from '../lib/members.js';
import { Pill } from './ui.jsx';

export function DaysPill({ member, today }) {
  const d = daysLeft(member, today);
  if (d === null) return <Pill>No expiry</Pill>;
  const tone = d < 0 ? 'bad' : d <= 3 ? (d === 0 ? 'bad' : 'warn') : 'neutral';
  return <Pill tone={tone}>{d < 0 ? `Expired ${describeDaysLeft(d)}` : describeDaysLeft(d)}</Pill>;
}

export function PaymentPill({ status, expired = false }) {
  if (status === 'Paid' && expired) return <Pill tone="bad">Renewal due</Pill>;
  return status === 'Paid' ? <Pill tone="good">Paid</Pill> : <Pill tone="warn">Pending</Pill>;
}
