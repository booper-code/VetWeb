# VetCloudPro production deployment and recovery

Prepared from `df628cf`. **This is an approval-gated runbook.** Provisioning, live
settings, deployments, and data operations below require separate approval.
Run recovery drills with fictional records and isolated credentials.

## Handoff: blockers and next steps

**Production cutover is pending.** These are the blockers from the last
read-only cloud check and local verification:

- Firestore deletion protection and PITR are off, and no native backups or
  schedules were listed. No independent encrypted copy or isolated restore
  drill has been completed.
- The live Firestore rules do not match this release, and the collection-scope
  `consultations(patientId ASC, historySortAt DESC)` index is missing. Keep
  legacy history readiness markers off until the index and data are verified.
- No production Cloud Run endpoint was verified. The Node bundle ran locally,
  but the Docker image has not been built. The final app hostname, service
  origin and image Worker origin still need approval and matching Auth/CORS
  configuration. Shared staging must be isolated from real clinic records.
- Local checks covered the production offline shell and AI lock, staging
  offline behavior, the Cloudflare dry run and Node endpoint smoke checks.
  Next.js logged a nonfatal `theme.css` resolution warning; the two exports
  emitted byte-identical CSS. A visit-selection browser test timed out on both
  `df628cf` and the updated source. Hosted verification is still pending.

**After separate deployment approval, in order:**

1. Assign backup custodians, confirm the domains and budget, enable Firestore
   protection and schedules, and verify a native backup and independent
   encrypted copy. Rehearse recovery of Auth, images and financial records.
2. Build and validate the `linux/amd64` image, record its digest, prepare Cloud
   Run and Cloudflare, configure the Auth and image allowlists, and isolate
   shared staging. Keep the AI assistant disabled.
3. Apply the missing index and wait for `READY`. Coordinate the rules,
   service, image Worker and UI release in a write-pause window. Verify both
   trusted endpoints and offline reopening from the final origin before
   enabling inventory lots for the pilot clinic.

## Cost and recovery policy

Read-only check, 2026-12-01: `vetcloudpro/(default)` is Firestore Standard in
Singapore (`asia-southeast1`). Cloud Monitoring’s
`firestore.googleapis.com/storage/data_and_index_storage_bytes` reported a
latest daily maximum of **1,296,416 bytes (1.24 MiB)**. Deletion protection and
PITR were off and no native backups or schedules were listed.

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

1. Use the Node version in `.node-version` and `npm ci`. Verify the Cloud Run
   URL from the approved service in `vetcloudpro` and the image origin from
   the approved Cloudflare Worker. Set the following in the build environment:

   | Variable | Value |
   | --- | --- |
   | `VETCLOUD_PRODUCTION_NODE_ORIGIN` | Approved Cloud Run HTTPS origin, with no path or trailing slash. The build derives the public `/inventory-lots` and `/payroll` URLs from this one value. |
   | `VETCLOUD_PRODUCTION_IMAGE_ORIGIN` | Approved image Worker HTTPS origin, with no path or trailing slash. The build sets `NEXT_PUBLIC_IMAGE_WORKER_URL` from this value. |
   | `NEXT_PUBLIC_FIREBASE_STAGING_CONFIG` | Unset, including in production `.env*` files. The production SDK configuration is `vetcloudpro`. |
   | `NEXT_PUBLIC_CSV_IMPORT_RECEIPTS` | Leave off unless receipt history is explicitly approved. |

2. `npm run build:production` produces `out-production/`. Run
   `node --test tests/production-static.browser.test.mjs`. The build enforces
   the production AI lock and clears the assistant-tools URL. Do not publish
   the assistant-tools Worker or provision provider keys. Normal and staging
   builds keep their existing behavior. The production artifact includes the
   anonymous offline shell, its revalidation headers, and `noindex`.
3. Build the existing Node service as a container:
   `docker build --platform linux/amd64 -f deploy/inventory.Dockerfile -t vetcloudpro-inventory:local .`.
   The [Cloud Run manifest](../deploy/cloud-run.inventory.yaml) requires an
   approved image digest and exact frontend origin. Use the dedicated
   `vetcloudpro-inventory` service account with Firestore read/write access
   (`roles/datastore.user`) and `firebaseauth.users.get` for revoked-token
   checks (custom role where supported, otherwise `roles/firebaseauth.viewer`).
   Admin SDK access bypasses Firestore rules and is not clinic-scoped by IAM;
   the service enforces clinic authorization.
   Use attached credentials and platform `PORT`. The HTTPS service accepts
   browser requests at ingress and authorizes Firebase bearer tokens and
   clinic membership in the application. Do not send token or request-body
   contents to logs. Keep Artifact Registry retention for current and known-good
   deployable digests; expire older images under an approved policy.

## Establish recovery before exposing production

- On the existing `(default)` database, enable Firestore deletion protection and
  PITR. Configure native schedules and verify the first backup is `READY` and
  the PITR coverage has begun. For a newly approved setup with no schedules:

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
  export/UID map and, if restoring passwords, the separately escrowed
  [Firebase password hash parameters](https://firebase.google.com/docs/cli/auth).
  Capture Auth settings/templates and reviewed rules and indexes separately.
  Capture the private R2 inventory before reopening writes, then copy all
  listed objects with a bucket-scoped read credential. Preserve **original
  keys**, sizes, SHA-256 hashes and content types, including unreferenced
  objects. Verify the inventory against the copied bytes and make each weekly
  image set self-contained under the same cutoff. Never mirror source deletes
  into backups. Referenced-image tools alone do not cover the bucket.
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

1. After approval, set up the Cloud Run service in `asia-southeast1` from the
   reviewed manifest and immutable image digest. Add the final hostname to
   Firebase Auth authorized domains, and the exact app origin to the image
   Worker allowlist. Keep the R2 binding and signing secret intact. Isolate or
   retire any staging frontend that targets `vetcloudpro`.
2. Apply the reviewed [indexes](../firestore.indexes.json) to `vetcloudpro` and
   wait for all to be ready. Do not mark legacy history ready without a verified
   backfill. In a write-pause window, ensure the service and Worker are ready,
   publish the matching [rules](../firestore.rules), then publish the frontend
   via `wrangler.production.jsonc` and bind the approved custom domain.
   Keep the staging artifact and configuration separate. Ask staff to finish
   pending work and close all app tabs so the new service worker can activate.
3. Verify sign-in/verification/reset links, CORS, images, frontend headers,
   offline reopening and read-only behavior, and both trusted endpoints on
   disposable records. Confirm AI remains off. Activate `inventoryLotsEnabled`
   only after the matching rules and service are verified.
4. Record frontend deployment ID, Cloud Run revision/digest, Worker versions,
   ruleset, indexes and backup timestamp. On regression, pause writes and
   reconcile uncertain operations by their original IDs. Restore compatible
   frontend and Worker versions and route Cloud Run traffic to a compatible
   revision. If prior builds cannot handle posted stock or payroll, keep the
   newer data contract and fix forward. Rollbacks do not revert data; preserve
   verified-email admission rules and never disable protection or revert rules
   just to make an older UI work.

## Restore rehearsal and sign-off

1. Use an empty, isolated destination with no production routing or messaging.
   For localized errors use a reviewed PITR read and targeted repair after
   comparison. A native backup restores to a new database **in the source
   project**; rehearse that path with a fictional backup in a disposable
   project. To exercise cross-project recovery, decrypt the independent copy,
   verify its manifest, upload its intact
   export prefix to a private bucket in the recovery project, and run its
   managed import. Apply and verify rules and indexes independently.
   The app, Node service and image Worker target the default database;
   a named restore is an inspection target, not an app cutover. For an app-level
   independent drill, import into an isolated project’s `(default)` and point
   the UI, Auth, Node and image Worker together at that project and test bucket.
   The existing staging override suppresses app image integration; verify the
   isolated Worker separately or use a reviewed recovery-only build for the full
   app check. A real cutover to a replacement default database needs a separately
   approved target/build or a reviewed, selective repair of the current database.
2. **Authentication:** restore representative fictional owner, editor and viewer
   accounts with original UIDs. Match clinic and user-side membership records,
   verification/disabled states and permissions. Verify sign-in, accepted
   invitation and reset links against controlled mailboxes, including rejection
   of outsiders and revoked users. Treat sessions as requiring reauthentication.
3. **Images:** copy objects to the private recovery bucket under their original
   keys. Compare counts, sizes and SHA-256 for all restored files; open a patient
   record and verify signed URLs resolve for members and new URLs are denied to
   outsiders. Include an unreferenced object and test signed URL expiration.
4. **Financial records:** compare document IDs and types; reconcile charges,
   settlements, reversals, receipts, end-of-day totals, payroll advances,
   payouts, balances, and ledger heads, sequence numbers and hashes. Verify
   inventory lot quantities and linked stock returns, and verify audit head
   continuity. Rehearse one retry with the original operation ID and confirm no
   duplicate payment, payout or stock movement.
5. Record measured recovery time, data-loss window, export and restore costs,
   and all discrepancies. Leave production untouched during the drill.
   During a real incident, pause both direct client writes and privileged
   service writes; retain the incident database, reconcile post-cutoff changes,
   and reopen only after checks and separate approval.
