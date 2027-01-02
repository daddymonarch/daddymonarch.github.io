# DaddyMonarch Employees Portal

Cloudflare Worker + D1. Passwords are stored only as salted PBKDF2-SHA256 hashes (100,000 iterations). First visit to /admin/setup creates the admin account, then that page closes. Admin adds employees by email + temporary password at /admin. Employees sign in at /login.

## Features

- **First-login contract + NDA gate:** contractors cannot use the portal until they sign the Contractor Agreement and NDA at /contract (per-project pay, own hours, DMAD IP, confidentiality for all DMAD information, no client contact without permission, Christmas guaranteed off / no work on Christmas, client-property damage, non-compete/non-solicitation, return of equipment/data, contractor taxes, deadlines, no AI on client work without approval, termination, agreed fines). Typed name, date, time, email, and IP are recorded; a signed copy is emailed to James via the existing Formspree form and stored in Admin > Signed contracts + NDAs. Admins are exempt.
- **Projects (per-project contractor pay):** admin assigns jobs/projects with fixed pay and due date at /admin/projects. Employee sees assigned projects, marks in progress / delivered. Admin approves (amount owed) and marks paid. Owed / awaiting approval / paid / pipeline totals are shown to both.
- **Time cards:** clock in/out on the home page, hours and amount at the employee hourly rate (set per employee in Admin), admin edit/approve/mark paid/delete and manual entry at /admin/time. Tracking only; contractor pay is per project.
- **Scheduling:** admin sets shifts at /admin/schedule; employee sees their shifts on the home page. Times are Eastern.
- **Invoices:** admin invoice creator at /admin/invoices — client, project, total, upfront % (negotiable, default 40% upfront / 60% on delivery), status, printable/shareable invoice link (/invoice/<token>), optional Stripe invoice/payment link field. The portal never charges anyone; James creates any Stripe invoice/link in Stripe and pastes it in.

Deploy: committing to main triggers the Cloudflare Workers Build for employees-portal (root directory employees-portal).
