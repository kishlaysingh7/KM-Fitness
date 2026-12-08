import { useCallback, useEffect, useState } from 'react';
import { ApiError, CREDENTIALS, SIGNED_OUT_EVENT, api, apiUrl } from './api.js';

const CHANGED = 'gym:backup-changed';
// After this many days without a downloaded copy, the owner is reminded.
export const OFFSITE_DAYS = 7;
// An automatic copy older than this means daily backups have stopped.
export const AUTO_STALE_DAYS = 2;

export function daysSince(iso, nowMs = Date.now()) {
  return iso ? Math.floor((nowMs - Date.parse(iso)) / 86400000) : null;
}

export const backupWhen = (iso) => new Date(iso).toLocaleString('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
});

// Saves a full copy of the database through the browser's normal download.
export async function downloadBackup() {
  let res;
  try {
    res = await fetch(apiUrl('/backup/download'), { credentials: CREDENTIALS });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection, or that the server is running.');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) window.dispatchEvent(new CustomEvent(SIGNED_OUT_EVENT, { detail: data.reason === 'idle' ? data.error : '' }));
    throw new ApiError(data.error || `The server answered ${res.status}.`, res.status);
  }
  const name = /filename="?([^";]+)"?/.exec(res.headers.get('content-disposition') || '')?.[1] || 'gym-backup.db';
  const url = URL.createObjectURL(await res.blob());
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  window.dispatchEvent(new Event(CHANGED));
  return name;
}

// Backup status for the owner; refreshes itself after a download.
export function useBackupStatus(enabled) {
  const [status, setStatus] = useState(null);
  const load = useCallback(() => api('GET', '/backup').then(setStatus, () => {}), []);
  useEffect(() => {
    if (!enabled) return undefined;
    load();
    window.addEventListener(CHANGED, load);
    return () => window.removeEventListener(CHANGED, load);
  }, [enabled, load]);
  return status;
}
