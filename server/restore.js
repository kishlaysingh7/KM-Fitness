// Puts a backup back in place of the live database. Stop the server first, then run:
//   npm run restore -- server/backups/gym-2026-12-08T09-15-03-740Z.db
// The current database is backed up first, so a restore can itself be undone.
import { copyFileSync, existsSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.js';
import { DEFAULT_BACKUP_DIR, writeBackup } from './backups.js';

const dbPath = process.env.GYM_DB_PATH || fileURLToPath(new URL('./data/gym.db', import.meta.url));

async function restore(source) {
  if (!source || !existsSync(source)) return 'Give the backup file to restore, e.g. npm run restore -- server/backups/gym-....db';

  // Overwriting the database under a running server would lose or corrupt data.
  const port = Number(process.env.PORT) || 3001;
  const running = await fetch(`http://127.0.0.1:${port}/api/health`).then(() => true, () => false);
  if (running) return `The server is still running on port ${port}. Stop it first (Ctrl+C in its window), then run this again.`;

  let members;
  try {
    const check = new DatabaseSync(source, { readOnly: true });
    members = check.prepare('SELECT COUNT(*) AS n FROM members').get().n;
    check.close();
  } catch {
    return `${source} is not a gym backup.`;
  }

  if (existsSync(dbPath)) {
    const current = openDatabase(dbPath);
    console.log(`Current database saved to ${writeBackup(current, DEFAULT_BACKUP_DIR)}`);
    current.close();
  }
  for (const extra of ['-wal', '-shm']) rmSync(dbPath + extra, { force: true });
  copyFileSync(source, dbPath);
  console.log(`Restored ${source} (${members} members). Start the server again with npm run server.`);
  return '';
}

const problem = await restore(process.argv[2]);
if (problem) {
  console.error(problem);
  // Not process.exit(): exiting right after a fetch can crash Node on Windows.
  process.exitCode = 1;
}
