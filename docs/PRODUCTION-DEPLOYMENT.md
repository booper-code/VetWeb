# VetCloudPro production deployment and recovery

Live state verified 2026-12-02 from `2053920`; release sequence reconciled from
integrated candidate `d1eb497`. **This is an approval-gated runbook.**
Provisioning, live settings, deployments, and data operations below require
separate approval. Recovery execution is owned by Session 2; do not duplicate
its backup/restore work. The exact coordinated release is in
[Production pilot cutover](PRODUCTION-CUTOVER.md).

## Current verified state (2026-12-02)

| Item | Verified state |
| --- | --- |
| Cloud Run | `vetcloudpro-inventory` exists in `vetcloudpro` / `asia-southeast1`; revision `00001-khl`; URL `https://vetcloudpro-inventory-2281264630.asia-southeast1.run.app`; IAM requires authentication (unauthenticated requests returned 403). |
| Cloud Run origin | Revision env `INVENTORY_LOT_APP_ORIGIN=https://app.example.invalid`. This is still a placeholder, not the approved pilot origin. |
| Pilot frontend | Approved hostname `https://vetcloudpro-pilot.jmferrari16.workers.dev`; **not serving** at 2026-12-02 05:20Z (HTTP 404, no `vetcloudpro-pilot` Worker). |
| Isolated staging | `vetcloudpro-staging-6f819b`; web app `VetCloudPro Staging Web`; preview `https://vetcloudpro-staging-6f819b--phase3-rehearsal-nt9wadp2.web.app` returns 200 with **Isolated Firebase project**. |
| Legacy staging | `https://vetcloudpro-staging.jmferrari16.workers.dev` still serves the older shared-backend export (Worker `d8098314…`). Retire or isolate before real records. |
| Firestore | Deletion protection and PITR enabled. Daily 14-day and weekly 56-day schedules created `2026-12-02T01:01:58Z`; no native backup was listed at `05:14Z`. |
| Indexes | All repo indexes are live; `consultations(patientId ASC, historySortAt DESC)` is `READY`. |
| Rules | Live rules are older than current source; role predicates differ. See the cutover checklist. |
| Integrated release candidate | `d1eb497` on `staging-acceptance` combines treatment candidate `0353ded`, payroll candidate `4ac6a64` and cutover candidate `cd951a7`. Its acceptance, both prerequisite sign-offs and a green CI run are not recorded here; it is not yet the approved final integrated release commit. |
| Production build | `build:production` now forces `NEXT_PUBLIC_CSV_IMPORT_RECEIPTS=0`; the previous build could inherit a set value. |

## Handoff: blockers and next steps

**Production cutover is still pending.** The remaining blockers are:

- **Cloud Run connectivity decision is recorded but not approved.** The live
  service requires IAM authentication, while the app sends a Firebase ID token
  directly; Cloud Run IAM expects a Google OAuth identity. A 2026-12-02 decision
  records Option C, public Cloud Run plus application-level Firebase auth, as
  the recommended pilot shape pending a written exception to the guardrail. Do
  not reopen the A/B/C investigation or expose the service as an unapproved
  workaround; see
  [Cloud Run connectivity decision](CLOUD-RUN-CONNECTIVITY-DECISION.md).
- **The independent fix acceptances are prerequisites, not assumptions.** The
   treatment boundary changes from `3b104d8` and payroll regression coverage
   from `af63fe3` are integrated on `staging-acceptance` over `d1eb497`. Record
   treatment and payroll acceptance, written clinic accounting-policy approval
   for closed-period corrections, and green CI for the final SHA.
- **The trusted service must be rebuilt from that final commit.** The existing
  `00001-khl` image predates both fixes. Do not deploy it or use it as a
  rollback target; rebuild from the accepted commit and record the full digest.
- **Inventory-lot mode is mandatory before trusted treatment verification.** The
   rules reject direct client catalog-backed visits with the flag absent, false
   or true. Enable `inventoryLotsEnabled: true` so the pilot can save
   catalog-backed visits through the trusted service. Notes-only visits remain
   available without lot mode.
- **The pilot frontend is not deployed.** The approved hostname returns 404 and
  no `vetcloudpro-pilot` Worker exists. It must be built from `out-production`
  and deployed only after the connectivity decision is approved and the service
  is rebuilt.
- **Live rules and the deployed image Worker are behind current source.** The
  live rules and Worker predate the owner/member role change. Deploy them from
  the same final integrated release commit as the service and frontend, and
  coordinate the pending Viewer-invitation migration; the previously missing
  index is now ready.
- **Legacy shared staging still targets `vetcloudpro`.** The old Cloudflare
   site must be isolated or retired and removed from the production allowlists
   before public invocation or frontend publication. Use the isolated
  `vetcloudpro-staging-6f819b` preview for rehearsals.
- **The pilot hostname is absent from live allowlists.** Add it to Firebase Auth
  authorized domains and the image Worker `ALLOWED_ORIGINS` only as an approved
  cutover step. Verification emails use the current page URL as the continue
  URL, so verification will fail from an unauthorized pilot origin.
- **Recovery is a separate Session 2 workstream.** The fictional
  [independent restore rehearsal](RECOVERY-REHEARSAL.md) passed locally and
  covered cross-project import, a synthetic Auth password, private R2 delivery,
  and fixture ledger reconciliation in the cloud. A verified production copy
  and [remaining sign-off checks](RECOVERY-REHEARSAL.md#cost-and-open-gates)
  are still pending. Do not duplicate the recovery work from this runbook.

**After separate deployment approval, in order:** follow
[Production pilot cutover](PRODUCTION-CUTOVER.md). It records the exact owner,
evidence gate, rollback and stop conditions for each step.

## Cost and recovery policy (recovery execution owned by Session 2)

Size baseline, 2026-12-01: `vetcloudpro/(default)` is Firestore Standard in
Singapore (`asia-southeast1`). Cloud Monitoring’s
`firestore.googleapis.com/storage/data_and_index_storage_bytes` reported a
daily maximum of **1,296,416 bytes (1.24 MiB)**. The
[2026-12-02 read-only check](RECOVERY-REHEARSAL.md#production-read-only-check)
records the current protection settings and backup availability.

Verified 2026-12-02: deletion protection and PITR are enabled; daily and weekly
backup schedules exist; no native backup was listed yet. PITR coverage began
`2026-12-02T00:02:00Z`. Session 2 owns first-backup verification, the
independent encrypted copy, Auth recovery material and the restore drill. This
section records cost policy only; do not duplicate Session 2's recovery work.

| Item | Pilot setting and projected USD cost |
| --- | --- |
| Native snapshots | Daily for 14 days and weekly for 8 weeks. At steady state, `22 × 0.001207 GiB × $0.037/GiB-month` ≈ **$0.00098/month** at current size. |
| Firestore PITR | Up to seven days after the window fills. At one database-size equivalent, `0.001207 GiB × $0.1846/GiB-month` ≈ **$0.00022/month**. Actual PITR depends on write activity. |
| Native restore | **$0.246/GiB**; roughly $0.00030 at current size, plus restored-database usage. |
| Independent copies | Rotate existing encrypted offline media for **$0/month** in external storage subscription (hardware and operator time separate). At $0.0369 per 100,000 reads, 10,000 documents exported weekly would be about **$0.016/month** in export reads, plus temporary GCS storage, operations and download egress. Re-estimate from the first export’s billed reads and bytes. |
| Cloudflare and Cloud Run | Static assets are free. Dynamic Workers are $0 within Free limits or **$5/month** for Workers Paid before overages. Primary and backup R2 data share account allowances: 10 GB-month Standard storage, then $0.015/GB-month, plus operations above allowances. Cloud Run request-based billing with min `0`, max `1` can be $0 at light usage within available free tier; registry, build, logs and egress are separate. |

The [Cloud Billing Catalog](https://cloud.google.com/billing/v1/how-tos/catalog-api)
Singapore SKUs used above are `8369-4046-11C9` (backup),
`AE59-CF60-35F9` (PITR), and `C32C-5F26-1C39` (restore).
Combined native protection projects to **$0.0012/month** now or **about $1/month
at 1 GiB** with the same retention. The low-traffic baseline is approximately
**$0–$5/month plus backup/export charges**. This assumes free-tier headroom and
excludes domains, taxes, storage media, and operator time. Reprice with measured
Firestore reads, image volume and Cloud Run latency before approval. Use budget
alerts and review billed usage; alerts and a one-instance limit do not cap spend.
See [Firestore](https://firebase.google.com/docs/firestore/pricing),
[Cloud Run](https://cloud.google.com/run/pricing), and
[Cloudflare](https://developers.cloudflare.com/workers/platform/pricing/) pricing.

## Prepare release artifacts locally

1. Start from the clean, accepted release SHA. Use the Node version in
   `.node-version` and `npm ci`. Verify the Cloud Run
   URL from the approved service in `vetcloudpro` and the image origin from
   the approved Cloudflare Worker. Set the following in the build environment:

   | Variable | Value |
   | --- | --- |
   | `VETCLOUD_PRODUCTION_NODE_ORIGIN` | Approved Cloud Run HTTPS origin: `https://vetcloudpro-inventory-2281264630.asia-southeast1.run.app`, with no path or trailing slash. The build derives `/inventory-lots` and `/payroll` from this value. Building locally does not require public invocation. |
   | `VETCLOUD_PRODUCTION_IMAGE_ORIGIN` | Live image Worker HTTPS origin: `https://vetcloudpro-images.jmferrari16.workers.dev`, with no path or trailing slash. The build sets `NEXT_PUBLIC_IMAGE_WORKER_URL` from this value. |
   | `NEXT_PUBLIC_FIREBASE_STAGING_CONFIG` | Unset, including in production `.env*` files. The production SDK configuration is `vetcloudpro`. |
   | `NEXT_PUBLIC_CSV_IMPORT_RECEIPTS` | Forced to `0` by `build:production`; do not set it. Receipt history is not approved for the pilot. |

2. `npm run build:production` produces `out-production/`. Run
   `npm run test:production` and
   `node --test tests/production-static.browser.test.mjs`. The build enforces
    the production AI lock, clears the assistant-tools URL, excludes appointment
    and follow-up scheduling for v1, and forces receipt history off. Do not
    publish the assistant-tools Worker or provision provider
   keys. Normal and staging builds keep their existing behavior. The production
   artifact includes the anonymous offline shell, its revalidation headers, and
   `noindex`. Record the `out-production` hash.
3. **Rebuild the Node service from the final integrated release commit.** The
   existing `00001-khl` image predates the accepted non-lot treatment and payroll
   fixes and must not be deployed or used as a rollback target. From the same
   clean checkout, build
   `docker build --platform linux/amd64 -f deploy/inventory.Dockerfile -t vetcloudpro-inventory:local .`
   Record build provenance linking the image to the full commit SHA. Publish
   only after separate approval and record the full registry digest for the
   private revision. Use the dedicated `vetcloudpro-inventory` service account
   with Firestore read/write access (`roles/datastore.user`) and
   `firebaseauth.users.get` for revoked-token checks (custom role where
   supported, otherwise `roles/firebaseauth.viewer`).
   Admin SDK access bypasses Firestore rules and is not clinic-scoped by IAM; the
   service enforces clinic authorization. Use attached credentials and platform
   `PORT`. Do not send token or request-body contents to logs. Do not run
   `gcloud run services replace` with the template's
   `REPLACE_WITH_APPROVED_IMAGE_DIGEST` placeholder. Keep Artifact Registry
   retention for current and known-good deployable digests; expire older images
   under an approved policy.

## Recovery reference (execution owned by Session 2)

**Do not duplicate recovery work.** Session 2 owns first-backup verification,
the independent encrypted copy, Auth recovery material, R2 inventory/object
copy and the restore drill. The cutover gate is Session 2's recorded sign-off.
The commands below are retained as reference only.

- Firestore deletion protection and PITR are already enabled, and daily/weekly
  schedules exist (verified 2026-12-02). Verify with Session 2 that the first
  native backup is `READY` and PITR coverage is adequate. Record the backup's
  snapshot time, expiry, size, and document count. If a schedule is missing in a
  future rebuild, use the reference commands:

  ```sh
  gcloud firestore databases update --project=vetcloudpro --database='(default)' --delete-protection --enable-pitr
  gcloud firestore backups schedules create --project=vetcloudpro --database='(default)' --recurrence=daily --retention=14d
  gcloud firestore backups schedules create --project=vetcloudpro --database='(default)' --recurrence=weekly --day-of-week=SUN --retention=56d
  ```

  If a schedule already exists, compare and update it rather than creating a
  duplicate. Keep database and backup deletion privileges out of routine app
  and backup identities. Deletion protection does not prevent document deletes.
- **Weekly independent copy:** Assign an operator and a deputy. Pause clinic
  writes (including trusted service writes), Auth roster changes, and image
  changes long enough to establish and record a common recovery cutoff. Start
  a [managed Firestore export](https://docs.cloud.google.com/firestore/native/docs/manage-data/export-import)
  of all collections to a unique private, short-lived Singapore GCS prefix:

  ```sh
  gcloud firestore export "gs://$EXPORT_BUCKET/$EXPORT_PREFIX" \
    --project=vetcloudpro --database='(default)' --snapshot-time="$SNAPSHOT_UTC"
  ```

  Use a whole-minute UTC PITR timestamp inside the retained window, at or
  after `earliestVersionTime`. Wait for success and download the entire
  returned `outputUriPrefix`, preserving folder names, shards and
  `.overall_export_metadata`. The staging copy alone is insufficient if the
  Google account is lost.
- On an encrypted operator workstation, collect a protected Firebase Auth
  export/UID map and, if restoring passwords, retrieve the source hash
  configuration using the documented
  [noninteractive Identity Platform procedure](R2-BUCKET-BACKUP.md#noninteractive-auth-hash-configuration).
  Escrow that configuration separately, verify that the Auth export contains
  the required per-user hashes and salts, and record gaps without recording
  secret values. If password recovery cannot be verified, use the approved
  controlled-reset plan and leave the recovery sign-off open until accepted.
  Capture Auth settings/templates and reviewed rules and indexes separately.
- While image writes are still frozen, use the
  [full-bucket R2 backup and offline verification tools](R2-BUCKET-BACKUP.md)
  with a bucket-scoped read-only credential. Run `backup:r2-bucket` with
  `--apply` into a new private directory and run `verify:r2-bucket` against
  the completed set. Require no `INCOMPLETE` marker, reconcile object and byte
  counts, and keep the manifest with the copied bytes. It maps the **original
  keys**, including unreferenced objects, to content types, sizes and SHA-256
  hashes. Make each weekly set self-contained under the same cutoff. Never
  mirror source deletes into backups. Referenced-image tools alone do not
  cover the bucket.
- Hash the export files and record source project, cutoff, versions, operation
  ID and per-collection counts in an encrypted manifest. Archive the database
  export and recovery materials, encrypt client-side (e.g. `age -R recipients.txt
  -o <snapshot>.tar.age <snapshot>.tar`), and copy ciphertext to two rotating
  offline drives held in separate locations. Mount one at a time. Keep
  decryption keys and recovery instructions with separate custodians,
  accessible without Google sign-in.
  Retain eight weekly sets; enforce approved retention and monitor missed jobs.
  Verify ciphertext hashes on both copies and decrypt and verify a sample with
  the recovery key before marking complete. Expire plaintext scratch and
  staging copies only under the approved retention procedure after verification.
  The independent copy has a weekly recovery point; the more frequent native
  copies cover shorter incidents.

## Release and rollback

Use the authoritative [production pilot cutover](PRODUCTION-CUTOVER.md) and its
[stop and rollback procedure](PRODUCTION-CUTOVER.md#stop-and-rollback). Restore
only a compatible integrated release or keep affected writes paused and fix
forward. Deployment rollback does not revert clinic data.

## Recovery sign-off (Session 2)

Recovery is not part of this cutover checklist. Record Session 2's measured
coverage, RTO/RPO, independent-copy and Auth recovery evidence, and its explicit
sign-off. If Session 2 reports an unresolved gap, block the cutover. Do not run
duplicate exports, copies or restore drills from this session. See the
[rehearsal evidence and operator runbook](RECOVERY-REHEARSAL.md),
[Clinic recovery](CLINIC-RECOVERY.md), and [Full-bucket R2 backup](R2-BUCKET-BACKUP.md).
