# Production pilot cutover checklist

**Status:** blocked pending the gates below. Reconciled 2026-12-02 from
`2053920`. This checklist coordinates the existing private Cloud Run service and
the approved pilot frontend; it is not an execution authorization.

## Ownership and guardrails

- **Recovery is owned by Session 2.** Consume Session 2's recorded sign-off. Do
  not run duplicate exports, independent copies, Auth recovery work or restore
  drills from this checklist.
- Do not rebuild the existing Cloud Run service, deploy production Firestore
  rules, expose Cloud Run publicly, change live IAM, or modify live Auth/image
  allowlists without separate approval.
- Use fictional clinics, accounts and records until every gate is signed off.
- The legacy shared Cloudflare staging site is not a production rehearsal target.

## Verified values and live state

| Item | Verified state on 2026-12-02 |
| --- | --- |
| Production Firebase project | `vetcloudpro` |
| Isolated staging project | `vetcloudpro-staging-6f819b`; web app `VetCloudPro Staging Web` (`1:989304337142:web:c6fd25c912cbbb1ee532d7`) |
| Isolated preview | `https://vetcloudpro-staging-6f819b--phase3-rehearsal-nt9wadp2.web.app` — HTTP 200, shows **Isolated Firebase project**; hosting release `2026-12-02T05:13:39Z` |
| Legacy shared staging | `https://vetcloudpro-staging.jmferrari16.workers.dev` — older Worker `d8098314…`, shared `vetcloudpro` backend; retire or isolate |
| Cloud Run service | `vetcloudpro-inventory` in `vetcloudpro` / `asia-southeast1` |
| Cloud Run revision | `00001-khl` |
| Cloud Run URL | `https://vetcloudpro-inventory-2281264630.asia-southeast1.run.app` |
| Cloud Run access | IAM **Require authentication**; ingress All; unauthenticated POST and OPTIONS returned **403** |
| Cloud Run environment | `GOOGLE_CLOUD_PROJECT=vetcloudpro`; `INVENTORY_LOT_APP_ORIGIN=https://app.example.invalid` (placeholder) |
| Cloud Run image | `asia-southeast1-docker.pkg.dev/vetcloudpro/vetcloudpro-backend/inventory@sha256:628f7296…` (record the full digest from the revision before any approved replacement) |
| Approved pilot hostname | `https://vetcloudpro-pilot.jmferrari16.workers.dev` — **not serving** at 2026-12-02 05:20Z: HTTP 404 and no Cloudflare Worker `vetcloudpro-pilot` |
| Image Worker | `https://vetcloudpro-images.jmferrari16.workers.dev`, deployed version `7493f7ae…` (2026-11-15); live `ALLOWED_ORIGINS` = localhost, `127.0.0.1`, legacy staging origin. Pilot origin absent. |
| Firebase Auth domains | `localhost`, `vetcloudpro.firebaseapp.com`, `vetcloudpro.web.app`, legacy staging origin. Pilot origin absent. |
| Firestore recovery | Deletion protection and PITR enabled; daily 14-day and weekly 56-day schedules exist. No native backup was listed at 2026-12-02 05:14Z; PITR coverage began `2026-12-02T00:02:00Z`. |
| Firestore indexes | All repo indexes live; `consultations(patientId ASC, historySortAt DESC)` is `READY`. |
| Firestore rules | Live rules are older than current source; live `canEditRole` is owner/editor and live `isClinicMember` is owner/editor/viewer, while current source uses owner/member/editor/viewer. |
| Production build flag | `build:production` now forces `NEXT_PUBLIC_CSV_IMPORT_RECEIPTS=0`; a regression test covers this. |
| Repository state | Documentation/config branch based on `2053920`; the branch was ahead of `origin/main` when reconciled. Push and require a green CI run before cutover. |

### Prior isolated authorization rehearsals

The isolated hosted inventory and payroll authorization rehearsals are reported
passed. The repository does not contain the run log or evidence bundle; attach
the owning session's evidence before cutover. The isolated project and preview
are live and isolated as shown above. Do not re-run destructive authorization
tests against the shared project to recreate that evidence.

## Blocking reconciliation

1. **Cloud Run identity mismatch (critical).** The service is IAM-protected, but
   the frontend sends a Firebase ID token in `Authorization: Bearer`. Cloud Run
   IAM expects a Google OAuth identity; direct browser calls receive 403 before
   the application can verify the Firebase token. No trusted proxy exists in the
   repository.
2. **Cloud Run origin is still a placeholder.** `INVENTORY_LOT_APP_ORIGIN` is
   `https://app.example.invalid`. Even with an approved identity path, CORS
   preflight from the pilot origin will not return the required allow-origin.
3. **Pilot frontend is not deployed.** The approved hostname has no Worker and
   returns 404. The local `wrangler.production.jsonc` now targets the approved
   name/hostname, but nothing has been deployed.
4. **Rules and image Worker lag current source.** Live rules and Worker predate
   the owner/member change. Current source accepts `member` as a writable role;
   the deployed Worker only handled owner/editor/viewer. Rules, Worker, app and
   pending Viewer invitations must move together.
5. **Legacy staging still shares the production backend.** The old Cloudflare
   site is authorized in Auth and the image Worker and targets `vetcloudpro`.
   After real records arrive it must not remain able to reach them.
6. **Pilot hostname is absent from live allowlists.** Auth authorized domains and
   the image Worker allowlist do not include the pilot origin.
7. **Recovery gate is external.** Session 2 must record the recovery sign-off.
8. **CSV receipt flag is fixed only in the local build.** The production build
   must run from this branch (or an equivalent change) and be verified before
   deployment.
9. **Legacy non-lot treatment creation (release blocker).** Legacy clinics
   without inventory lots still permit forged treatment creation through direct
   Firestore writes. The trusted treatment candidate passed independent runtime
   verification, including cross-actor replay protection, but that does not
   cover this legacy path. The next implementation session must close the legacy
   path and verify both legitimate treatment creation and rejection of untrusted
   writes before release.
10. **Closed-period payroll correction requires clinic accounting-policy
    approval.** Independent runtime verification passed; obtain and record the
    clinic's approval before production.

## Connectivity decision gate

Do not build or deploy the pilot frontend until an approved connectivity option
is recorded. The live service must remain IAM-protected unless a written
exception is approved.

| Option | Shape | Status |
| --- | --- | --- |
| A. Trusted proxy | Cloudflare Worker or equivalent verifies the Firebase ID token, obtains a Google OAuth ID token for a service account with `roles/run.invoker`, and forwards the request to Cloud Run | Only if private ingress is mandatory; **not implemented in this repository** |
| B. Google IAM/IAP identity flow | App or proxy uses Google identity/IAP instead of Firebase ID tokens | Requires auth redesign; not implemented |
| C. Public Cloud Run + app-level Firebase auth | Removes IAM protection and relies on the service's Firebase verification | **Recommended pending approval (2026-12-02)**; not authorized until the written exception is recorded. This exposes the service publicly. |

Record the chosen option, owner, review evidence and rollback before the build
gate.

**Recorded recommendation (2026-12-02, pending approval):** Option C — public
Cloud Run ingress with the existing application-level Firebase authentication —
is the smallest secure architecture for the pilot. It is the shape already
deployed in the isolated staging project, while Option A has no implementation
or rehearsal in this repository. The guardrail above remains in force until a
written exception is recorded. See
[Cloud Run connectivity decision](CLOUD-RUN-CONNECTIVITY-DECISION.md) for the
comparison, exact steps, evidence gates and rollback.

## Exact coordinated cutover sequence

Each step requires the named approval and evidence. Stop on any failed check;
do not continue to the next step.

### 1. Freeze and record the baseline

- [ ] Record the source commit and branch, `out-production` hash, Cloud Run
      service/revision/digest, Worker versions, live ruleset, indexes and
      Session 2 recovery sign-off timestamp.
- [ ] Confirm the approved pilot hostname is still
      `https://vetcloudpro-pilot.jmferrari16.workers.dev`.
- [ ] Confirm the isolated preview still identifies **Isolated Firebase project**
      and is the only rehearsal target.
- [ ] Confirm no production rules, IAM, Auth-domain or image-allowlist change is
      included in this step.

### 2. Recovery gate (Session 2)

- [ ] Attach Session 2's recorded recovery sign-off: first backup status,
      independent copy, Auth recovery material, image coverage, restore drill and
      RTO/RPO.
- [ ] If any recovery item is unresolved, stop. Do not duplicate the work.

### 3. Isolate or retire legacy shared staging

- [ ] Confirm the old `vetcloudpro-staging.jmferrari16.workers.dev` site no longer
      targets the production project, or is retired.
- [ ] Confirm the isolated preview uses `vetcloudpro-staging-6f819b` and fictional
      accounts/clinics.
- [ ] Do not remove existing Auth/image allowlist entries until the replacement
      pilot path is verified.

### 4. Coordinate rules, Worker and app role migration

- [ ] Obtain approval to publish the current `firestore.rules`.
- [ ] Reissue pending Viewer invitations as Member invitations; document that
      existing Viewers become writable Members under the new model.
- [ ] Redeploy the image Worker from current source with the pilot origin added
      and the existing R2 binding and `IMAGE_TOKEN_SECRET` preserved.
- [ ] Verify live rules and Worker behavior with owner, member, legacy editor and
      legacy viewer accounts in the isolated project. Do not use the shared
      project for destructive role tests.
- [ ] Keep inventory lots disabled until the service and rules are verified.

### 5. Cloud Run connectivity and origin

- [ ] Implement and review the approved connectivity option from the gate above.
      Do not add `run.googleapis.com/invoker-iam-disabled` or grant `allUsers`
      unless that option is explicitly approved.
- [ ] Update `INVENTORY_LOT_APP_ORIGIN` to
      `https://vetcloudpro-pilot.jmferrari16.workers.dev` on a new approved
      revision; do not rebuild the service merely to update documentation.
- [ ] Verify an unauthenticated request still fails: **403** while IAM remains
      on, or the service's **401** after the explicitly approved Option C
      binding. It must never return 200. An authorized request through the
      approved path must succeed.
- [ ] Verify an `OPTIONS` preflight from the pilot origin returns the required
      CORS headers after the approved origin update. Under Option C this is
      **204** with the exact allow-origin; while IAM is on it is **403**.

Reference checks (run only after the approved change):

```sh
curl -sS -o /dev/null -w '%{http_code}\n' -X POST \
  https://vetcloudpro-inventory-2281264630.asia-southeast1.run.app/inventory-lots
# Expected: 403 before the approved change; 401 after the approved Option C binding

curl -sS -D - -o /dev/null -X OPTIONS \
  -H 'Origin: https://vetcloudpro-pilot.jmferrari16.workers.dev' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: authorization,content-type' \
  https://vetcloudpro-inventory-2281264630.asia-southeast1.run.app/inventory-lots
# Expected after approval: approved CORS allow-origin, not a wildcard
```

### 6. Build the production frontend

- [ ] Set only the approved build variables:
      `VETCLOUD_PRODUCTION_NODE_ORIGIN=https://vetcloudpro-inventory-2281264630.asia-southeast1.run.app`
      and
      `VETCLOUD_PRODUCTION_IMAGE_ORIGIN=https://vetcloudpro-images.jmferrari16.workers.dev`.
- [ ] Ensure `NEXT_PUBLIC_FIREBASE_STAGING_CONFIG` is unset.
- [ ] Run `npm run build:production`.
- [ ] Run `npm run test:production` and
      `node --test tests/production-static.browser.test.mjs`.
- [ ] Confirm the built app has AI disabled, no assistant-tools URL, no TEST
      STAGING banner, noindex headers and receipt history disabled
      (`NEXT_PUBLIC_CSV_IMPORT_RECEIPTS=0`).

### 7. Deploy the pilot frontend

- [ ] Confirm `wrangler.production.jsonc` names `vetcloudpro-pilot` and enables
      the `workers.dev` hostname.
- [ ] Deploy the built `out-production` artifact with the approved config.
- [ ] Verify `https://vetcloudpro-pilot.jmferrari16.workers.dev` returns 200,
      serves no TEST STAGING banner, and sends `noindex`, `nosniff`, frame-denial,
      referrer and permissions headers.
- [ ] Verify the service worker and offline shell work from the pilot origin.

### 8. Add the pilot origin to live allowlists

- [ ] Add `https://vetcloudpro-pilot.jmferrari16.workers.dev` to Firebase Auth
      authorized domains.
- [ ] Add the same exact origin to the image Worker `ALLOWED_ORIGINS` and
      redeploy only after the approved Worker change.
- [ ] Verify image preflight from the pilot origin reflects the exact origin, not
      a wildcard.
- [ ] Verify an unauthorized origin receives no allow-origin header.

### 9. Verify the pilot end to end

- [ ] Sign in with fictional Owner and Member accounts in the isolated project.
- [ ] Complete a real verification-email flow from the pilot origin, including
      the invitation continuation; test password reset and a controlled mailbox.
- [ ] Upload and reopen a patient image; verify a viewer/non-member is denied and
      a signed URL expires.
- [ ] Exercise inventory lots and payroll through the approved Cloud Run path;
      reconcile one confirmed stock change and one confirmed payout/ledger entry.
- [ ] Confirm cross-clinic and unauthorized access remains denied.
- [ ] Confirm offline reopening, noindex/headers and AI-off behavior.
- [ ] Activate `inventoryLotsEnabled` only after the matching rules and service
      are verified.

### 10. Record and roll back if needed

- [ ] Record the pilot deployment ID, Cloud Run revision/digest, Worker version,
      ruleset, indexes, Session 2 recovery sign-off and verification timestamp.
- [ ] On regression, pause writes, keep the newer data contract, and reconcile
      uncertain operations by their original IDs.
- [ ] Restore compatible frontend/Worker versions and route Cloud Run traffic to
      a compatible revision. Do not revert verified-email admission or disable
      protection just to make an older UI work.
- [ ] Rollbacks do not revert clinic data.

## Sign-off

| Gate | Owner | Evidence | Date |
| --- | --- | --- | --- |
| Recovery | Session 2 | Recorded recovery sign-off | |
| Cloud Run connectivity | Cloud/backend owner | Approved option, 403/authorized-call evidence | |
| Rules and role migration | Data/backend owner | Ruleset ID, role tests, reissued invitations | |
| Image Worker | Backend owner | Worker version, origin preflight, role checks | |
| Production frontend | Frontend owner | Build hash, production test output, headers | |
| Auth email delivery | Clinic/owner | Real verification/reset/invitation evidence | |
| Pilot end-to-end | Release owner | Disposable-record checklist | |
