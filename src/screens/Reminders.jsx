import { useMemo } from 'react';
import { BellOff, Check, MessageCircle } from 'lucide-react';
import { useStore, useToday } from '../store.jsx';
import { reminderMessage, useActions } from '../actions.jsx';
import { describeDaysLeft, formatDate } from '../lib/dates.js';
import { formatPhone, reminderCandidates } from '../lib/members.js';
import { Button, Empty, Pill } from '../components/ui.jsx';

export default function Reminders() {
  const { members, settings, setConsent } = useStore();
  const { remind, toast } = useActions();
  const today = useToday();

  const list = useMemo(
    () => reminderCandidates(members, today, settings.remindDays).sort((a, b) => a.days - b.days || a.member.name.localeCompare(b.member.name)),
    [members, today, settings.remindDays],
  );
  const sortedDays = settings.remindDays.slice().sort((a, b) => b - a);
  const rule = sortedDays.map((d) => (d === 0 ? 'on the expiry day' : `${d} ${d === 1 ? 'day' : 'days'} before`)).join(' and ');
  const dueWindow = sortedDays.map((d) => (d === 0 ? 'today' : `in ${d} ${d === 1 ? 'day' : 'days'}`)).join(' or ');

  const sample = list[0]?.member || members[0];

  const recordConsent = async (m) => {
    try {
      await setConsent(m.member_id, true);
      toast(`Consent recorded for ${m.name}.`, 'good');
    } catch (err) {
      toast(err.message, 'bad');
    }
  };

  return (
    <div className="stack">
      <section className="card" aria-labelledby="rem-title">
        <header className="card-head wrap">
          <div>
            <h2 id="rem-title">Today’s reminders <span className="muted num">{list.length}</span></h2>
            <p className="card-sub">Reminders go out {rule}, once a day, only to members who agreed to WhatsApp messages.</p>
          </div>
        </header>
        {!list.length ? (
          <Empty icon={Check} title="No reminders due today">
            No membership ends {dueWindow}. The list refills itself each morning.
          </Empty>
        ) : (
          <ul className="rem-list">
            {list.map(({ member: m, days, sentToday, consent }) => (
              <li key={m.member_id} className={sentToday ? 'done' : ''}>
                <div className="rem-who">
                  <strong>{m.name}</strong>
                  <span className="sub num">{formatPhone(m.phone)} · expires {formatDate(m.expiry_date)}</span>
                </div>
                <Pill tone={days === 0 ? 'bad' : 'warn'}>{describeDaysLeft(days)}</Pill>
                <div className="rem-act">
                  {!consent ? (
                    <>
                      <span className="rem-state"><BellOff size={16} aria-hidden="true" /> No consent</span>
                      <Button size="sm" onClick={() => recordConsent(m)}>Mark consent given</Button>
                    </>
                  ) : sentToday ? (
                    <span className="rem-state ok"><Check size={16} aria-hidden="true" /> Sent today</span>
                  ) : (
                    <Button size="sm" variant="primary" icon={MessageCircle} onClick={() => remind(m)}>Open WhatsApp</Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {sample && (
        <section className="card" aria-labelledby="tpl-title">
          <header className="card-head"><h2 id="tpl-title">Message preview</h2></header>
          <div className="bubble-wrap">
            <p className="bubble">{reminderMessage(settings, sample)}</p>
          </div>
          <p className="card-foot-note">
            Opens WhatsApp with this text ready to send. Change the wording in Settings.
          </p>
        </section>
      )}
    </div>
  );
}
