# Café Counter — Office Cafeteria v2

A responsive staff point-of-sale and employee portal. Backend persistence is Google Sheets (via the Apps Script bridge). Browser demo mode is deliberately separate, uses sample data in localStorage, and does not process real payments.

## Local setup
- Node.js 22.13+ (and npm).
- Run `npm ci`, then `npm run dev`. Open the URL printed in the terminal.
- The Site starter's portable development profile is selected when no managed profile is present.
- Tests: `node --test tests/*.test.mjs`. Type checking: `npx tsc --noEmit`. Production: `npm run build`, then `npm start`.
- The source ZIP excludes dependencies, generated outputs, .git, local configuration and credentials. The hosting manifest is for the existing Café Counter Site, not a new hosting account.

## Staff workflow
1. Sign in as Worker (or Owner); open Billing.
2. Pick Single person or Multiple people. In multiple-person mode, add 2–10 registered employees. Select each employee and choose their products and payment preference. Review and submit the group.
3. Each employee gets their own immutable item/price snapshot and bill. One batch event is appended atomically while holding the Apps Script lock; inventory is accounted for across the batch.
4. Open More > Employee accounts. Select an employee and an order month (IST) or All time. View billed/paid/due, download CSV, or settle outstanding bills in one confirmed payment. Partial payments apply oldest-first to selected bills.
5. Employees see their own orders and Dues tab. The UPI QR carries the balance; staff must independently verify and record the actual reference. A scan does not confirm payment.

## Live backend
See `backend/SETUP.md` and `backend/Code.gs`. Use private runtime values `CAFE_APPS_SCRIPT_URL` and `CAFE_BRIDGE_SECRET`; never place them in client code. Existing configured installations must update the Apps Script web app deployment; no new tabs or migrations are required. The hosted version has not been connected to a live Apps Script deployment yet.

## Validation
15 automated tests (including mocked Apps Script API), TypeScript, and production build passed. Browser demo performed with independently assigned carts, settlement, role isolation, fixed 390px mobile app navigation, cart sheet and employee accounts. No real payment or end-to-end live Sheets write has been verified.

Monthly statements report the current status of bills originally placed in a selected IST month; they are not tax invoices, frozen month-end snapshots, or cash-flow statements. Groups allow up to ten employees and one cart per person per submission. Real transactions require backend authorization, valid recipes, prices and UPI ID.
