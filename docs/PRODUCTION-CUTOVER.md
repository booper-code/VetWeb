# Production pilot cutover checklist

**Status: blocked.** The [locally verified v1 candidate](maintenance/acceptance.md)
has a **CONDITIONAL GO for development freeze** as of 2026-12-03. Formal source
acceptance and production authorization remain pending. The live facts below
are the recorded 2026-12-02 baseline.

## Ownership and guardrails

- **Recovery has a separate owner** (workstream historically called Session 2).
  Obtain the recovery owner's written sign-off. Do not run duplicate exports,
  independent copies, Auth recovery work or restore drills from this checklist.
- Record the approved release window and separate approval for each live change,
  including staging retirement, service/Worker/rules deployment, role migration,
  allowlist changes and IAM. Option C requires its own written exception.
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
| Cloud Run image | `asia-southeast1-docker.pkg.dev/vetcloudpro/vetcloudpro-backend/inventory@sha256:628f7296…` — the current `00001-khl` image predates the integrated treatment and payroll fixes; it is a comparison baseline, not a deployment or rollback source |
| Approved pilot hostname | `https://vetcloudpro-pilot.jmferrari16.workers.dev` — **not serving** at 2026-12-02 05:20Z: HTTP 404 and no Cloudflare Worker `vetcloudpro-pilot` |
| Image Worker | `https://vetcloudpro-images.jmferrari16.workers.dev`, deployed version `7493f7ae…` (2026-11-15); live `ALLOWED_ORIGINS` = localhost, `127.0.0.1`, legacy staging origin. Pilot origin absent. |
| Firebase Auth domains | `localhost`, `vetcloudpro.firebaseapp.com`, `vetcloudpro.web.app`, legacy staging origin. Pilot origin absent. |
| Firestore recovery | Deletion protection and PITR enabled; daily 14-day and weekly 56-day schedules exist. No native backup was listed at 2026-12-02 05:14Z; PITR coverage began `2026-12-02T00:02:00Z`. |
| Firestore indexes | Prior evidence recorded `consultations(patientId ASC, historySortAt DESC)` as `READY`. The new `consultations(status ASC, occurredAt ASC)` index is declared in source; production readiness has not been verified. |
| Firestore rules | Live rules are older than current source; live `canEditRole` is owner/editor and live `isClinicMember` is owner/editor/viewer, while current source uses owner/member/editor/viewer. |
| Production build scope | The clinic owner excluded appointment and follow-up scheduling from production v1. `build:production` disables scheduling and AI, clears the assistant-tools URL, and forces `NEXT_PUBLIC_CSV_IMPORT_RECEIPTS=0`. Saved visits and pending billing remain in the report. |

### Prior isolated authorization rehearsals

The isolated hosted inventory and payroll authorization rehearsals are reported
passed. The repository does not contain the run log or evidence bundle; attach
the owning session's evidence before cutover. The isolated project and preview
are live and isolated as shown above. Do not re-run destructive authorization
tests against the shared project to recreate that evidence. These rehearsals are
not acceptance of the independent treatment and payroll candidates below.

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
   Isolate it and remove its production allowlist entries before public invocation
   or pilot publication.
6. **Pilot hostname is absent from live allowlists.** Auth authorized domains and
   the image Worker allowlist do not include the pilot origin.
7. **Recovery gate is external.** Session 2 must record the recovery sign-off.
8. **Production v1 scope must be verified on the release artifact.** Build from
   the final integrated release commit and confirm scheduling, AI and CSV receipt
   history are disabled.
9. **Legacy non-lot treatment security fix is an acceptance prerequisite.**
   The `3b104d8` delta supplements the already-integrated `0353ded` validation.
   Require security owner acceptance of direct-write rejection with the lot flag
   absent, false and true, and of the working trusted path in lot mode.
10. **Final payroll review and accounting policy are separate gates.** The
    `4ac6a64` candidate behavior is retained and `af63fe3` adds independent
    regression coverage. Require the payroll owner's review and written clinic
    accounting-policy approval for closed-period corrections.
11. **The integrated candidate still requires formal source acceptance.** Attach
     the exact-SHA remote CI result, treatment and payroll sign-offs, and separate
     written clinic accounting-policy approval to the
     [acceptance record](maintenance/acceptance.md).
12. **Saved clinical visits needs the new Firestore index.** After separate
    approval, publish the matching index and record `READY` for
    `consultations(status ASC, occurredAt ASC)` before pilot frontend cutover.

## Connectivity decision gate

The [Cloud Run connectivity decision](CLOUD-RUN-CONNECTIVITY-DECISION.md)
recommends Option C: service-scoped public invocation with application-level
Firebase authentication and clinic authorization. Keep Cloud Run IAM
authentication required until the written exception is recorded. If the exception
is denied or organization policy blocks it, stop the cutover. Local builds and
isolated tests do not require public invocation.

## Exact coordinated cutover sequence

Each step requires the named approval and evidence. Stop on any failed check;
do not continue to the next step.

### 1. Record the accepted source baseline

- [ ] Record the accepted full SHA and branch, the green CI run for that SHA,
      the treatment and payroll sign-offs, and written clinic accounting-policy
      approval in the [source-acceptance record](maintenance/acceptance.md).
      Stop if acceptance is incomplete.
- [ ] Treat this as the source baseline for this cutover only. Source acceptance
      is not production deployment approval, does not permanently freeze
      development, and does not authorize any live operation; all separate gates
      and approvals below still apply.
- [ ] Record the written Option C exception, release window, owners, monitoring,
      budget alert and authorized rollback.
- [ ] Record the current Cloud Run service, revision, full digest, identity,
      environment, traffic and IAM policy; Worker versions, ruleset, indexes,
      exact allowlists and clinic lot flags. Record whether a compatible
      rollback target exists. The existing revision predates the fixes and is
      baseline evidence only.
- [ ] Confirm the approved pilot hostname is still
      `https://vetcloudpro-pilot.jmferrari16.workers.dev`.
- [ ] Confirm the isolated preview still identifies **Isolated Firebase project**
      and is the only rehearsal target.
- [ ] Confirm no production rules, IAM, Auth-domain or image-allowlist change is
      included in this step.

### 2. Recovery gate and pre-release rehearsal

- [ ] Attach Session 2's recorded recovery sign-off: first backup status,
      independent copy, Auth recovery material, image coverage, restore drill and
      RTO/RPO.
- [ ] If any recovery item is unresolved, stop. Do not duplicate the work.
- [ ] From a clean checkout of the accepted SHA, build and test the service and
      frontend using [Prepare release artifacts locally](PRODUCTION-DEPLOYMENT.md#prepare-release-artifacts-locally).
      Record the frontend hash, service build provenance and full image digest
      after approved registry publication.
- [ ] Attach isolated rehearsal evidence for that SHA with matching rules,
      service, Worker and frontend. Check owner/member and legacy editor/viewer
      behavior, restrictions on unverified accounts and non-members, and
      revoked/disabled token rejection. Verify trusted inventory, treatment and
      payroll in lot mode, and direct catalog write rejection with the lot flag
      absent, false and true.
- [ ] Rehearse with fictional records: report saved visits by actual Manila visit
      day and review a pending charge directly in patient Billing. Verify draft
      protection and catalog paging in both visit recording and manual checkout.
- [ ] Rehearse membership removal, connected reload with a stale picker index and
      reinvitation. Verify the server confirms canonical membership and role
      before connected workspace entry, including with unavailable marker
      storage. Record the owner disposition of the
      [trusted-device limitations](maintenance/production.md#6-security-and-operations).

### 3. Isolate or retire legacy shared staging

- [ ] Before any rules or service change, confirm the old
      `vetcloudpro-staging.jmferrari16.workers.dev` site no longer targets the
      production project, or is retired. Record the Worker/project binding or
      deletion evidence.
- [ ] Confirm the isolated preview uses `vetcloudpro-staging-6f819b` and fictional
      accounts/clinics; it is the only rehearsal target.
- [ ] Confirm the old site cannot use production resources. Allowlist removal
      alone does not isolate an old build that still targets production. Remove
      the legacy entries in step 4 before public invocation or pilot publication.

### 4. Coordinate rules, role migration and image Worker

- [ ] Confirm the rules, image Worker and frontend to be deployed are from the
      same final integrated release commit; do not mix artifacts from different
      candidates.
- [ ] Obtain approval to publish `firestore.rules` and the matching
      `firestore.indexes.json` from that commit. Before pilot frontend cutover,
      record `READY` for all required indexes, including the collection-scope
      `consultations(status ASC, occurredAt ASC)` composite index. The rules
      must reject direct creation of catalog-backed visits regardless of
      `inventoryLotsEnabled`.
- [ ] Revoke or supersede pending Viewer invitations and reissue them as Member
      invitations when the pilot is available. Document that existing Viewers
      become writable Members under the new model.
- [ ] Add the exact pilot hostname (no scheme) to Firebase Auth authorized
      domains. Deploy the matching image Worker with the exact pilot HTTPS origin
      in `ALLOWED_ORIGINS`, preserving the approved R2 binding and
      `IMAGE_TOKEN_SECRET`. Remove the legacy hostname/origin in the same window.
      Verify exact pilot image preflight and no allow-origin header for legacy or
      other unauthorized origins; no wildcards.

### 5. Deploy the rebuilt trusted service while private

- [ ] Confirm both prerequisite acceptance gates and the final commit's green CI
      are recorded. Stop if either candidate is still only proceeding or is
      unaccepted.
- [ ] Deploy a new revision from the digest recorded in step 2 while IAM still
      requires authentication. Use the dedicated `vetcloudpro-inventory`
      service account,
      `GOOGLE_CLOUD_PROJECT=vetcloudpro`,
      `INVENTORY_LOT_APP_ORIGIN=https://vetcloudpro-pilot.jmferrari16.workers.dev`,
      platform `PORT`, and no service-account key. Keep the least-privilege roles:
      `roles/datastore.user` plus `firebaseauth.users.get` (custom role preferred,
      otherwise `roles/firebaseauth.viewer`); no editor or owner.
- [ ] Wait for the revision to be ready and receive 100% of traffic. Confirm
      no old revision tags would become reachable through the public binding.
      Verify unauthenticated POST and OPTIONS return **403** on both routes.

### 6. Apply the approved Cloud Run connectivity decision

- [ ] Consume the recorded
      [Cloud Run connectivity decision](CLOUD-RUN-CONNECTIVITY-DECISION.md); do
      not reopen the A/B/C investigation. The 2026-12-02 recommendation is
      Option C, public ingress plus the existing application-level Firebase auth,
      only after the written guardrail exception is recorded.
- [ ] If Option C is approved, add only the service-scoped `allUsers`
      `roles/run.invoker` binding. Do not add
      `run.googleapis.com/invoker-iam-disabled` or grant `allUsers` at project
      level. If an organization policy rejects it, stop; do not work around it.
- [ ] Run the [connectivity probes](CLOUD-RUN-CONNECTIVITY-DECISION.md#connectivity-probes)
      on both `/inventory-lots` and `/payroll`. Verify no-token and invalid-token
      requests return **401** (never 200), pilot preflight returns **204** with
      the exact origin (not `*`) and `Vary: Origin`, and legacy or other
      unapproved origins receive no allow-origin header.
### 7. Publish the verified pilot frontend

- [ ] Confirm `wrangler.production.jsonc` names `vetcloudpro-pilot` and enables
      the `workers.dev` hostname.
- [ ] Confirm the exact allowlists from step 4 and the recorded hash of the
      verified `out-production` artifact from step 2. Publish that artifact with
      the approved config.
- [ ] Verify `https://vetcloudpro-pilot.jmferrari16.workers.dev` returns 200,
      serves no TEST STAGING banner, and sends `noindex`, `nosniff`, frame-denial,
      referrer and permissions headers.
- [ ] Verify the service worker and offline shell work from the pilot origin.

### 8. Enable mandatory inventory-lot mode

- [ ] Obtain approval to set `inventoryLotsEnabled: true` on the disposable pilot clinic
      using trusted administrative access, only after the rebuilt service, rules,
      Worker, frontend and exact-origin allowlists are live.
- [ ] Confirm the flag is true for the pilot clinic and unchanged for every other
      clinic.
- [ ] Confirm the app uses the trusted endpoint, and direct client stock
      writes are rejected in lot mode. Direct client creation of catalog-backed
      visits is blocked regardless of the flag. Non-lot clinics can still save
      notes-only visits; the pilot requires lot mode for catalog-backed visits.

### 9. Verify trusted treatment and payroll

- [ ] As a fictional Owner or Member in the pilot clinic, create a catalog-backed
      treatment (no lot-specific line is required) and confirm it goes through the
      trusted service and records exact stock, lot allocations and pricing.
      Confirm replay of the same operation ID does not duplicate effects.
- [ ] Confirm notes-only history remains writable as intended.
- [ ] Exercise lot-tracked receipt, dispense and return plus payroll through the
      approved Cloud Run path; reconcile one confirmed stock change and one
      confirmed payout/ledger entry.
- [ ] Confirm revoked or disabled credentials return **401**, and cross-clinic
      and non-member calls are denied with no partial writes.

### 10. Verify the pilot end to end

- [ ] Sign in with fictional Owner and Member accounts in a disposable fictional
      clinic in the production `vetcloudpro` project after approval. Keep
      destructive authorization tests on the isolated project.
- [ ] Complete a real verification-email flow from the pilot origin, including
      the invitation continuation; test password reset using a controlled
      mailbox. Automate the browser and mailbox checks.
- [ ] Upload and reopen a patient image. Verify a legacy Viewer retains Member
      access under the migrated role model, a non-member is denied, and a signed
      URL expires.
- [ ] Confirm offline reopening, noindex/headers, and production v1 scope: no
      scheduling or AI surfaces. Confirm the report still shows saved clinical
      visits and pending charges and that **Review billing** opens patient Billing.

### 11. Record, monitor and sign off

- [ ] Record the pilot deployment ID, `out-production` hash, Cloud Run
      revision/digest, Worker version, ruleset, indexes, the two prerequisite
      acceptances, Session 2 recovery sign-off, legacy-isolation evidence and
      verification timestamp.
- [ ] Record closure or written disposition for the remaining
      [security and operations gates](maintenance/production.md#6-security-and-operations),
      including historical key revocation, quota and orphan handling, external
      image-host policy and trusted-device limits.
- [ ] Before admitting real records, require recorded release-owner sign-off
      and the lot flag on each approved pilot clinic. Keep a clinic closed to
      treatment if activation or verification fails.
- [ ] Monitor 401/5xx rates, latency, instance count and cost; review after 30
      days or the first 100 pilot inventory/payroll operations.
## Stop and rollback

- [ ] On regression, halt rollout and pause trusted treatment, inventory and
      payroll writes. If public access must be shut off, remove the `allUsers`
      binding under the approved rollback and verify unauthenticated requests
      return **403**. Keep mandatory inventory-lot mode and the newer data
      contract, and reconcile uncertain operations by their original IDs.
- [ ] Roll back only to a revision, Worker and frontend built from an integrated
      release that contains both accepted fixes. Never restore `00001-khl` or
      another pre-fix revision, the placeholder origin, wildcard CORS, disabled
      Firebase verification, or older/permissive Firestore rules to make an older
      UI work.
- [ ] If no compatible integrated revision exists, fix forward; do not roll back
      the security fix or the role model. Rollbacks do not revert clinic data.
      Reopen writes only after the affected checks are reverified and signed off.

## Sign-off

| Gate | Owner | Evidence | Date |
| --- | --- | --- | --- |
| Recovery | Session 2 | Recorded recovery sign-off | |
| Legacy non-lot treatment fix acceptance | Treatment owner/reviewer | Candidate acceptance, trusted-service and direct-write rejection tests | |
| Final payroll review acceptance | Payroll owner/reviewer | Written review sign-off | |
| Clinic accounting policy | Clinic owner + payroll reviewer | Written approval for closed-period corrections | |
| Final integrated release commit | Release owner | Completed [source-acceptance record](maintenance/acceptance.md): full SHA, green remote CI on that SHA, both sign-offs and accounting-policy approval | |
| Cloud Run connectivity | Cloud/backend owner | Written exception, 403/401/204 and authorized-call evidence | |
| Rules and role migration | Data/backend owner | Ruleset ID, role tests, reissued invitations | |
| Saved clinical visits index | Data/backend owner | Approved publication and `READY` evidence before frontend cutover | |
| Image Worker | Backend owner | Worker version, exact-origin preflight, role checks | |
| Trusted service rebuild | Backend owner | Commit SHA, full image digest, revision, service account/IAM | |
| Inventory-lot mode | Clinic/data owner | Flag approval, true for pilot clinic, other clinics unchanged | |
| Production frontend | Frontend owner | Build hash, production test output, headers | |
| Auth email delivery | Clinic/owner | Real verification/reset/invitation evidence | |
| Legacy staging isolation | Operations | Retired/repointed evidence and production allowlist removals before publication | |
| Pilot end-to-end | Release owner | Disposable-record checklist | |
