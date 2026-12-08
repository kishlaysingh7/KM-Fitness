import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { api, errorText } from '../lib/api.js';
import { AUTO_STALE_DAYS, OFFSITE_DAYS, backupWhen, daysSince, downloadBackup, useBackupStatus } from '../lib/backup.js';
import { Button } from './ui.jsx';
import { useActions } from '../actions.jsx';

const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
// Shared between tabs, so an idle tab does not sign out a tab that is in use.
const LAST_ACTIVE = 'gym:lastActive';

export const idleNotice = (minutes) => `Locked after ${minutes} minutes of no use, so nobody else at the desk can use the owner account. Sign in again.`;

// Signs the owner out after `minutes` without a tap or key press. The server enforces the same limit,
// so this hook mainly makes it visible; it also tells the server about use that makes no API call.
export function useIdleLock(minutes, signOut) {
  useEffect(() => {
    if (!minutes) return undefined;
    const limit = minutes * 60000;
    let last = Date.now();
    let told = last;
    localStorage.setItem(LAST_ACTIVE, String(last));
    const active = () => {
      last = Date.now();
      localStorage.setItem(LAST_ACTIVE, String(last));
      if (last - told > 60000) {
        told = last;
        api('GET', '/auth/status').catch(() => {});
      }
    };
    const check = () => {
      const newest = Math.max(last, Number(localStorage.getItem(LAST_ACTIVE)) || 0);
      if (Date.now() - newest >= limit) signOut(idleNotice(minutes));
    };
    ACTIVITY.forEach((e) => window.addEventListener(e, active, { passive: true }));
    document.addEventListener('visibilitychange', check);
    const timer = setInterval(check, 15000);
    return () => {
      ACTIVITY.forEach((e) => window.removeEventListener(e, active));
      document.removeEventListener('visibilitychange', check);
      clearInterval(timer);
    };
  }, [minutes, signOut]);
}

// Says why a backup is needed now, or null when backups are fine.
function backupProblem(status, nowMs = Date.now()) {
  if (!status) return null;
  if (status.automatic) {
    const autoAge = daysSince(status.latestAt, nowMs);
    if (autoAge === null || autoAge >= AUTO_STALE_DAYS) {
      return status.latestAt
        ? `Daily backups have stopped. The newest copy on this computer is from ${backupWhen(status.latestAt)}. Check the server window for errors, and download a backup now.`
        : 'No daily backup has been saved on this computer. Check the server window for errors, and download a backup now.';
    }
  }
  const age = daysSince(status.lastDownload?.at, nowMs);
  if (age === null) return 'You have not saved a backup anywhere except this computer. If it breaks or is stolen, every member and payment goes with it.';
  if (age >= OFFSITE_DAYS) return `Your last backup saved off this computer was ${age} days ago.`;
  return null;
}

export function BackupReminder() {
  const status = useBackupStatus(true);
  const { toast } = useActions();
  const [busy, setBusy] = useState(false);
  const problem = backupProblem(status);
  if (!problem) return null;

  const download = async () => {
    setBusy(true);
    try {
      const name = await downloadBackup();
      toast(`Saved ${name}. Move it to your phone, Google Drive or a pen drive.`, 'good');
    } catch (err) {
      toast(errorText(err), 'bad');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="notice notice-warn backup-nag" role="status">
      <p>{problem} Keep the copy on your phone, Google Drive or a pen drive.</p>
      <Button size="sm" icon={Download} onClick={download} disabled={busy}>{busy ? 'Preparing…' : 'Download backup'}</Button>
    </div>
  );
}
