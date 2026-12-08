---
version: 1
slug: "src-app-jsx"
primary_target: "src/App.jsx"
related_targets: []
---

## Scope

Gym Manager web app (React + Vite), whole app shell plus screens: Today, Members, Payments, Reminders, Daily report, Settings. Mode: Operate. Users: gym owner on a phone, front desk on a tablet or laptop.

## Direction contract

THESIS: The app should feel like the payment app on the owner's phone: a confident indigo shell, white working cards, and money and dates you can read at arm's length. It rejects the grey SaaS dashboard with four identical KPI tiles in favour of one queue that leads with who is due and what to collect.

OWN-WORLD: Deep indigo #2B1F6B shell and primary buttons on a lavender-tinted ground #F4F3FA; white cards at 16px radius with one soft shadow; Mukta (Indian Type Foundry, Latin plus Devanagari) for everything, with tabular rupee figures; green #12B76A is collected or paid, red #E5484D is overdue or expired, amber #F5A524 is due soon. Pills for status, 10px radius controls.

STORY: The owner opens the app and sees in seconds how many members are active, who is due today or overdue, and how much money is pending. One tap sends a WhatsApp reminder; one tap collects a payment, which closes with a receipt showing the new expiry date.

FIRST VIEWPORT: Indigo top bar with gym name, nav tabs and a green "+ New member" button. A count strip of four figures (Active, Expiring in 3 days, Expired, Pending in rupees), each filtering the queue. Below, the Renewal queue card: days-left pill, name, plan, expiry, payment, then WhatsApp and "Collect ₹fee" actions per row. On phones the top bar collapses to a bottom tab bar and rows become stacked cards.

FORM: UPI Counter, grounded candidate 1 of 3 in the safer register (user-chosen). seed:30a5875c05af1ddb

SIGNATURE: The payment receipt. Collecting a payment ends on a receipt card that animates in with a green tick, amount, mode, reference, and the old-to-new expiry date, the same closure the owner gets from a UPI payment.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
