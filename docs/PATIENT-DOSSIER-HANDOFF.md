# Patient dossier handoff — Clinical activity and billing

## Goal
- Clarify the relationship between **Visit type** and **Treatment & service lines**, automatically reflect billable lines in **Patient billing**, and allow authorized corrections with a visible **Modified** mark in the dossier.

## Local implementation

- **Visit type** suggests catalog items without narrowing what's available. Adding lines is optional. Mark individual lines **No charge** when appropriate.
- A ready charge posts to **Patient billing** with the visit and stock change in one audited transaction. An unresolved opening balance, a visit covered by the opening cutoff, two stock updates, or **Review billing later** leaves a **Billing pending** card. Review that card when ready to post the saved amount or close it without charging. Stock is deducted at the visit save.
- **Correct visit** records an audited change to visit type or notes and a reason. The **Modified** mark remains visible. Clinical corrections preserve original text, stock and payments. Use the billing or inventory workflow when those records need an adjustment.
- The prior dossier fixes remain in `044c880`. See [Billing from a visit](BILLING.md#billing-from-a-visit) for the workflow and [the implementation plan](superpowers/plans/2026-11-28-patient-dossier-workflow.md) for verification.

The visit workflow and matching Firestore rules are a single release. Historical visits are not billed retroactively. Nothing was deployed.

Firestore links a posted charge to the exact saved item snapshot and checks each declared dispense. The app builds that snapshot from the catalog and supplies the complete dispense list. For visits with more than four lines, prices for unstocked services are confirmed at the start of the save; stock and the ledger are committed transactionally. A later catalog change does not reprice a saved visit.

Local rules verification includes both 12-line cases: one stock item plus a posted charge, and two stock items plus a pending charge. It also covers same-form retries, concurrent charge review, patient deletion protection, payment recovery, and paid-visit corrections. The broader offline browser run reached the CSV import assistant check and timed out there.

## Localhost on another computer
- `localhost` is the web server address, not the database. With `NEXT_PUBLIC_FIREBASE_STAGING_CONFIG` **unset** in the shell and all applicable `.env*` files, `lib/firebase.ts` defaults to the shared main project `vetcloudpro`.
- For isolated staging (`vetcloudpro-staging-6f819b`), follow [the Firebase setup in STAGING.md](STAGING.md#isolated-firebase-preview). Use the isolated web SDK JSON as `NEXT_PUBLIC_FIREBASE_STAGING_CONFIG` in the ignored `.env.development.local` or set it in the launch shell. Restart Next.js after changes and run `npm run dev -- --port 3000`. Use an account created in staging; main accounts do not carry over.
- Verify **before making changes**: reload, open browser DevTools → Network, filter for `firestore.googleapis.com`, and inspect a Firestore request's `database` parameter or resource path for `projects/vetcloudpro/` (main) or `projects/vetcloudpro-staging-6f819b/` (staging). Use fictional records in staging; use the emulator for destructive tests.
- AI Clerk's provider-backed clinic queries additionally require the signed-in isolated staging project at exactly `http://localhost:3000`. `git pull` does not copy `.env.development.local`, credentials, or browser-local AI provider settings.
