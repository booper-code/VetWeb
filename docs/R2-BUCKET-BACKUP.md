# Full-bucket R2 backup

`scripts/backup-r2-bucket.mjs` is a full-bucket copy through the R2 S3-compatible
API. It is separate from the referenced-image tools: it lists every object,
including unreferenced and orphaned objects, and does not need a clinic JSON
export or an app-issued Firebase token.

**Scope:** object bytes and metadata only. It does not encrypt, restore patient
records, or provide a Firestore/Auth point-in-time snapshot. Pair it with the
existing Firestore and Auth recovery steps and the approved `age`/GPG custody
procedure.

## Prerequisites

- Node 24 and `npm ci` (the S3 client is a development dependency).
- A private R2 bucket and its S3 endpoint, for example
  `https://<account-id>.r2.cloudflarestorage.com`.
- A read-only R2 access key. Put credentials in the environment, never in
  command arguments or logs:

```sh
export AWS_ACCESS_KEY_ID="<read-only-access-key>"
export AWS_SECRET_ACCESS_KEY="<read-only-secret>"
```

## Plan and download

Plan is the default and downloads nothing:

```sh
npm run backup:r2-bucket -- \
  --bucket vetcloudpro-images \
  --endpoint https://<account-id>.r2.cloudflarestorage.com
```

Download into a new, private directory:

```sh
npm run backup:r2-bucket -- \
  --bucket vetcloudpro-images \
  --endpoint https://<account-id>.r2.cloudflarestorage.com \
  --output /private/location/r2-backup-<set-id> \
  --apply
```

The output directory must not exist. If a run fails after the output directory
is created, treat that output as unusable, even if `manifest.json` was already
written. Keep any `INCOMPLETE` marker for diagnosis and retry into a new
directory.

## Verify offline

```sh
npm run verify:r2-bucket -- /private/location/r2-backup-<set-id>
```

Require a successful capture and no `INCOMPLETE` marker before accepting a set.
Offline verification checks every manifest entry's regular-file status, byte
count and SHA-256. It does not authenticate the manifest, so keep the whole
backup in trusted private storage.

## Manifest and Windows safety

Each object is stored under a sequential filename such as `000000123.bin`.
`manifest.json` keeps the original S3 key plus:

- byte length and SHA-256
- content type, ETag, last-modified time and user metadata
- bucket, endpoint, region and completion state

The filesystem name is deliberately not derived from the key. This preserves
original keys while avoiding Windows collisions from case-insensitive names,
reserved device names (`CON`, `NUL`, ...), trailing dots/spaces, backslashes,
Unicode normalization and long paths. The manifest is the key-to-file map used
by a later restore.

## Noninteractive Auth hash configuration

Session 2 can use the documented Identity Platform Admin API
[`projects.getConfig`](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/projects/getConfig)
under the approved Auth recovery procedure:

```text
GET https://identitytoolkit.googleapis.com/admin/v2/projects/{project}/config
```

Use an approved, short-lived OAuth bearer token with the `identitytoolkit` or
`cloud-platform` scope. The request requires `firebaseauth.configs.get`; keep
hash access restricted to the designated recovery identity. Google lists
`firebaseauth.configs.getHashConfig` as the
[separate hash-access permission](https://docs.cloud.google.com/identity-platform/docs/access-control#api_permissions).
A successful config read alone is insufficient: validate
[`signIn.hashConfig`](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/Config#SignInConfig)
for the source algorithm and its required parameters (`rounds`, `memoryCost`,
`saltSeparator` and `signerKey` for Firebase SCRYPT). Treat a missing or
redacted hash configuration as a recovery gap.

Extract only the required hash configuration into the separate encrypted Auth
escrow. Keep the token, raw response and hash parameters out of logs, terminal
output, version control and the R2 backup. This project-level configuration
does not include per-user password hashes or salts; verify those separately in
the protected Auth export. Production retrieval and escrow remain Session 2
sign-off items.
