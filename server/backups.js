// Database copies. VACUUM INTO writes a consistent copy even while the server is running.
import { mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// On Railway, data lives on the attached volume (Railway sets RAILWAY_VOLUME_MOUNT_PATH).
const volume = process.env.RAILWAY_VOLUME_MOUNT_PATH;
export const DEFAULT_BACKUP_DIR = process.env.GYM_BACKUP_DIR
  || (volume ? join(volume, 'backups') : fileURLToPath(new URL('./backups/', import.meta.url)));
// The live database file. The server and the restore script both use this, so they cannot disagree.
export const DEFAULT_DB_PATH = process.env.GYM_DB_PATH
  || (volume ? join(volume, 'gym.db') : fileURLToPath(new URL('./data/gym.db', import.meta.url)));
export const KEEP_BACKUPS = 30;
const HOUR = 3600 * 1000;
const NAME = /^gym-.+\.db$/;

export function copyDatabase(db, target) {
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  return target;
}

// Newest first (the names carry an ISO timestamp).
export function listBackups(dir) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((n) => NAME.test(n))
    .map((n) => {
      const { mtimeMs, size } = statSync(join(dir, n));
      return { file: join(dir, n), name: n, at: mtimeMs, size };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

export function writeBackup(db, dir, keep = KEEP_BACKUPS) {
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = copyDatabase(db, join(dir, `gym-${stamp}.db`));
  for (const old of listBackups(dir).slice(keep)) unlinkSync(old.file);
  return target;
}

// One copy a day: checks every hour and writes a copy when the newest is about a day old.
export function startDailyBackups(db, dir, log = console) {
  const run = () => {
    const newest = listBackups(dir)[0];
    if (newest && Date.now() - newest.at < 23 * HOUR) return;
    try {
      log.log(`Daily backup written to ${writeBackup(db, dir)}`);
    } catch (err) {
      log.error(`Daily backup failed: ${err.message}`);
    }
  };
  run();
  return setInterval(run, HOUR).unref();
}
