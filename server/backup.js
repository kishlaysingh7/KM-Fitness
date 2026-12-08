// Copies the live database to server/backups/ with a timestamp. Run with: npm run backup
// The server also does this by itself once a day and keeps the newest 30 copies.
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.js';
import { DEFAULT_BACKUP_DIR, writeBackup } from './backups.js';

const dbPath = process.env.GYM_DB_PATH || fileURLToPath(new URL('./data/gym.db', import.meta.url));
const db = openDatabase(dbPath);
console.log(`Backup written to ${writeBackup(db, DEFAULT_BACKUP_DIR)}`);
db.close();
