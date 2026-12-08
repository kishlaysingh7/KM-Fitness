# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

React + Vite web app (plain CSS, no UI kit) and a Node.js + Express server with a SQLite database file. The server owns all member and payment data and applies the business rules. The web app loads its data from the server and sends every change to it.

## Users

Inferred (user left this blank): a small-gym owner (100 to 150 members) checking status on a phone, and front-desk staff adding members and recording payments on a tablet or desktop at the counter. Language: Indian English with familiar terms (₹, WhatsApp, UPI, Cash).

## Product Purpose

A Gym Manager that replaces the register/Excel routine: add members, see who is active, expiring or expired, collect pending payments, send WhatsApp renewal reminders, and produce the owner's daily report. Success means no renewal is missed and the owner gets the day's numbers in seconds.

## Operating Context

- Member record: member_id, name, phone, plan, plan_months, fee, start_date, expiry_date, payment_status, cycle_paid (rupees collected for the current plan period), last_payment_date, last_reminder_date, last_payment_ref, whatsapp_consent (Yes/No; blank means no consent).
- Dates are plain-text YYYY-MM-DD in Asia/Kolkata time.
- Plans: Monthly (1), Quarterly (3), Half-yearly (6), Yearly (12). Expiry uses month-end-safe addMonths.
- Reminders go out 3 days before and on expiry day, at most once per day per member, only to members who consented.
- Payments: first payment keeps the expiry (unless it has already lapsed, in which case it extends from today); renewal extends from the current expiry if active, otherwise from today. Part payments leave the balance due and do not extend the expiry again. Extra paid is credited to the next renewal. A payment reference is processed only once.
- Daily report: Active (expiry >= today), Expired (expiry < today), Pending (payment_status = Pending), with the amount still due.

## Capabilities and Constraints

- WhatsApp reminders open wa.me links; the user sends each one manually.
- The app needs the server to be reachable. Offline use is not supported yet.
- Staff sign in with their own accounts (owner and staff roles). There is no password reset screen yet.
- Undecided: gym name and branding, so the app ships with an editable gym name in Settings.

## Evidence on Hand

No real members, testimonials or logos. Sample data uses fake test rows.

## Product Principles

- The renewal you might miss comes first.
- Fast at the counter: adding a member or recording a payment takes one short form.
- Data stays with the gym owner.
