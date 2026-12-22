# Café Counter — The Reel Company • V5

## UI and language
- Responsive desktop sidebar, mobile bottom navigation, two-column phone menu, and mobile cart sheet.
- Choose EN or हिंदी on the login screen or app header. Preference is saved in local storage. Static app copy, common menu labels, and known statuses are translated using `lib/cafe-i18n.mjs`; custom product/person names and unfamiliar server errors are kept as entered. Clerk uses its English/Hindi localizations.
- Google Sheets remains authoritative for live data. This release does not change the existing Apps Script API or require recreating the sheet. See `backend/SETUP.md` for deployment details; existing hosted secrets remain managed server-side.
- Runtime variables: `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CAFE_CLERK_LINK_KEY` (64 hex chars), `CAFE_OWNER_EMAIL`, `CAFE_APPS_SCRIPT_URL`, `CAFE_BRIDGE_SECRET`. Set via secure hosting configuration. No actual values are included in this archive.

## Run and verify
Use Node.js 22.13+ and npm. `npm ci`; `npm run dev`; `node --test tests/*.test.mjs`; `npx tsc --noEmit`; `npm run build`.
Demo data is local to your browser and is not a real transaction. UPI QR payment remains manually confirmed by authorized staff. Automated tests and demo browser checks cover translation, order review and existing business rules; real Clerk invitations/email verification and live UPI settlement require separate end-to-end operational testing.
