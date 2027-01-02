# DaddyMonarch Employees Portal

Cloudflare Worker + D1. Passwords are stored only as salted PBKDF2-SHA256 hashes (100,000 iterations). First visit to /admin/setup creates the admin account, then that page closes. Admin adds employees by email + temporary password at /admin. Employees sign in at /login.

## Features

- **First-login contract + NDA gate:** contractors cannot use the portal until they sign the Contractor Agreement and NDA at /contract (per-project pay, own hours, DMAD IP, confidentiality for all DMAD information, no client contact without permission, Christmas guaranteed off / no work on Christmas, client-property damage, non-compete/non-solicitation, return of equipment/data, contractor taxes, deadlines, no AI on client work without approval, termination, agreed fines). Typed name, date, time, email, and IP are recorded; a signed copy is emailed to James via the existing Formspree form and stored in Admin > Signed contracts + NDAs. Admins are exempt.
- **Projects (per-project contractor pay):** admin assigns jobs/projects with fixed pay and due date at /admin/projects. Employee sees assigned projects, marks in progress / delivered. Admin approves (amount owed) and marks paid. Owed / awaiting approval / paid / pipeline totals are shown to both.
- **Time cards:** clock in/out on the home page, hours and amount at the employee hourly rate (set per employee in Admin), admin edit/approve/mark paid/delete and manual entry at /admin/time. Tracking only; contractor pay is per project.
- **Scheduling:** admin sets shifts at /admin/schedule; employee sees their shifts on the home page. Times are Eastern.
- **Invoices:** admin invoice creator at /admin/invoices — client, project, total, upfront % (negotiable, default 40% upfront / 60% on delivery), status, printable/shareable invoice link (/invoice/<token>), optional Stripe invoice/payment link field. The portal never charges anyone; James creates any Stripe invoice/link in Stripe and pastes it in.

Deploy: committing to main triggers the Cloudflare Workers Build for employees-portal (root directory employees-portal).

## Stripe admin invoicing (40/60 or no split)

Admin -> Invoices -> "Stripe invoicing (40/60 or no split)" creates a Stripe **draft** for the upfront (default 40%), balance (60%), or no split (100%) option, then sends it only after a separate confirmation. Amounts are computed server-side from the portal invoice total and upfront %; duplicates per invoice/phase/mode are blocked, an invoice cannot use both the 40/60 split and no split in the same mode, and Stripe idempotency keys are used.

**Secret handling — parked for James:** no key is in this repo. James enters it himself as a Cloudflare Worker secret (never in GitHub, D1, or the browser):

```sh
cd employees-portal
npx wrangler secret put STRIPE_SECRET_KEY   # paste a TEST restricted key first
```

Or Cloudflare dashboard -> Workers -> daddymonarch-portal -> Settings -> Variables and Secrets -> Add secret `STRIPE_SECRET_KEY`. Prefer a restricted key limited to Customers + Invoices write.

**Verify in test/draft first:** with a test key (`sk_test_`/`rk_test_`) the panel shows test mode; create a draft, check the amount/terms/hosted invoice in Stripe test mode, then send the test invoice. No real charge is possible in test mode.

**Live gate:** a live key is refused unless James also sets the Worker variable `STRIPE_LIVE_ENABLED=true`, and each live send additionally needs the "James approved live send" checkbox. Do not enable live until the test draft/send flow is verified.
