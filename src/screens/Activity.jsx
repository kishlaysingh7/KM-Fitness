import { useCallback, useEffect, useState } from 'react';
import { History } from 'lucide-react';
import { useActions } from '../actions.jsx';
import { api, errorText } from '../lib/api.js';
import { Button, Empty, Pill } from '../components/ui.jsx';

const LABELS = {
  'member.add': ['New member', 'neutral'],
  'member.update': ['Member changed', 'warn'],
  'member.delete': ['Member removed', 'bad'],
  'member.consent': ['Consent', 'neutral'],
  'payment.record': ['Payment', 'good'],
  'payment.void': ['Payment voided', 'bad'],
  'closing.submit': ['Day closed', 'neutral'],
  'closing.recount': ['Recount', 'warn'],
  'settings.change': ['Settings', 'warn'],
  'user.add': ['Account added', 'neutral'],
  'user.remove': ['Account removed', 'warn'],
  'data.import': ['CSV import', 'warn'],
  'data.sample': ['Sample data', 'bad'],
  'data.clear': ['Data cleared', 'bad'],
  'backup.download': ['Backup downloaded', 'warn'],
};

const when = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const PAGE = 100;

// Owner only. Every change anyone makes, newest first. Entries cannot be edited or deleted from the app.
export default function Activity() {
  const { toast } = useActions();
  const [entries, setEntries] = useState([]);
  const [users, setUsers] = useState([]);
  const [who, setWho] = useState('');
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (before) => {
    setLoading(true);
    try {
      const q = new URLSearchParams({ limit: String(PAGE) });
      if (before) q.set('before', String(before));
      if (who) q.set('user', who);
      const res = await api('GET', `/audit?${q}`);
      setEntries((list) => (before ? [...list, ...res.entries] : res.entries));
      setMore(res.entries.length === PAGE);
    } catch (err) {
      toast(errorText(err), 'bad');
    } finally {
      setLoading(false);
    }
  }, [who, toast]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api('GET', '/users').then((r) => setUsers(r.users)).catch(() => {});
  }, []);

  return (
    <section className="card" aria-label="Activity log">
      <header className="card-head wrap">
        <p className="card-sub">Every change anyone makes: payments, discounts, voids, edits to fees or dates, and cash counts. Nobody can edit this list.</p>
        <label className="inline-select">
          <span>Person</span>
          <select value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Everyone</option>
            {users.map((u) => <option key={u.id} value={u.username}>{u.username}</option>)}
          </select>
        </label>
      </header>
      {!entries.length && !loading ? (
        <Empty icon={History} title="Nothing recorded yet">Changes appear here as soon as anyone records a payment or edits a member.</Empty>
      ) : (
        <ul className="activity">
          {entries.map((e) => {
            const [label, tone] = LABELS[e.action] || [e.action, 'neutral'];
            return (
              <li key={e.id}>
                <span className="activity-when num">{when(e.at)}</span>
                <Pill tone={tone}>{label}</Pill>
                <span className="activity-detail">{e.detail}</span>
                <span className="activity-who">{e.username}</span>
              </li>
            );
          })}
        </ul>
      )}
      {more && (
        <p className="card-foot-note">
          <Button size="sm" variant="ghost" disabled={loading} onClick={() => load(entries[entries.length - 1].id)}>{loading ? 'Loading…' : 'Show older'}</Button>
        </p>
      )}
    </section>
  );
}
