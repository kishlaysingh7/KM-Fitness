# Gym Manager

A web app for small gyms. It handles the daily front-desk work from one screen:

| Area | In the app |
|---|---|
| New member | **+ New member** form. Phone becomes `91…`, expiry is calculated month-end safe, and the same phone updates the existing member instead of adding a duplicate. |
| Expiry reminders | **Reminders** tab: members 3 days before and on expiry day, once a day, only with WhatsApp consent. Opens WhatsApp with the message ready to send. |
| Payments | **Collect ₹…** on any row: Cash, UPI, Card or Razorpay link. Part payments leave the rest due, and extra money is credited to the next renewal. A repeated reference is ignored. |
| Daily report | **Report** tab: active, expiring, expired and pending (with the amount still due), with copy, email or WhatsApp. |
| Monthly report (owner) | **Report → This month**: revenue against last month (up to the same day while the month is running) and a 6-month trend; Cash/UPI/Card/Razorpay split; renewal rate, lapsed members and churn; new joins by source; outstanding dues oldest first, in 30-day age bands. Any past month can be opened, and the summary copied or sent on WhatsApp. |

The app is two parts:

- **Web app** (`src/`): React and Vite. Talks to the server over `/api`.
- **Server** (`server/`): Node.js and Express, with a SQLite database file. It owns all member and payment data and applies the business rules.

## Run it locally

You need Node.js 22.13 or newer (the server uses Node's built-in SQLite).

```bash
npm install
npm run server          # API on http://localhost:3001
```

In a second terminal, start the web app:

```bash
npm run dev             # http://localhost:5173 (forwards /api to the server)
```

The first time you open the app it shows **Create the owner account**. Pick a username and a password of at least 8 characters. That first account becomes the owner. After that, everyone signs in with their own account. The app opens with no members. Use **Load sample members** in Settings to try it, or import a members CSV.

**Editing members in Excel:** export the CSV, edit it, and import it again. Rows with a known member ID or phone update that member; other rows are added (leave `member_id` blank and the app gives one; `expiry_date` can be left blank if `start_date` is set). Dates may be `2026-12-08` or `08/12/2026`. Phones are exported as `+91 95468 52230` so Excel keeps them as text. If Excel has already changed a phone to something like `9.19547E+11`, the digits are lost: the import keeps the saved number for existing members and lists any other such rows in an import report, with the reason for every row it skipped. Changing a fee in the sheet changes what the member owes, as it does in the app.

## Accounts and sign-in

- **Owner:** can do everything, including adding and removing accounts (**Settings → Staff accounts**).
- **Staff:** can add members, collect payments, close the day and send reminders. They cannot delete members, change a member's plan, fee or dates, re-register an existing phone number, give more discount than the owner allows, void payments, import or export CSVs, wipe or replace data, change settings, or see the activity log. The server enforces all of this, not just the screens.
- **Your account:** anyone can change their own password or sign out under **Settings → Your account**. Changing a password signs that account out everywhere else.
- **How it works:** passwords are stored as scrypt hashes. A sign-in sets a session cookie (`HttpOnly`, `SameSite=Strict`) that lasts 12 hours, and the server keeps only a hash of it. The owner is also signed out after 15 minutes of no use (change it under **Settings → Shared desk**), so an owner account left open at the front desk can't be used by staff. Staff stay signed in for their shift. The lock button at the top right signs anyone out at once. After 10 sign-in attempts in 15 minutes from one address, the server asks the person to wait.
- **Sign-in screen:** it shows the gym name from Settings. If the server cannot be reached it says so and offers **Try again**, instead of showing a form that cannot work. If a session ends while the app is open, you are returned to the sign-in screen with a short note.
- **Forgotten password:** there is no reset screen yet. A staff member who forgets a password can be removed and added again by the owner. If the owner forgets theirs, someone with access to the server has to reset it in the database.

## Server settings

| Variable | Default | Purpose |
|---|---|---|
| `GYM_DB_PATH` | `server/data/gym.db` | Where the SQLite database file is kept. |
| `PORT` | `3001` | Port for the server. |
| `GYM_BACKUP_DIR` | `server/backups` | Where the daily backups are saved. |
| `ALLOWED_ORIGINS` | none | Comma-separated web app addresses on other sites that may use the API, e.g. `https://kishlaysingh7.github.io`. |
| `NODE_ENV` | none | Set to `production` to serve the built web app from `dist/` and mark the session cookie `Secure`. |
| `TRUST_PROXY` | none | Set to `1` when the server sits behind a reverse proxy or load balancer, so the sign-in limit sees real client addresses. |

## Backups

- **Daily, by itself:** while the server runs, it saves a copy to `server/backups/` once a day (checked every hour, and at start-up) and keeps the newest 30. Set `GYM_BACKUP_DIR` to save them somewhere else, such as a second disk or a synced Google Drive or OneDrive folder.
- **Off this computer:** copies on the same computer are lost with it. The owner can download a full backup under **Settings → Backup and data**. If none has been downloaded for 7 days, or daily backups stop, the owner sees a reminder at the top of every screen. Each download is written to the activity log, because the file holds every member's details.
- **By hand:** `npm run backup` writes a copy straight away. It uses SQLite's `VACUUM INTO`, so it is safe while the server is running.

### Restoring a backup

1. Stop the server (Ctrl+C in its window).
2. Run `npm run restore -- path\to\gym-backup.db`. It refuses while the server is still running, checks the file is a gym backup, and saves the current database to `server/backups/` first, so the restore can be undone.
3. Start the server again with `npm run server`.
## Deploy (GitHub + Railway)

The code lives on GitHub; Railway builds it from there and runs **one service that serves both the web app and the API** from the same `https://….up.railway.app` address. Keeping them on one address is deliberate: the sign-in cookie is `SameSite=Strict`, so a web app on GitHub Pages talking to an API on Railway would be a cross-site setup that browsers (Safari, and Chrome as third-party cookies go away) refuse to sign in to.

1. **Push to GitHub** (once, from this folder):

   ```bash
   git remote add origin https://github.com/<you>/gym-manager.git
   git push -u origin main
   ```

   Keep the repository **private**: it is your business's app. Databases, backups and `node_modules` are in `.gitignore` and never pushed.
2. **Create the Railway service:** railway.com → New Project → Deploy from GitHub repo → pick the repository. `railway.json` already sets the build (`npm ci --include=dev && npm run build`), the start command (`npm start`), the health check (`/api/health`) and restarts on failure. Node 22 comes from `.node-version`.
3. **Attach a volume (required):** in the service, Add Volume → mount path `/data`. The server finds it by itself (`RAILWAY_VOLUME_MOUNT_PATH`) and keeps `gym.db` and the daily backups there. **Without a volume every member and payment is wiped on each deploy**; the deploy logs print a warning if it is missing.
4. **Get an address:** Settings → Networking → Generate Domain (or add your own domain). Railway provides HTTPS, which the `Secure` session cookie needs.
5. **Open it** and create the owner account straight away, before anyone else can: the first account to sign up becomes the owner.

On Railway the server switches to production mode and trusts Railway's proxy by itself, so no variables are required. Optional ones: `GYM_DB_PATH`, `GYM_BACKUP_DIR` (see Server settings).

**Moving your current data to Railway:** start the Railway app, create the owner account, and import your members CSV (Settings → Import CSV). Members, plans, dues and dates come across; past payments, receipts and the activity log stay in your local backup, because the app has no upload-a-backup screen yet.

**Updates:** every `git push` to `main` redeploys. The volume, and so the data, is kept. Download a backup before big changes anyway.

**Running it on your own machine instead:** `npm run build`, then `NODE_ENV=production npm start` on a host with Node.js 22.13+, behind HTTPS, with `TRUST_PROXY=1` if a reverse proxy is in front.
## Frontend on GitHub Pages

`.github/workflows/pages.yml` publishes the web app (frontend only) to `https://<user>.github.io/<repository>/` on every push to `main`, after the tests pass.

1. **Turn Pages on (once):** repository Settings → Pages → Source: **GitHub Actions**.
2. **Point it at the server:** Settings → Secrets and variables → Actions → Variables → New variable `API_URL` = the server's HTTPS address (no `/api` at the end), then re-run the workflow (Actions → Deploy web app to GitHub Pages → Run workflow).
3. **Let the server accept it:** on the server set `ALLOWED_ORIGINS=https://<user>.github.io` (no path). The server then answers that site's requests and switches the sign-in cookie to `SameSite=None; Secure`.

The page only works while a server is running and reachable over **HTTPS**; without one it shows "Can't reach the server". The server can be Railway, any Node host with a disk, or the gym's own computer behind a Cloudflare Tunnel. Because the cookie now crosses sites, browsers that block third-party cookies (Safari, Brave, and Chrome or Firefox with strict tracking protection) will not stay signed in. Serving the app and API from one address (see above) avoids that.
## Business rules

- **Expiry:** `start_date + plan months`. Month-end safe: 31 Jan + 1 month = 28 Feb.
- **First payment:** keeps the joining expiry. If that expiry has already passed, the expiry extends from today so the member becomes active again.
- **Renewal:** extends from the current expiry while it is still running, and from today once it has lapsed.
- **Part payment:** if a member pays less than the plan fee, they stay Pending and the rest is shown as "left" in the member list, the payment sheet, the receipt and the report. Later instalments collect the rest and do not extend the expiry again.
- **Extra paid:** money above the plan fee is shown as "extra" and credited to the next renewal, so the member pays only the rest then.
- **Counts:** Active means `expiry_date >= today`, Expired means `expiry_date < today`, and Pending means `payment_status = Pending`. Times are Asia/Kolkata.
- **Reminders:** only on the configured days (default `3, 0`), at most once per day, only with consent. Keep offers out of the template so WhatsApp treats it as a utility message.
- **Razorpay:** when a member pays through a payment link, paste the link ID as the reference, so the same payment is never counted twice.
- **Monthly report definitions:** revenue is every payment dated in the month, minus voided ones. A plan *renewed* if a payment moved forward an expiry that fell in that month, even if they paid late, in the next month. It *lapsed* if it ended in that month and was still not renewed 7 days after expiry; anything newer is *still due* and left out of the renewal rate. Renewal rate = renewed ÷ (renewed + lapsed). Churn = lapsed ÷ members active on the 1st. A *new join* is a member whose start date is in the month; the source comes from "How did they find us?" on the member form (and the `source` column in CSVs). A due is aged from the start of the plan period it belongs to. The monthly report is for the owner only, since staff should not see the totals.

## Money controls

Set these up under **Settings → Billing, discounts and invoices** (owner only).

- **Joining fee:** added to every new member's first payment. Staff cannot change it, and they cannot change a plan's fee either. When the owner corrects a fee, what the member owes changes with it. Staff can only set a start date within 7 days of today, so they cannot hand out free months by back- or forward-dating.
- **Discounts:** the owner sets the most discount staff may give per member per period (0 means only the owner can give discounts). Discounts given across part payments in the same period count towards that limit. Discounts lower what the member owes for that period, appear on the receipt and the invoice, and are totalled on the Payments screen.
- **What a member owes:** each period has a charge (`cycle_charge`): the plan fee, plus the joining fee on the first period, less any discount. Older rows without it fall back to the plan fee.
- **Receipt numbers:** every payment gets the next number in its financial year, e.g. `RCP/2026-27/0001`. Numbering restarts each April, and a number is never reused, even after a void.
- **Invoices:** open one from the receipt or the Payments list, then print it or save it as PDF. With a GSTIN and a GST rate set, it becomes a tax invoice (SAC 999723) that splits the GST inside the fee into CGST and SGST. Fees are treated as GST-inclusive.
- **UPI QR:** with a UPI ID set, choosing UPI shows a QR with the amount filled in, plus a button to send the UPI details on WhatsApp. Staff should check the money has arrived before tapping Collect, and type the UTR as the reference.
- **Voiding a payment (owner only):** needs a reason, and puts the member back exactly as they were before the payment. Only a member's newest payment can be voided. Payments recorded before this feature existed have no saved "before" state, so they cannot be voided; fix those by editing the member. The payment stays in the list, struck through, with who voided it and why.
- **Closing the day:** anyone counts the cash drawer and enters it on the Payments screen. Staff never see the expected figure, so the count is honest. The owner sees cash, UPI, card and Razorpay totals, the difference (short or over), the last 7 closings, and a warning if cash was recorded or voided after the day was closed. Staff also don't see the day's collected totals on the Payments screen. Staff can close a day only once; the owner can recount.
- **Activity log (owner only, Settings → Activity log):** every member change, payment, discount, void, cash count, settings change, account change, import and wipe, with who did it and when. It can be filtered by person, and nothing in the app can edit or delete it.

What these controls cannot catch on their own: cash that is taken and never recorded at all. To catch that, tell members to always ask for the WhatsApp receipt, and check the Pending list for people who are training but show as unpaid.

## Privacy

Member names and phone numbers are personal data (India's DPDP Act, 2023). Record consent before sending WhatsApp messages, remove members who ask to stop, and keep the server and backups in places only the gym owner can reach.

## Tests

```bash
npm test                # business rules (src/lib) and API tests (server/)
npm run build           # web app build in dist/
```

## Project layout

```
src/lib/        dates, member and payment rules, API client, CSV (rules tested in members.test.js)
src/Gate.jsx    decides what to show: loading, server unreachable, sign-in, or the app
src/store.jsx   loads data from the server and sends every change to it
src/actions.jsx member/payment sheets, reminders, toasts
src/screens/    Today, Members, Payments, Reminders, Report, Settings, Login, Account (password, staff accounts)
server/app.js          Express routes, sessions, roles, security headers
server/auth.js         password hashing and session tokens
server/repository.js   SQLite queries and transactions
server/db.js           database file and tables
server/index.js        starts the server
server/backup.js       database backup
server/app.test.js     API tests
```

## Setup code (recommended when deployed)

Set the environment variable `SETUP_TOKEN` to any secret text before the first visit. The "Create the owner account" screen will then ask for it, so nobody else can claim the owner account.

## Editing the styles

Styles are in `src/styles/`. `index.css` lists every file and what it contains. To change colors or the font for the whole app, edit `tokens.css`.
