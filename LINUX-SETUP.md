# Linux Mint setup

1. Extract the ZIP and open a terminal in the `VetWeb` folder.
2. Install **Node.js 24 LTS**, which includes npm, from
   <https://nodejs.org/en/download>. The Linux download page includes a
   user-local version-manager option. Open a new terminal after installation.
3. Run:

   ```bash
   bash setup-linux.sh
   ```

   The script installs project dependencies with `npm ci` and creates
   `.env.local` from `.env.example` if it doesn't already exist. It uses the
   same dependency switcher described below and stops if an existing
   `node_modules` directory has no recorded owner.
4. To use the existing Cloudflare image Worker, edit `.env.local` and set
   `NEXT_PUBLIC_IMAGE_WORKER_URL` to its deployed URL. The signing secret stays
   in Cloudflare; do not copy it into this file. Leaving the value blank keeps
   the legacy inline-image behavior for real clinics.
5. Start the app:

   ```bash
   npm run dev
   ```

   Open <http://localhost:3000>. If it was already running when `.env.local`
   changed, stop it with Ctrl+C and restart it.

Optional checks: `npm run test:images`, `npx tsc --noEmit`, `npm run build`,
and `npm run lint`. `npm run test:rules` additionally requires a Java runtime
for the Firestore emulator. Network access is needed for installation and for
real Firebase/R2 accounts; the demo workspace remains independent of Firebase.

The ZIP does not include Git history. To push changes, clone the GitHub repo on
the laptop and copy your edited files into that clone, then review, commit and
push them. Do not add `.env.local` or credentials to Git.

## Sharing one NTFS checkout between Windows 11 and Linux Mint

Use Node.js 24 LTS and npm on both systems; see `.node-version` for the
project's pinned Node release. Stop Next.js and any npm or build processes
before switching. Safely eject the SSD before disconnecting it.

This checkout's existing `node_modules` was installed on Windows. From the
repository root, register it once on Windows:

```powershell
.\scripts\switch-os.ps1 -AdoptExisting windows
```

If you first run the switcher on Mint instead, use
`bash scripts/switch-os.sh --adopt-existing windows`. Only adopt when you
know which OS installed the directory. Adoption records ownership; the
first activation of that tree runs `npm ci` to establish its fingerprint.
Skip adoption for fresh checkouts and already registered trees.

On subsequent sessions, run the command for the OS you're using before
`npm run dev` or any build:

```powershell
.\scripts\switch-os.ps1
```

```bash
bash scripts/switch-os.sh
```

On Mint, `bash setup-linux.sh` also runs the switcher and creates `.env.local`
if needed. It accepts the same adoption arguments.

The active tree is `node_modules`; the other OS's tree is parked as
`node_modules.windows` or `node_modules.linux`. The switcher reuses a tree
when the SHA-256 of `package-lock.json`, exact Node version, and Node CPU
architecture match its last successful install. A missing or stale tree
triggers `npm ci`. The first run and OS changes clear `.next`, `out`, and
`tsconfig.tsbuildinfo`; a repeat on the same OS keeps those caches.

If `npm ci` fails, the previous tree for that OS is restored if one existed,
and the other OS's tree stays parked. Fix the install error and rerun.
After an interruption or backup cleanup error, inspect `.os-switch-lock`,
`node_modules.switch-backup`, and `node_modules` before rerunning.
Once no switcher or npm process is running, use these checks if the backup
exists:

- If `node_modules/.os-switch.json` records a completed install (including
  `node`, `arch`, and `lockHash`), keep `node_modules` and move the backup
  outside the checkout. The backup may have been partially deleted.
- If the active directory is missing or has no completed-install stamp,
  move any partial `node_modules` aside and rename the backup to `node_modules`.

Remove the empty `.os-switch-lock` only after confirming the prior process
has ended. If two trees claim the same OS, keep both and move one outside
the checkout before rerunning.

### Verify on the actual Linux Mint mount

- Confirm the SSD is writable, that the mount supports symlinks and execution,
  and that `npm ci` creates usable `node_modules/.bin` links.
- Run the Mint switcher and `npm run dev` from the SSD. Load a page to confirm
  Next.js and its Linux-native dependencies work from that mount.
- Run the switcher twice on Mint, then switch back to Windows and back to
  Mint. Check that matching trees are reused, and that build caches clear
  on each OS change and survive repeats on the same OS.
