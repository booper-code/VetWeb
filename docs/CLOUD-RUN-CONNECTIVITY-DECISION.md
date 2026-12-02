# Cloud Run production connectivity decision

**Status:** proposed 2026-12-02 from `5b0bacd`. No production IAM, service or
deployment change has been made. This record recommends a direction; it is not
an execution authorization.

**Scope:** the two browser-to-Cloud Run routes used by the pilot:
`POST /inventory-lots` and `POST /payroll`. All other clinic data is read and
written directly against Firestore under the deployed rules. This decision does
not change Firebase Auth, Firestore rules, the image Worker, recovery or the
pilot frontend.

The existing infrastructure state is recorded in
[Production pilot cutover](PRODUCTION-CUTOVER.md) and
[Production deployment](PRODUCTION-DEPLOYMENT.md); this record does not repeat
that investigation.

## Evidence inspected

- `server/inventory-lot-service.ts` — exact-origin CORS, 64 KB body bound,
  `auth.verifyIdToken(token, true)` and generic 401 responses.
- `server/inventory-lot-transactions.ts`, `server/payroll-transactions.ts`,
  `lib/billing.ts`, `lib/consultations.ts` — membership and role checks run
  inside the same Firestore transaction as the writes. The service account uses
  the Admin SDK and therefore bypasses Firestore rules.
- `lib/inventory-lot-client.ts`, `lib/payroll.ts`, `scripts/build-static.mjs` —
  the browser sends a Firebase ID token in `Authorization: Bearer`; the build
  bakes the Cloud Run origin into `NEXT_PUBLIC_INVENTORY_LOT_ENDPOINT` and
  `NEXT_PUBLIC_PAYROLL_ENDPOINT`.
- `wrangler.production.jsonc` — the pilot Worker is an assets-only static
  Worker. There is no inventory proxy route or script.
- Isolated staging deployment, observed 2026-12-02:
  `https://vetcloudpro-staging-6f819b--phase3-rehearsal-nt9wadp2.web.app` is
  built against
  `https://vetcloudpro-inventory-lucrnelwla-as.a.run.app/{inventory-lots,payroll}`.
  A no-token POST returns **401** from the application (not a Cloud Run IAM
  **403**); OPTIONS returns **204** with
  `Access-Control-Allow-Origin` equal to the preview origin. The repository does
  not contain the authorized-call log; the cutover checklist records that the
  owning session reported the isolated inventory and payroll authorization
  rehearsals passed and that its evidence bundle must be attached.
- `tests/inventory-lot-service.test.mjs` and `tests/firestore.rules.test.mjs` —
  outsider tokens are rejected for inventory and payroll operations; retries are
  idempotent; direct client stock writes are denied.

## What is actually deployed

| Item | State |
| --- | --- |
| Production service | `vetcloudpro-inventory`, revision `00001-khl`, `asia-southeast1`, IAM **Require authentication** |
| Production unauthenticated request | Cloud Run **403** before the application runs |
| Production app origin | `INVENTORY_LOT_APP_ORIGIN=https://app.example.invalid` (placeholder) |
| Isolated staging service | Public at `https://vetcloudpro-inventory-lucrnelwla-as.a.run.app`; application returns **401** without a Firebase token |
| Repository proxy | None; `wrangler.production.jsonc` has only static assets |
| Service auth code | Firebase ID token, signature/issuer/audience/expiry verified, revocation checked on every request |
| Clinic boundary | Transactional `clinics/{clinicId}` + `members/{uid}` role check; no read endpoint that enumerates clinics |

The isolated staging endpoint is public. That is acceptable only because it is
an isolated fictional-data rehearsal. Retire it or restore IAM after the
rehearsal; do not reuse its service account for production.

## Candidate architectures

### C. Public Cloud Run with application-level Firebase authentication

```text
Browser (pilot origin)
  └─ POST https://vetcloudpro-inventory-2281264630.asia-southeast1.run.app/{inventory-lots,payroll}
       Authorization: Bearer <Firebase ID token>
       Origin: https://vetcloudpro-pilot.jmferrari16.workers.dev
  └─ Cloud Run IAM: allUsers may invoke
       └─ Service: verify Firebase token (revoked check) → open Firestore transaction
            → verify clinic membership + role → commit
```

This is the shape already used by the isolated staging build and by the local
and hosted rehearsals. The service's Firebase check becomes the access-control
boundary; Cloud Run IAM no longer gates the network.

### A. Private Cloud Run IAM with a trusted proxy

```text
Browser (pilot origin)
  └─ POST https://vetcloudpro-pilot.jmferrari16.workers.dev/{inventory-lots,payroll}
       Authorization: Bearer <Firebase ID token>
  └─ Cloudflare Worker
       - verifies the Firebase token (recommended) or at least rate-limits the caller
       - obtains a Google OAuth credential for a proxy service account with run.invoker
       - forwards Authorization: Bearer <Firebase token>
                 X-Serverless-Authorization: Bearer <Google credential>
  └─ Cloud Run IAM: only the proxy service account may invoke
       └─ Service: verify Firebase token (revoked check) → clinic transaction
```

The proxy's Google credential proves only that the request came through the
proxy service account. It is not user authentication. The service's Firebase
check and clinic membership check must remain in place. A managed variant is a
Google Cloud API Gateway with a Firebase JWT security definition and a service
account backend; it avoids putting a service-account key in Cloudflare but adds
a gateway, API config and metered gateway cost, and its backend-auth header
behavior must be verified because the service expects the Firebase token in
`Authorization`.

## Comparison

| Dimension | C. Public Cloud Run + Firebase auth | A. Private IAM + trusted proxy |
| --- | --- | --- |
| **Authentication** | Firebase ID token verified by the Admin SDK: signature, issuer, audience, expiry. The token is the only user credential. | Same Firebase token at the service. The proxy's Google credential authenticates the proxy, not the user. If the proxy also verifies Firebase tokens, that is a second check of the same fact, not a second authorization boundary. |
| **Revoked/disabled tokens** | `verifyIdToken(token, true)` checks revocation and disabled state on every request; failures are generic 401. Depends on the service account having `firebaseauth.users.get`; a missing permission fails closed for everyone. | The service still performs the same check. The proxy's edge verification, if any, does not replace it and must not cache beyond the token expiry. No security improvement, one more place to get caching wrong. |
| **Clinic isolation** | Unchanged. `clinicId` comes from the body, but every transaction reads `clinics/{clinicId}` and `members/{uid}`; inventory also requires `inventoryLotsEnabled`. Billing and visit paths call the same `trusted.authorize`. Cross-clinic calls fail before writes. | Unchanged. The proxy must not bypass or pre-authorize clinic access; the service remains the boundary. A proxy that trusts a client-supplied clinic ID without the service check would be a regression. |
| **Abuse exposure** | The `run.app` URL is reachable by anyone. Invalid tokens and non-members are rejected, but unauthenticated traffic can consume CPU, request quota and logs. Cloud Run has no built-in rate limiting; `maxScale=1`, concurrency 8, 30 s timeout and the 64 KB body bound limit blast radius but do not prevent a flood. | The public entry point is Cloudflare, which can apply DDoS protection and plan-dependent rate limiting; Cloud Run stays private. But the Worker is a new public component holding a long-lived Google credential. If it does not verify Firebase tokens, it is an open gateway to the service's 401 path; if it does, that is more code and key material. Data-access risk is not lower than C. |
| **Operational complexity** | One service, one origin env update, one IAM binding. No new deployable, no new secret, no key rotation. Rollback is one IAM command. Matches the rehearsed deployment. | New Worker script and route (the current production Worker is assets-only), new proxy service account, service-account key or token-minting path, token cache, header handling, CORS at two layers, edge rate limiting, tests, two deploy targets, key rotation and a second on-call surface. No rehearsal exists. |
| **Recurring cost** | Cloud Run request-based, min 0 / max 1; at pilot volume it is likely within the existing free-tier/usage envelope. No new fixed charge. Abuse can add requests, logs and CPU; use a budget alert. | Cloud Run cost is unchanged. Cloudflare Workers is $0 within free limits or about $5/month for Workers Paid; egress and operator time are additional. A managed API Gateway adds a metered per-million-call charge; an external load balancer + Cloud Armor adds a fixed monthly charge. |
| **Evidence** | The isolated staging build is live in this shape; no-token 401 and exact-origin 204 were observed. Authorized rehearsal is reported passed; its evidence bundle still needs attaching. | No implementation, test, deployment or evidence in this repository. The design would have to be built and rehearsed first. |
| **Smallest change** | Yes. One env update plus one service-scoped IAM binding; no code change. | No. It is a new component and a new credential lifecycle. |

## Security analysis

### What is and is not the boundary

The boundary is the Firebase ID token plus the transactional clinic membership
check. CORS is not an authorization boundary: the service accepts requests with
no `Origin` header, as any non-browser client can send. Exact-origin CORS only
stops a browser page from reading responses from another origin. That is
acceptable because the token is required and the service account's Admin SDK
access is constrained by the code's clinic checks.

The service account is powerful: it can read and write all Firestore data in the
project and bypasses rules. The public endpoint therefore raises the value of
input validation and code review. The current code validates path segments,
caps the body, checks `draft.staffUid === uid`, and keeps every mutation in a
transaction with `authorize`. The tests exercise outsider inventory and payroll
calls, concurrent retries, and direct client stock-write denial. Keep that
service account least-privilege (`roles/datastore.user` and only
`firebaseauth.users.get`, not project editor/owner) and never attach a key.

### Revocation is the main auth-specific gate

`verifyIdToken(token, true)` is the right call, but it makes a live user lookup.
If the production service account lacks `firebaseauth.users.get`, every request
fails with 401 and the cause is swallowed by the generic catch. A successful
authorized call is the practical proof that the permission works. A revoked or
disabled disposable account should also be tested. Do this before exposing the
service, not after.

### Public exposure is an availability and cost risk, not primarily a data risk

An unauthenticated caller cannot read clinic data or write without a valid
token and membership. They can:

- force token-verification attempts and 401 responses;
- force Firestore reads of `clinics/{clinicId}` and `members/{uid}` for guessed
  clinic IDs;
- saturate the single instance so legitimate inventory/payroll calls time out;
- generate request and log charges.

For a single-clinic pilot, with `maxScale=1`, a 64 KB body cap, a 30 s timeout
and monitoring, this is a bounded risk. The kill switch is clean: removing the
`allUsers` binding makes Cloud Run return 403 again, while the rest of the clinic
app continues to work against Firestore. If the pilot sees abuse or a cost
spike, add an edge proxy or Cloud Armor then, with evidence.

### The role migration is a prerequisite, not a connectivity detail

The service bypasses Firestore rules and uses its own role list:
`owner`, `member`, `editor`, `viewer`. Current source treats all four as
writable; the deployed rules are older. The spec says existing Viewers become
writable Members and pending Viewer invitations must be reissued as Member
invitations. Do not expose the service before that role model is approved and
the rules/Worker/app rollout in the cutover checklist is coordinated. Otherwise
the public service can grant writes that the live rules and UI may still present
as read-only.

## Recommendation

**Adopt Option C for the pilot: public Cloud Run ingress plus the existing
application-level Firebase authentication, with an explicit approval that
supersedes the current "do not expose Cloud Run publicly" guardrail.**

Why this is the smallest secure architecture:

1. The application already implements the real security boundary: verified
   Firebase token, revocation check, transactional clinic membership, idempotent
   writes. The isolated staging deployment proves the shape works; the production
   service runs the same application under review, subject to the image-digest
   gate below.
2. The proxy would not improve data authorization. It would only move the public
   entry point to Cloudflare and add a long-lived Google credential, new code,
   a token cache and key rotation. That is more moving parts for the same
   clinic-level decision.
3. The direct option has a one-command kill switch and no secret to leak. Its
   residual risk (abuse/DoS/cost) is observable and bounded for a pilot; a proxy
   can be added later if the evidence justifies it.
4. There is no proxy implementation or rehearsal, and the pilot cutover is
   already blocked on other gates. Building and rehearsing a proxy now would add
   schedule and security risk, not reduce it.

**Conditions before the first production change:**

- Written approval records the guardrail exception, the service, the two routes,
  the review date and the rollback owner.
- The live image digest is confirmed to be the reviewed build. If it cannot be
  confirmed, do not expose it; a separately approved rebuild is required.
- The dedicated `vetcloudpro-inventory` service account is confirmed, with
  `roles/datastore.user` and `firebaseauth.users.get` (custom role preferred,
  otherwise `roles/firebaseauth.viewer`). No editor/owner, no key.
- The rules/Worker/role migration is approved and coordinated first.
- The production origin is updated to the pilot origin before public access.
- A disposable authorized call succeeds, a no-token call returns 401, OPTIONS
  returns the exact origin, a revoked/disabled account returns 401, and a
  cross-clinic member is denied.
- Monitoring, a budget alert and the rollback procedure are in place.

**When to revisit Option A:** an organization policy forbids `allUsers`; an abuse
or cost incident occurs; a requirement for private ingress or per-user edge rate
limiting appears; or the system moves beyond a single-clinic pilot. At that
point, evaluate a managed API Gateway with Firebase JWT auth before a custom
Worker holding a service-account key, and treat it as a separate project with
its own design, tests and rollback. Verify how the gateway forwards the original
Firebase `Authorization` header, because the service verifies that header, not
the gateway's Google credential.

**Not shortlisted:** IAP/Google identity (Option B) requires a redirect/cookie or
Google-identity auth redesign and does not accept the current Firebase bearer
flow. A custom Cloudflare Worker with a service-account key is the largest new
credential and code surface; it is not a cutover step. An external load balancer
plus Cloud Armor adds fixed infrastructure and cost.

## Exact implementation and cutover — Option C

Do not run these commands until the approval gate above is recorded. Keep the
existing revision's image; this cutover updates only the origin env and the
service-scoped IAM binding. Do **not** run
`gcloud run services replace deploy/cloud-run.inventory.yaml`: that template
contains `REPLACE_WITH_APPROVED_IMAGE_DIGEST` and would attempt to replace the
service.

### 1. Freeze the baseline

```sh
gcloud run services describe vetcloudpro-inventory \
  --project=vetcloudpro --region=asia-southeast1 \
  --format='yaml(status.latestReadyRevisionName,status.traffic,spec.template.spec.serviceAccountName,spec.template.spec.containers[0].image,spec.template.spec.containers[0].env)'

gcloud run services get-iam-policy vetcloudpro-inventory \
  --project=vetcloudpro --region=asia-southeast1
```

Record the full image digest, revision name, service account, env and IAM
policy. Confirm the service account is
`vetcloudpro-inventory@vetcloudpro.iam.gserviceaccount.com` (or the approved
dedicated account), not the default compute account. If the digest cannot be
matched to the reviewed source, stop.

### 2. Confirm the token-revocation permission

```sh
gcloud projects get-iam-policy vetcloudpro \
  --flatten='bindings[].members' \
  --filter='bindings.members:serviceAccount:vetcloudpro-inventory@vetcloudpro.iam.gserviceaccount.com' \
  --format='value(bindings.role)'
```

Expect `roles/datastore.user` and either a custom role containing
`firebaseauth.users.get` or `roles/firebaseauth.viewer`. Prefer a custom role:

```sh
gcloud iam roles create vetcloudproInventoryAuthCheck \
  --project=vetcloudpro \
  --title='Inventory auth check' \
  --permissions=firebaseauth.users.get

gcloud projects add-iam-policy-binding vetcloudpro \
  --member='serviceAccount:vetcloudpro-inventory@vetcloudpro.iam.gserviceaccount.com' \
  --role='projects/vetcloudpro/roles/vetcloudproInventoryAuthCheck'
```

If custom roles are unavailable, the approved fallback is
`roles/firebaseauth.viewer`. Do not grant editor/owner. This is a separate IAM
change and needs its own approval.

### 3. Update the origin while IAM is still on

```sh
gcloud run services update vetcloudpro-inventory \
  --project=vetcloudpro --region=asia-southeast1 \
  --update-env-vars='INVENTORY_LOT_APP_ORIGIN=https://vetcloudpro-pilot.jmferrari16.workers.dev'
```

Use `--update-env-vars`, not `--set-env-vars`, so other variables remain. This
creates a new revision from the existing image. Wait for it to be ready and
confirm it has 100% traffic:

```sh
gcloud run services describe vetcloudpro-inventory \
  --project=vetcloudpro --region=asia-southeast1 \
  --format='value(status.latestReadyRevisionName)'
```

Unauthenticated requests should still be **403** at this point, because IAM is
still required.

### 4. Make the application endpoint reachable

```sh
gcloud run services add-iam-policy-binding vetcloudpro-inventory \
  --project=vetcloudpro --region=asia-southeast1 \
  --member='allUsers' --role='roles/run.invoker'
```

This is service-scoped. Do not grant `allUsers` at project level and do not add
the `run.googleapis.com/invoker-iam-disabled` annotation. If an organization
policy rejects `allUsers`, stop and use the private-IAM alternative; do not work
around it by disabling IAM.

### 5. Verify before building the frontend

```sh
SERVICE=https://vetcloudpro-inventory-2281264630.asia-southeast1.run.app
PILOT=https://vetcloudpro-pilot.jmferrari16.workers.dev

# No token: the application should answer 401, not Cloud Run 403.
curl -sS -o /dev/null -w '%{http_code}\n' -X POST \
  -H 'Content-Type: application/json' --data '{}' \
  "$SERVICE/inventory-lots"
# Expected: 401

# Exact-origin preflight: 204 plus the exact allow-origin, not a wildcard.
curl -sS -D - -o /dev/null -X OPTIONS \
  -H "Origin: $PILOT" \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: authorization,content-type' \
  "$SERVICE/inventory-lots"
# Expected: 204, Access-Control-Allow-Origin: $PILOT, Vary: Origin

# A different origin must not receive an allow-origin header.
curl -sS -D - -o /dev/null -X OPTIONS \
  -H 'Origin: https://example.invalid' \
  -H 'Access-Control-Request-Method: POST' \
  "$SERVICE/inventory-lots"
# Expected: no Access-Control-Allow-Origin

# Invalid token: generic 401.
curl -sS -o /dev/null -w '%{http_code}\n' -X POST \
  -H 'Authorization: Bearer invalid' -H 'Content-Type: application/json' --data '{}' \
  "$SERVICE/inventory-lots"
# Expected: 401
```

Do not use `gcloud auth print-identity-token` here; that is a Google token, not
a Firebase ID token, and the application will correctly return 401. For the
authorized check, use the pilot app with a fictional Owner/Member, or a
short-lived Firebase ID token obtained from a test sign-in. Keep tokens out of
shell history, logs and screenshots.

Required authorized evidence:

- one confirmed stock receipt/dispense through `/inventory-lots`;
- one confirmed payroll entry through `/payroll`;
- a revoked/disabled disposable account returns 401;
- a signed-in non-member of the clinic is denied and no record changes;
- the response contains no wildcard CORS header.

### 6. Build and deploy the pilot frontend

The production build already derives both endpoints from the Cloud Run origin:

```sh
export VETCLOUD_PRODUCTION_NODE_ORIGIN="$SERVICE"
export VETCLOUD_PRODUCTION_IMAGE_ORIGIN=https://vetcloudpro-images.jmferrari16.workers.dev
unset NEXT_PUBLIC_FIREBASE_STAGING_CONFIG

npm run build:production
npm run test:production
node --test tests/production-static.browser.test.mjs
```

Deploy the `out-production` artifact with `wrangler.production.jsonc`, then add
the pilot origin to Firebase Auth authorized domains and the image Worker
allowlist as the existing cutover checklist requires. Do not add a proxy route;
the browser calls Cloud Run directly.

### 7. Monitor and review

- Alert on a 401 spike (possible abuse or a broken revocation permission), 5xx,
  latency and instance count.
- Set a billing budget alert. `maxScale=1` and concurrency 8 are not a rate
  limit and do not cap spend.
- Record the deployment ID, Cloud Run revision/digest, origin env, IAM policy,
  authorized/401/OPTIONS evidence and the monitoring links.
- Review after 30 days or after the first 100 pilot inventory/payroll
  operations: abuse logs, 401/5xx rates, latency and cost. Decide whether to
  keep direct access or invest in edge protection.

### 8. Rollback

Immediate kill switch (the app keeps working except inventory/payroll):

```sh
gcloud run services remove-iam-policy-binding vetcloudpro-inventory \
  --project=vetcloudpro --region=asia-southeast1 \
  --member='allUsers' --role='roles/run.invoker'
```

If the origin update caused the regression, route traffic to the recorded
previous revision:

```sh
gcloud run services update-traffic vetcloudpro-inventory \
  --project=vetcloudpro --region=asia-southeast1 \
  --to-revisions=REVISION_NAME=100
```

Do not restore the placeholder origin, loosen CORS to a wildcard, disable
Firebase verification, or revert the role/rules model to make an older UI work.
Rollbacks do not revert clinic data; reconcile uncertain operations by their
original IDs.

## If private Cloud Run IAM is mandatory — Option A

Treat this as a separate project, not a cutover step. The minimum shape is:

1. Create a dedicated `vetcloudpro-inventory-proxy` service account. Grant it
   `roles/run.invoker` on the Cloud Run service only, and
   `roles/iam.serviceAccountTokenCreator` on itself only if it mints ID tokens.
2. Add a Worker script (the production Worker is currently assets-only) with
   routes for `/inventory-lots` and `/payroll`. It must:
   - enforce the exact pilot origin and the 64 KB body cap;
   - verify the Firebase ID token against Google's JWKS, or explicitly accept
     that it is only a rate-limiting gateway and leave user auth to the service;
   - mint/cache a Google ID token with audience equal to the Cloud Run URL;
   - overwrite, never trust, incoming `Authorization` and
     `X-Serverless-Authorization`;
   - forward the Firebase token in `Authorization` and the Google credential in
     `X-Serverless-Authorization`;
   - apply edge rate limiting and log no tokens or bodies.
3. Store the service-account key as a Worker secret and document rotation. This
   is a long-lived credential; a managed API Gateway with Firebase JWT security
   avoids putting it in Cloudflare and is the preferred private variant.
4. Build the frontend with `VETCLOUD_PRODUCTION_NODE_ORIGIN` set to the Worker
   origin, because the browser now calls the Worker, not Cloud Run.
5. Rehearse in isolated staging: 401/403/200, exact-origin preflight, expired
   token, revoked token, key rotation, token-cache expiry, body limit, timeout,
   Worker outage and rollback to the previous Worker version.
6. Keep the Cloud Run service private; do not add `allUsers`. The service's
   Firebase and clinic checks remain mandatory.

Why this is not recommended now: it adds a public proxy, a long-lived Google
credential, new code and a second deploy target for no improvement in clinic
authorization. It has no rehearsal or evidence in this repository, and a proxy
outage takes inventory and payroll down.

## Decision record

| Item | Value |
| --- | --- |
| Recommended | C. Public Cloud Run + application-level Firebase auth |
| Approval status | Pending explicit guardrail exception |
| Production change made | None |
| Reviewer/owner | Cloud/backend owner |
| Review date | 30 days after pilot start or first 100 inventory/payroll operations |
| Rollback | Remove `allUsers` `roles/run.invoker`; route traffic to the recorded revision |
| Evidence to attach | Baseline digest/revision/IAM, origin update, 401/204/200, revoked-token test, cross-clinic denial, monitoring and cost |

## Sign-off

| Gate | Owner | Evidence | Date |
| --- | --- | --- | --- |
| Guardrail exception approved | Release owner | Written approval naming the service and two routes | |
| Live image matches reviewed source | Backend owner | Full digest and build record | |
| Service account least privilege | Cloud owner | IAM policy; `firebaseauth.users.get` proved by an authorized call | |
| Role/rules migration approved | Data/backend owner | Ruleset ID and reissued invitations | |
| Connectivity verified | Cloud/backend owner | 401, 204 exact origin, authorized 200, revoked 401, cross-clinic denial | |
| Monitoring and budget | Operations | Alert policy and budget links | |
