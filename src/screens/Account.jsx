import { useEffect, useState } from 'react';
import { LogOut, Trash2, UserPlus } from 'lucide-react';
import { useAuth } from '../auth.jsx';
import { useActions } from '../actions.jsx';
import { api, errorText } from '../lib/api.js';
import { Button, Field } from '../components/ui.jsx';

// Signed-in user, password change and sign out. Shown on the Settings screen.
export function AccountCard() {
  const { user, signOut } = useAuth();
  const { toast } = useActions();
  const [form, setForm] = useState({ current: '', newPassword: '' });
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const changePassword = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('POST', '/account/password', form);
      setForm({ current: '', newPassword: '' });
      toast('Password changed. Other devices were signed out.', 'good');
    } catch (err) {
      toast(errorText(err), 'bad');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card settings-sec" aria-labelledby="s-account">
      <header className="settings-head">
        <h2 id="s-account">Your account</h2>
        <p className="card-sub">Signed in as <strong>{user.username}</strong> ({user.role}).</p>
      </header>
      <div className="settings-body">
        <form className="form-row" onSubmit={changePassword} noValidate>
          <Field label="Current password" htmlFor="a-cur">
            <input id="a-cur" type="password" value={form.current} onChange={set('current')} autoComplete="current-password" />
          </Field>
          <Field label="New password" htmlFor="a-new" hint="At least 8 characters.">
            <input id="a-new" type="password" value={form.newPassword} onChange={set('newPassword')} autoComplete="new-password" />
          </Field>
          <div className="action-row">
            <Button type="submit" disabled={busy || !form.current || !form.newPassword}>Change password</Button>
            <Button icon={LogOut} onClick={signOut}>Sign out</Button>
          </div>
        </form>
      </div>
    </section>
  );
}

// Owner only: list, add and remove staff accounts.
export function StaffCard() {
  const { user } = useAuth();
  const { toast } = useActions();
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState({ username: '', password: '', role: 'staff' });
  const isOwner = user.role === 'owner';

  const load = async () => {
    try {
      const res = await api('GET', '/users');
      setUsers(res.users);
    } catch (err) {
      toast(errorText(err), 'bad');
    }
  };

  useEffect(() => { if (isOwner) load(); }, [isOwner]);

  if (!isOwner) return null;

  const add = async (e) => {
    e.preventDefault();
    try {
      await api('POST', '/users', form);
      setForm({ username: '', password: '', role: 'staff' });
      toast('Account added.', 'good');
      load();
    } catch (err) {
      toast(errorText(err), 'bad');
    }
  };

  const remove = async (u) => {
    try {
      await api('DELETE', `/users/${u.id}`);
      toast(`${u.username} was removed.`, 'info');
      load();
    } catch (err) {
      toast(errorText(err), 'bad');
    }
  };

  return (
    <section className="card settings-sec" aria-labelledby="s-staff">
      <header className="settings-head">
        <h2 id="s-staff">Staff accounts</h2>
        <p className="card-sub">Each person signs in with their own account. Staff can record payments and manage members, but cannot manage accounts.</p>
      </header>
      <div className="settings-body">
        <ul className="namelist">
          {users.map((u) => (
            <li key={u.id}>
              <span>{u.username} <span className="muted">· {u.role}</span></span>
              {u.id !== user.id && (
                <Button size="sm" variant="ghost-danger" icon={Trash2} onClick={() => remove(u)}>Remove</Button>
              )}
            </li>
          ))}
        </ul>
        <form className="form-row three" onSubmit={add} noValidate>
          <Field label="Username" htmlFor="st-user">
            <input id="st-user" value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} />
          </Field>
          <Field label="Temporary password" htmlFor="st-pass" hint="At least 8 characters.">
            <input id="st-pass" type="password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} autoComplete="new-password" />
          </Field>
          <Field label="Role" htmlFor="st-role">
            <select id="st-role" value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}>
              <option value="staff">Staff</option>
              <option value="owner">Owner</option>
            </select>
          </Field>
          <div className="action-row">
            <Button type="submit" icon={UserPlus} disabled={!form.username || !form.password}>Add account</Button>
          </div>
        </form>
      </div>
    </section>
  );
}
