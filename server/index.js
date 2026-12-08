import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { openDatabase } from './db.js';
import { DEFAULT_BACKUP_DIR, startDailyBackups } from './backups.js';
//CROS
const cors = require("cors");

const corsOptions = {
  origin: [
    "https://kishlaysingh7.github.io"
  ],
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "X-Requested-With",
    "X-API-Key"
  ]
};

app.use(cors(corsOptions));

// Railway sets RAILWAY_ENVIRONMENT, and RAILWAY_VOLUME_MOUNT_PATH once a volume is attached.
const onRailway = Boolean(process.env.RAILWAY_ENVIRONMENT);
const volume = process.env.RAILWAY_VOLUME_MOUNT_PATH;
const production = process.env.NODE_ENV === 'production' || onRailway;
const dbPath = process.env.GYM_DB_PATH
  || (volume ? join(volume, 'gym.db') : fileURLToPath(new URL('./data/gym.db', import.meta.url)));
const webDir = fileURLToPath(new URL('../dist/', import.meta.url));
const port = Number(process.env.PORT) || 3001;

if (onRailway && !volume && !process.env.GYM_DB_PATH) {
  console.warn('WARNING: no Railway volume is attached. Every member and payment will be lost on the next deploy or restart. Attach a volume (mount path /data) to this service.');
}

const db = openDatabase(dbPath);
const app = createApp({
  db,
  // Production serves the built web app from dist/ on the same address, so no CORS is needed.
  staticDir: production && existsSync(webDir) ? webDir : undefined,
  // Cookies are marked Secure in production, so they only travel over HTTPS.
  secureCookies: production,
  // Behind a proxy (Railway, or TRUST_PROXY=1), so the sign-in limit sees real client addresses.
  trustProxy: process.env.TRUST_PROXY === '1' || onRailway,
  backupDir: DEFAULT_BACKUP_DIR,
  // Web app addresses on other sites allowed to use this API, e.g. https://kishlaysingh7.github.io
  allowedOrigins: String(process.env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean),
});
startDailyBackups(db, DEFAULT_BACKUP_DIR);

const server = app.listen(port, () => {
  console.log(`Gym server listening on http://localhost:${port} (${production ? 'production' : 'development'}, database: ${dbPath})`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  // Do not wait forever for open connections.
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
