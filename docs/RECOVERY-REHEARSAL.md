# Independent backup and restore rehearsal — 2026-12-02

**Local and hosted fictional restores passed for the checks below. Production
recovery sign-off is open.**
The drill used Firebase CLI 15.36.0 and fresh loopback Firestore and Auth
emulators (`demo-vetcloud-recovery`), plus separate local directories for source
and restored image objects. Production access was read-only and limited to
Firestore database and backup metadata. No clinic data, production Auth export,
or production R2 objects were used.

## Production read-only check

`vetcloudpro/(default)` is Firestore Standard in `asia-southeast1`. Database
metadata showed deletion protection and PITR enabled, with a configured
seven-day retention period. The earliest readable version reported at the
check was `2026-12-02T00:02:00Z`; the full seven-day window had not filled.
The schedules created on December 2 retain daily backups for **14 days** and
Sunday backups for **56 days**. Both regional backup listings returned zero
backups and no unreachable locations. The first `READY` backup and its contents
remain unverified. No independent production set or custody record was
available for verification. This updates the prior state in the
[deployment handoff](PRODUCTION-DEPLOYMENT.md).

**Hosted rehearsal follow-up (December 2, 05:14 UTC):** one read-only
Singapore listing returned zero backups and no unreachable locations.
The first `READY` native backup remains an external blocker; no waiting or
polling was done for this check.

## Local results

| Check | Observed result |
| --- | --- |
| Independent copy and integrity | Captured typed Firestore and Auth emulator exports with writes frozen, plus image inventory/bytes and the checked-in rules/indexes. Two AES-256-GCM ciphertext copies of **89,116 bytes** had matching SHA-256 hashes. Opened the second using a separately stored fixture key, rejected a one-byte ciphertext change, and matched SHA-256 and lengths for all **12** manifest-listed files. Copies were on one workstation; separate custodians, media and locations were not tested. |
| Firestore | Fresh emulator processes restored **22 documents across 16 collection paths** from the decrypted snapshot. Exact paths and fixture field values matched, including a microsecond timestamp, bytes, a document reference, linked visit/appointment, inventory lot and receipt, and billing/payroll/audit examples. The patient balance and ledger/head fixture values survived; this was field comparison, without executing or replaying real financial workflows or recomputing audit hashes. A patient written in a separate source session after cutoff was absent from the restore. |
| Auth | Restored all **6** fictional UIDs with expected verified and disabled flags. Owner, editor and viewer could sign in with their original fixture password and read the restored patient and their own membership index. Signed-out, outsider and removed-member reads were denied; disabled sign-in was rejected. These are read and admission checks; the repository rules currently include `viewer` in the shared edit-role helper, so do not infer a read-only role from its name. |
| Image storage | Restored **3 objects (204 bytes)** to an empty directory at their original keys, including one deliberate orphan. Both patient fixture references resolved to matching keys; destination reads matched source lengths and SHA-256. Content types were carried in the inventory; no hosted R2 metadata or delivery was exercised. |
| Supplemental tests | `npm run test:backup`: **18 passed, 2 skipped** on Windows (POSIX permissions and file symlink creation). `node --test tests/image-service.test.mjs tests/image-service-hardening.test.mjs`: **5 passed**, including mocked Worker membership checks and signed URL expiry. These are separate from the restore. The [prior hosted single-image test](IMAGE-BACKUP.md#restore-rehearsal) used a new test key and does not establish original-key bucket recovery. |

The fixture cutoff was **05:04:54 UTC**; the post-cutoff write was confirmed at
**05:05:55 UTC** and was not recovered. From decryption through import, readback
and shutdown, the successful run took **15.16 seconds** (66 ms for decryption,
unpacking and manifest verification). That excludes backup creation, cloud
transfer, operator mobilization, index builds and app cutover. The first
verification attempt stopped on HTTP 405 from the Auth listing route in the
temporary harness; the rerun used the emulator's `accounts:batchGet` route and
completed. The drill incurred **$0 in cloud recovery charges**. It does not
measure production recovery time or actual data loss.

## Hosted results

The source was a dedicated, initially empty named database in the existing
isolated Firebase staging project (`vetcloudpro-staging-6f819b`); its staging
`(default)` database was not used for the export. The destination was the empty
`(default)` database in the temporary `vetcloud-recovery-261202` project.
Private Singapore GCS buckets staged the managed export and import. A separate
private R2 bucket and temporary deployment of the repository’s image Worker
targeted the recovery project. All records and images were fictional.

| Check | Observed result |
| --- | --- |
| Cross-project Firestore | **Passed.** Managed export completed in **41.737 s** and managed import in **0.645 s**, from Google’s operation timestamps. Copied **3 artifacts / 3,910 bytes**, including the overall metadata and shard, through the workstation and verified SHA-256 on destination GCS readback. All **14 documents** matched known paths and typed values, including timestamp precision and bytes. Rules were deployed separately, all six composite indexes reached `READY`, and the indexed consultation history query returned the restored visit. These timings exclude provisioning, transfer, verification and cutover. |
| Auth password recovery | **Passed for a synthetic password import.** Imported one generated `STANDARD_SCRYPT` hash and the original fixture UID into hosted Firebase Auth. The original password signed in under that UID, which matched the restored clinic membership and authorized image access. Production Firebase `SCRYPT` escrow/export, email reset delivery, MFA and provider migration were outside this check. |
| Private R2 image restoration and delivery | **Passed.** Put and read back three 664-byte JPEG objects under their original keys, including the orphan; their SHA-256 matched. R2’s development public URL was disabled and no custom domain was connected. Two restored patient references received signed URLs from the recovery Worker; both served matching bytes and `image/jpeg`. Unsigned access and an authenticated outsider’s signing request were denied. Actual hosted URL expiry was not timed; the local Worker suite exercised expiry. |
| Financial reconciliation | **Passed for fixture ledgers.** The repository’s billing reconciler replayed a charge, a payment, its reversal and a replacement payment. Four entries yielded the expected **PHP 20.00** balance and matched the restored patient state. A create-only retry against the same receipt document ID returned `ALREADY_EXISTS` and left the ledger unchanged. The two restored fictional payroll rows reconciled to **PHP 40.00** and sequence **2** against the fixture head. This did not exercise application command replay, receipt rendering, payroll hashes, audit continuity or stock-return workflows. |

Hosted Firestore transfer at list price was about **$0.000021** for 14 export
reads and 14 import writes. With the additional fixture reads/writes, short-lived
GCS storage and operations, the expected incremental cost is **under $0.01**
assuming available R2/Workers and Auth allowances. No plan upgrade or new paid
subscription was used. This is an estimate; a settled billing total was not
available during the drill.

After verification, both drill databases, both GCS buckets, the R2 bucket,
the recovery Worker and both fixture Auth accounts were removed. The recovery
Firebase project remains registered with billing disconnected and its web
app registration retained. Production was accessed only for the read-only
backup listing; no clinic records were sent to an AI provider.

## Operator runbook

1. **Triage and choose the recovery point.** Assign an incident lead and a
   backup custodian. Record the incident time, last known-good UTC cutoff, and
   affected services. For a real incident, pause clinic writes, privileged
   service writes, Auth roster changes and image mutations; preserve the incident
   state and pending operation IDs for reconciliation. For a small Firestore-only
   incident, compare affected records against PITR inside the current
   `earliestVersionTime` window, then review a targeted repair separately. For a
   larger Firestore-only loss, a [native backup](https://docs.cloud.google.com/firestore/native/docs/backups)
   restores into a new database in the source project; it does not carry rules,
   TTL policies, Auth or images. Use the independent set for loss of project
   access or when Firestore, Auth and images need a common cutoff. A weekly set
   means up to about seven days of data loss if every copy succeeds; missed
   copies extend that window. Native schedules and PITR shorten it for
   Firestore only.
2. **Capture and release a weekly independent set.** Follow the
    [production recovery procedure](PRODUCTION-DEPLOYMENT.md#recovery-reference-execution-owned-by-session-2).
   Freeze changes across the three systems; pick a whole-minute PITR UTC
   timestamp during that freeze and wait until it is readable. Keep the freeze
   until Auth and the bucket inventory/bytes are captured, unless the inventory
   pins immutable objects the operator can still read after reopening writes.
   Export all Firestore collections and preserve the complete returned folder
   with `.overall_export_metadata` and every shard. Record the operation ID,
   cutoff, expected collection/UID/object counts and configuration versions.
    Use the [full-bucket R2 tool](R2-BUCKET-BACKUP.md) to capture and verify
    every private image object, including orphans, with key, length, content
    type and SHA-256. Keep rules, indexes, TTL settings if used, app and
    service versions, and Auth/Worker recovery configuration with the set.
   Encrypt before copying to two offline locations, escrow the key separately,
   and verify both ciphertext hashes and a decryption/readback from offline
   media. Retain eight weekly sets; alert on late or incomplete copies. Escalate
   a missing component or failed verification rather than marking the set usable.
3. **Verify and import into an empty destination.** For a hosted drill use a
   dedicated empty fictional source database, an allowlisted recovery project,
   private GCS/R2 buckets and restricted identities, with fictional records
   and external messaging off
   or directed only to controlled mailboxes. Keep production out of the drill
   configuration. Verify the decrypting key is available without source-project
   access, then verify the decrypted file inventory, hashes and lengths before
   any upload. Preserve the exact export directory and basename in a private,
   compatible-location GCS bucket; confirm the destination Firestore service
   agent can read it. A bucket in each project lets the operator verify file
   hashes across the transfer without granting one project's service agent
   access to the other project's bucket. Managed import can overwrite matching
   IDs and leave unrelated documents in place; stop if the destination isn't empty. For the
   app drill, target the recovery project's `(default)` database and use the
   matching rules and indexes, waiting for index readiness before app checks.
   A named native restore is for inspection unless the app and services are
   explicitly rebuilt or reconfigured for it.

   ```sh
   gcloud firestore import "gs://$RECOVERY_BUCKET/$EXPORT_PREFIX" \
     --project="$RECOVERY_PROJECT" --database='(default)'
   ```

   Confirm successful operation status and compare counts, IDs, types and
   links against the manifest. After a failed or interrupted import, inspect the
   operation and use a fresh empty target for the next attempt.
4. **Restore identity and images.** Import accounts with their original UIDs
   using the [Firebase Auth migration procedure](https://firebase.google.com/docs/cli/auth)
   and verify the UID-to-membership joins, roles, disabled/verified flags and
   claims. Restore provider settings, templates and permitted domains from
   reviewed configuration. Check password-hash coverage before relying on
   password migration: hashes can be redacted by permissions or be absent for
   some algorithms. Use separately escrowed source SCRYPT parameters through an
   approved secret-handling workflow; otherwise use controlled password resets.
   Require fresh sessions and plan for MFA re-enrollment where applicable. In
   the private target R2 bucket, upload and read back every listed object under
   its original key with its content type. Compare the destination inventory,
   byte counts and SHA-256; reconcile every patient reference and account for
   orphan objects. Generate fresh signed URLs from the target Worker and test
   expiry, membership and outsider denial. The referenced-image rehearsal tool
   generates new keys; use an original-key bucket restore for this path.
5. **Reconcile and sign off.** Test sign-in, invitations and reset links;
   exercise the app, Node service and image Worker pointed at the same isolated
   target. Reconcile charges, settlements, reversals, receipts, payroll,
   inventory and audit continuity. Replay one already-applied operation ID and
   check that no payment, payout or stock movement is duplicated. Record elapsed
   time, cutoff, discrepancies, remaining gaps and billing. In a live incident
   reconcile post-cutoff changes against retained evidence; keep writes paused
   until the incident lead approves a separate cutover. Expire temporary copies
   and credentials under the retention policy.

## Cost and open gates

USD estimates; the production size baseline is **1.24 MiB** from December 1.
Neither production document counts nor the production Auth/R2 footprint were
measured in the drill.

| Item | Estimate and basis |
| --- | --- |
| Firestore protection and native restore | At baseline size, ~**$0.0012/month** for 22 snapshots at steady state and one database-size equivalent of PITR; actual PITR depends on writes. A native restore at `$0.246/GiB` is ~**$0.00030** plus restored database usage. |
| Independent Firestore transfer | One read per exported document and one write per imported document. At [Singapore list rates](https://cloud.google.com/skus?currency=USD&filter=Cloud%20Firestore%20Singapore), 10,000 documents cost ~**$0.016/month** for weekly export reads and **$0.011 per managed import** for writes. Add GCS staging, operations, download egress, restored storage and validation reads. |
| Authentication | An email/password pilot is estimated at **$0** in [Identity Platform](https://cloud.google.com/identity-platform/pricing) Tier 1 MAU charges within its free allowance if applicable. SMS/MFA, federated providers and mail delivery have separate pricing or quotas. Confirm the actual plan and usage before hosted testing. |
| Images and offline copies | [R2 Standard](https://developers.cloudflare.com/r2/pricing/) can be **$0** within shared allowances (10 GB-month, 1M Class A and 10M Class B monthly). Beyond that, `$0.015/GB-month`, `$4.50/M` Class A (list/upload), `$0.36/M` Class B (get/head); direct egress is free. Reprice from measured object counts and bytes. Reusing offline media adds no storage subscription; media, custody and operator time are separate. |

Production sign-off still requires the first `READY` native backup, a
verified independent production set and offline custody check, and evidence
of native/PITR recovery on fictional hosted data. For the production recovery
configuration, confirm the actual Auth escrow or reset path and provider/MFA
behavior, signed URL expiry and app/service integration, and end-to-end
financial, audit and stock reconciliation with application command replay.
Measure the full recovery workflow at representative volume before assigning
a production recovery-time objective.
