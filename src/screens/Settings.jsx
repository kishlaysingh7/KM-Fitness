import { useEffect, useState } from 'react';
import { Download, HardDrive, RotateCcw, Trash2, Upload } from 'lucide-react';
import { useStore, useToday } from '../store.jsx';
import { useActions } from '../actions.jsx';
import { errorText } from '../lib/api.js';
import { backupWhen, downloadBackup, useBackupStatus } from '../lib/backup.js';
import { normalizePhone } from '../lib/members.js';
import { downloadFile, toCSV } from '../lib/csv.js';
import { Button, Field } from '../components/ui.jsx';
import { useAuth } from '../auth.jsx';
import { useCsvImport } from './Members.jsx';
import { AccountCard, StaffCard } from './Account.jsx';

function Section({ id, title, sub, children }) {
  return (
    <section className="card settings-sec" aria-labelledby={id}>
      <header className="settings-head">
        <h2 id={id}>{title}</h2>
        {sub && <p className="card-sub">{sub}</p>}
      </header>
      <div className="settings-body">{children}</div>
    </section>
  );
}

export default function Settings() {
  const { user } = useAuth();
  if (user.role !== 'owner') {
    return (
      <div className="stack settings">
        <AccountCard />
        <p className="notice">Only the owner can change gym settings, plans, fees and discounts.</p>
      </div>
    );
  }
  return <OwnerSettings />;
}

function OwnerSettings() {
  const store = useStore();
  const { settings, updateSettings, members } = store;
  const { toast } = useActions();
  const today = useToday();
  const csv = useCsvImport();
  const [draft, setDraft] = useState(settings);
  const [days, setDays] = useState(settings.remindDays.join(', '));
  const [confirmClear, setConfirmClear] = useState(false);
  const backup = useBackupStatus(true);
  const [backingUp, setBackingUp] = useState(false);

  useEffect(() => { setDraft(settings); setDays(settings.remindDays.join(', ')); }, [settings]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(settings) || days !== settings.remindDays.join(', ');
  const set = (key) => (e) => setDraft((d) => ({ ...d, [key]: e.target.value }));
  const setMoney = (key) => (e) => setDraft((d) => ({ ...d, [key]: e.target.value.replace(/[^\d]/g, '') }));
  const setPlan = (i, key) => (e) => setDraft((d) => ({
    ...d,
    plans: d.plans.map((p, j) => (j === i ? { ...p, [key]: key === 'name' ? e.target.value : Number(e.target.value.replace(/\D/g, '')) || 0 } : p)),
  }));

  const save = async (e) => {
    e?.preventDefault();
    const parsed = [...new Set(days.split(/[,\s]+/).filter(Boolean).map(Number))].filter((n) => Number.isInteger(n) && n >= 0 && n <= 30);
    if (!parsed.length) return toast('Reminder days must be numbers like 3, 0.', 'bad');
    if (draft.plans.some((p) => !p.name.trim() || !p.months)) return toast('Every plan needs a name and at least 1 month.', 'bad');
    try {
      await updateSettings({
        ...draft,
        ownerPhone: draft.ownerPhone ? normalizePhone(draft.ownerPhone) : '',
        remindDays: parsed,
        joiningFee: Number(draft.joiningFee) || 0,
        maxStaffDiscount: Number(draft.maxStaffDiscount) || 0,
        gstRate: Number(draft.gstRate) || 0,
        ownerIdleMinutes: Number(draft.ownerIdleMinutes) || 0,
      });
      toast('Settings saved.', 'good');
    } catch (err) {
      toast(errorText(err), 'bad');
    }
  };

  const loadSampleMembers = async () => {
    try {
      await store.loadSample();
      toast('Sample members loaded.', 'info');
    } catch (err) {
      toast(errorText(err), 'bad');
    }
  };

  const fullBackup = async () => {
    setBackingUp(true);
    try {
      const name = await downloadBackup();
      toast(`Saved ${name}. Move it to your phone, Google Drive or a pen drive.`, 'good');
    } catch (err) {
      toast(errorText(err), 'bad');
    } finally {
      setBackingUp(false);
    }
  };

  const clearEverything = async () => {
    setConfirmClear(false);
    try {
      await store.clearAll();
      toast('All members and payments were deleted.', 'info');
    } catch (err) {
      toast(errorText(err), 'bad');
    }
  };

  return (
    <div className="stack settings">
      {csv.element}
      {/* These cards have their own forms, so they must stay outside the settings form below:
          a form inside a form makes the browser reload the page instead of calling the API. */}
      <AccountCard />
      <StaffCard />
      <section className="card settings-sec" aria-labelledby="s-activity">
        <header className="settings-head">
          <h2 id="s-activity">Activity log</h2>
          <p className="card-sub">See every payment, discount, void and edit, and who made it.</p>
        </header>
        <div className="settings-body"><div className="action-row"><a className="btn btn-secondary" href="#/activity">Open activity log</a></div></div>
      </section>

      <form className="stack" onSubmit={save} noValidate>
      <Section id="s-gym" title="Gym details" sub="Used in reminders, receipts and the daily report.">
        <div className="form-row three">
          <Field label="Gym name" htmlFor="s-name"><input id="s-name" value={draft.gymName} onChange={set('gymName')} /></Field>
          <Field label="Owner WhatsApp" htmlFor="s-owner" hint="Gets the daily report."><input id="s-owner" inputMode="tel" value={draft.ownerPhone} onChange={set('ownerPhone')} placeholder="98765 43210" /></Field>
          <Field label="Owner email" htmlFor="s-email"><input id="s-email" type="email" value={draft.ownerEmail} onChange={set('ownerEmail')} placeholder="owner@example.com" /></Field>
        </div>
      </Section>

      <Section id="s-plans" title="Plans and fees" sub="Changing a fee here affects new members only.">
        <div className="plan-grid" role="table" aria-label="Plans">
          <div className="plan-row head" role="row"><span role="columnheader">Plan</span><span role="columnheader">Months</span><span role="columnheader">Fee (₹)</span></div>
          {draft.plans.map((p, i) => (
            <div className="plan-row" role="row" key={i}>
              <input aria-label={`Plan ${i + 1} name`} value={p.name} onChange={setPlan(i, 'name')} />
              <input aria-label={`${p.name} months`} className="num" inputMode="numeric" value={p.months} onChange={setPlan(i, 'months')} />
              <input aria-label={`${p.name} fee`} className="num" inputMode="numeric" value={p.fee} onChange={setPlan(i, 'fee')} />
            </div>
          ))}
        </div>
      </Section>

      <Section id="s-billing" title="Billing, discounts and invoices" sub="Controls what staff can charge, and what goes on every receipt.">
        <div className="form-row three">
          <Field label="Joining fee (₹)" htmlFor="s-join" hint="Added to every new member’s first payment. Staff cannot change it.">
            <input id="s-join" className="num" inputMode="numeric" value={draft.joiningFee} onChange={setMoney('joiningFee')} />
          </Field>
          <Field label="Most discount staff can give (₹)" htmlFor="s-cap" hint="Per member, per billing period, across all part payments. 0 means only you can give discounts.">
            <input id="s-cap" className="num" inputMode="numeric" value={draft.maxStaffDiscount} onChange={setMoney('maxStaffDiscount')} />
          </Field>
          <Field label="UPI ID" htmlFor="s-upi" hint="Shows a payment QR with the amount filled in.">
            <input id="s-upi" value={draft.upiId} onChange={set('upiId')} placeholder="yourgym@okaxis" autoComplete="off" />
          </Field>
        </div>
        <div className="form-row three">
          <Field label="Business name on invoices" htmlFor="s-legal" hint="Leave blank to use the gym name.">
            <input id="s-legal" value={draft.legalName} onChange={set('legalName')} />
          </Field>
          <Field label="GSTIN" htmlFor="s-gstin" hint="Only if you are GST registered.">
            <input id="s-gstin" value={draft.gstin} onChange={set('gstin')} placeholder="27ABCDE1234F1Z5" autoComplete="off" />
          </Field>
          <Field label="GST on fees" htmlFor="s-gst" hint="Fees already include GST; invoices show the CGST and SGST split.">
            <select id="s-gst" value={draft.gstRate} onChange={set('gstRate')}>
              <option value={0}>No GST</option>
              <option value={5}>5%</option>
              <option value={12}>12%</option>
              <option value={18}>18% (usual for gyms)</option>
            </select>
          </Field>
        </div>
        <div className="form-row">
          <Field label="Address on invoices" htmlFor="s-addr">
            <textarea id="s-addr" rows={2} value={draft.address} onChange={set('address')} />
          </Field>
          <Field label="Receipt number prefix" htmlFor="s-prefix" hint={`Receipts read ${(draft.receiptPrefix || 'RCP').toUpperCase()}/2026-27/0001 and restart each April.`}>
            <input id="s-prefix" className="narrow" value={draft.receiptPrefix} onChange={set('receiptPrefix')} maxLength={10} />
          </Field>
        </div>
      </Section>

      <Section id="s-desk" title="Shared desk" sub="Stops staff using your owner account if you leave it signed in at the front desk.">
        <Field label="Sign me out after" htmlFor="s-idle" hint="Counted from your last tap or key press. Staff accounts stay signed in for their shift. The lock button at the top signs anyone out at once.">
          <select id="s-idle" className="narrow" value={draft.ownerIdleMinutes} onChange={set('ownerIdleMinutes')}>
            <option value={5}>5 minutes of no use</option>
            <option value={15}>15 minutes of no use</option>
            <option value={30}>30 minutes of no use</option>
            <option value={60}>1 hour of no use</option>
            <option value={0}>Never (only on your own device)</option>
          </select>
        </Field>
      </Section>

      <Section id="s-rem" title="Reminders" sub="Keep it to two messages per renewal so members don’t report them as spam.">
        <Field label="Days before expiry" htmlFor="s-days" hint="0 means on the expiry day. Default is 3, 0.">
          <input id="s-days" className="num narrow" value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
        <Field label="Message" htmlFor="s-tpl" hint="Placeholders: {{name}}, {{expiry_date}}, {{plan}}, {{fee}}, {{gym}}. Keep offers out so Meta treats it as a utility message.">
          <textarea id="s-tpl" rows={4} value={draft.reminderTemplate} onChange={set('reminderTemplate')} />
        </Field>
      </Section>

      {dirty && (
        <div className="savebar">
          <span>You have unsaved changes.</span>
          <Button onClick={() => { setDraft(settings); setDays(settings.remindDays.join(', ')); }}>Discard</Button>
          <Button variant="primary" type="submit">Save settings</Button>
        </div>
      )}
      </form>

      <Section id="s-backup" title="Backup and data" sub="Your data lives on this computer. Keep a copy somewhere else too, in case it breaks or is stolen.">
        {backup && (
          <ul className="backup-facts">
            <li>
              <strong>Daily copy on this computer: </strong>
              {!backup.automatic ? 'off.'
                : backup.latestAt ? `last saved ${backupWhen(backup.latestAt)}. The newest ${backup.keep} are kept.`
                  : 'none saved yet. Check the server window for errors.'}
            </li>
            <li>
              <strong>Copy saved off this computer: </strong>
              {backup.lastDownload ? `last downloaded ${backupWhen(backup.lastDownload.at)} by ${backup.lastDownload.by}.` : 'never. Download one now.'}
            </li>
          </ul>
        )}
        <div className="action-row">
          <Button variant="primary" icon={HardDrive} onClick={fullBackup} disabled={backingUp}>{backingUp ? 'Preparing…' : 'Download full backup'}</Button>
          <Button icon={Download} onClick={() => downloadFile(`members-${today}.csv`, toCSV(members))} disabled={!members.length}>Export members CSV</Button>
          <Button icon={Upload} onClick={csv.pick}>Import CSV</Button>
          <Button icon={RotateCcw} onClick={loadSampleMembers} disabled={members.length > 0}
            title={members.length ? 'Only available when there are no members, so real data is never replaced.' : undefined}>Load sample members</Button>
          {!confirmClear ? (
            <Button variant="ghost-danger" icon={Trash2} onClick={() => setConfirmClear(true)}>Clear all data</Button>
          ) : (
            <span className="confirm-inline">
              <span>Delete all {members.length} members and their payments?</span>
              <Button variant="danger" size="sm" onClick={clearEverything}>Delete everything</Button>
              <Button size="sm" onClick={() => setConfirmClear(false)}>Keep</Button>
            </span>
          )}
        </div>
        <p className="form-meta">The full backup has every member, payment, receipt number and the activity log. To put one back, whoever runs the server follows “Restoring a backup” in the README.</p>
      </Section>
    </div>
  );
}
