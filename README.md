# TEC Station

School inventory, lending, 3D printing, technical support and building-network monitoring in one locally hosted application.

TEC Station runs on a single computer in the school network. Data stays in a local SQLite database; there is no cloud account, external AI service or telemetry. The browser client is a dependency-free ES-module app served by the same Bun process.

## Requirements

- [Bun](https://bun.sh) 1.2 or newer
- Google Chrome or Microsoft Edge for the desktop station window (any modern browser for the web portal)
- Optional: USB barcode scanner (keyboard wedge), NFC desktop reader (keyboard wedge), Windows Hello / Touch ID for fingerprint sign-in

## Installer (recommended)

A simple German step-by-step guide is available in [INSTALLATION.md](INSTALLATION.md). The concrete German go-live checklist for migrating the live database from schema 13 to 16 (backup, post-start checks and rollback) is in [GO-LIVE-CHECKLISTE.md](GO-LIVE-CHECKLISTE.md). The complete German API reference (all HTTP endpoints, permissions, WebSocket, printer heartbeat and plugin API) is in [API.md](API.md).

Windows: double-click `install.cmd`. Linux/macOS: run `./install.sh`.

Every installer run (including test installs with a separate data directory) first downloads the newest program files from GitHub `main` (`https://github.com/Gewinnernoah/tecstation/archive/refs/heads/main.tar.gz`) and replaces the managed app files before installing dependencies and building. Local data, `.git`, `node_modules`, `.build` and the selected data directory stay untouched. Add `--skip-update` to install the local files without downloading from GitHub; if GitHub cannot be reached, the installer stops with a clear message instead of silently using an older local copy. If TEC Station already answers on the selected port, the installer leaves app files unchanged and only opens the page; stop the server before updating. For test setups or mirrors, `TEC_INSTALL_SOURCE_URL` can point to another HTTPS archive with the same layout. If `bun install`, the build or the server start fails after the swap, the previous managed app files are restored from the temporary snapshot. This installer download uses HTTPS from the fixed GitHub repository and is not signed like `bun run update`; automatic updates for running services still require the signed releases.

The installer runs without administrator rights and does not ask for credentials. It checks Bun 1.2+, installs dependencies from `bun.lock` with `--frozen-lockfile --ignore-scripts`, builds the server and web client, creates the data directory with access restricted to the local account (plus SYSTEM and Administrators on Windows), and starts TEC Station on `127.0.0.1`. The first-run setup for school name and administrator opens in the browser; the administrator password is entered there, never in the terminal or a script.

```bash
bun run setup                       # install, build and start
bun run setup -- --no-start         # install and build only
bun run setup -- --skip-update      # use local files without downloading from GitHub
bun run setup -- --port 8899        # use another local port
bun run setup -- --data-dir D:\TEC  # store data on another drive
```

The installer never exposes a port beyond loopback, installs no service or autostart entry and does not modify firewall rules. On Windows it gives `data` an explicit ACL for the current user, SYSTEM and Administrators; on Linux/macOS the directory is set to mode `700`. Run it as the normal user who will operate TEC Station; it refuses an elevated shell so the data directory is not owned by an administrator account. Use `--allow-elevated` only for a deliberate service installation.

## Manual quick start

```bash
bun install
bun run start
```

`bun run start` and `bun run dev` use the local files and do not contact GitHub. The server listens on `http://127.0.0.1:8787` by default. To use another port or a separate test data directory, set the environment variables before the start. The simple German guide for Windows 11 is in [INSTALLATION.md](INSTALLATION.md) under **Teststart auf Windows 11 (PowerShell)**.

```powershell
# Windows PowerShell
$env:PORT = "8899"
$env:TEC_DATA_DIR = "$env:TEMP\tecstation-test"
bun run start
```

```bash
# Linux and macOS
PORT=8899 TEC_DATA_DIR="$HOME/tecstation-test" bun run start
```

Open <http://127.0.0.1:8787> (or the port you set). On the first run the setup screen asks for the school name, timezone and the first administrator account. The setup can install a realistic demo school (devices, rooms, loans, tickets, print jobs, network samples) so every feature can be explored immediately.

Default demo accounts when the demo dataset is installed (the administrator is the account created in the setup screen):

| Role | Username | Password |
| --- | --- | --- |
| Lending staff | `f.klein` | `TecStation2026!` |
| Teacher | `m.schneider` | `TecStation2026!` |

Change these passwords after installation. Demo data can be purged under **Admin → Diagnostics** without touching the administrator account. The 66 rooms of Schulzentrum Lintorf are baseline data, are installed automatically on a fresh data directory and remain when demo data is purged. Each baseline room has a stable seed key, so renaming it or changing its building does not create a duplicate on restart; deleting a baseline room archives it instead of removing it.

For development with automatic server restart (default port 8787):

```bash
bun run dev
```

## Desktop lending station

`bun run desktop` starts the server if necessary and opens a dedicated Chromium app window with its own profile. Personal browser data, extensions and sync are not used.

```bash
bun run desktop                 # lending kiosk (opens /#/kiosk)
bun run desktop -- --window     # normal app window on the dashboard
bun run desktop -- --kiosk      # full kiosk mode without window controls
bun run desktop -- --url http://127.0.0.1:8787/#/wall
```

The profile is stored in `data/desktop-profile`. Useful environment variables:

- `TECSTATION_BROWSER` – explicit path to `chrome.exe` / `msedge.exe`
- `TECSTATION_PROFILE` – explicit profile directory
- `TECSTATION_URL` – start URL
- `PORT` – server port (default `8787`)

Lending staff unlock the kiosk with their password. It locks again after the configured kiosk idle time (`security.kiosk_idle_minutes`) or when the **Lock** button is pressed. Fingerprint sign-in is available on the normal sign-in screen.

## Feature overview

- **Inventory** – inventory numbers, barcode/QR labels, NFC identifiers, status, building/room/cabinet/shelf storage, visual shelf assistant, audits, consumables with reorder levels, repair history and condition documentation.
- **Lending** – teacher requests, staff approval, lesson/double-lesson/custom durations, break-aware handover with permissioned override, signatures, staff attribution, room-aware bundles and historical recommendations, live availability calendar.
- **Users and permissions** – admin, lending staff and teacher roles with per-user permission grants and explicit denies; session and device management; full audit trail; internal comments.
- **3D printing** – validated STL/OBJ/3MF uploads, in-browser model preview, admin-managed filaments and printers, live queue/layer/ETA tracking, failed-print reporting, FAQ.
- **Support tickets** – categories that admins can enable or disable, required room, priorities and escalation, SLA timers, photos, printable reports and Wi-Fi speed/ping tests.
- **Network and building monitoring** – the Schulzentrum Lintorf floor plans for EG, 1. OG, 2. OG and 3. OG with floor switching, room markers, Wi-Fi/speed/outage heatmaps, room technology and connection records, scheduled probes and a live admin monitor. Each floor plan can be replaced independently by an administrator.
- **Dashboards** – role-aware central dashboard with quick-start actions, a plain-language in-app guide, traffic-light status system, modular widgets and a hidden fullscreen wall display at `/#/wall`.
- **Password manager** – encrypted credentials for subprograms, external programs and services, with categories, search, audited password reveal and copy. Passwords are never included in list responses.
- **Knowledge base, analytics, events and automation** – searchable help articles with embedded video, lending/print/network/ticket analytics, auditorium planning with shared tasks, and rule-based operational insights.
- **Plugins (extensions)** – a watched plugin folder and **Admin → Erweiterungen**: upload or drop a ZIP package and it is validated, activated automatically without a restart, and removed cleanly; extensions can add API routes, navigation entries and full UI pages within an existing permission.

## Daily operation

### Lending

1. A teacher submits a request under **Reserve** or the staff creates one at the **Lending desk**.
2. Staff approve the request, then scan the inventory barcode/QR/NFC at handover. A signature is captured from the teacher.
3. Returns are processed by staff only. Condition is documented and a damage report with photos can be created immediately.
4. Handovers are limited to configured break periods. Staff with the `lending.override_break` permission can override with a reason; the override is audited.

### Password manager

Open **Passwords** to store credentials for subprograms, external applications, APIs and network devices. Entries include name, category, username, URL and notes; the password or token and the notes are encrypted at rest with AES-256-GCM. The list only marks whether a password exists; notes stay encrypted and out of search results until the session is unlocked. **Notizen entsperren** asks for the account password and, when 2FA is active, a TOTP or recovery code, then opens a two-minute, session-bound window. **Show** decrypts one value on demand, requires the same second factor when 2FA is active (unless the unlock window is already open) and writes a `vault.revealed` audit record with the factor used; reveal requests are limited to 30 per minute per account. Editing an entry while notes are locked keeps the stored notes unchanged. Staff can create entries and manage their own; access to other entries is granted per vault category or through the full-visibility permissions. Teachers and students have no access by default. Notifications and activity feeds never include password values.

### 3D printing

Teachers upload a supported model and choose an active filament. Staff validate and approve the job, assign a printer, then report progress. The browser preview uses the uploaded mesh; no external service is contacted.

### Print farm integration

Create a printer in **Admin → 3D printing**, copy its one-time API token and configure the print host to send progress. The token is stored only as a SHA-256 hash.

```bash
curl -X POST http://127.0.0.1:8787/api/printer/heartbeat \
  -H "content-type: application/json" \
  -H "x-printer-token: <printer-token>" \
  -d '{
    "status": "printing",
    "job_id": "<print-job-uuid>",
    "progress": 42.5,
    "layer": 128,
    "total_layers": 300,
    "eta_minutes": 65,
    "message": "Layer 128 reported by PrusaLink"
  }'
```

`progress` is optional when `layer` and `total_layers` are supplied; the server then computes the percentage. `status` accepts `printing` or `paused`. The heartbeat updates the printer's last-seen time, so the monitoring views show stale printers. Rotate a leaked token under **Admin → 3D printing**.

## Configuration

Runtime configuration is centralized under **Admin → Settings** and stored in the database, layered over safe defaults in `src/server/defaults.ts`:

- `school` – name, address, contact, logo, lending desk
- `branding` – application name and accent colour
- `security` – password login, fingerprint requirements, session/kiosk idle timeouts, admin idle exemption, lockout and password policy (the same `max_failed_logins`/`lockout_minutes` values also bound second-factor guesses per account), plus the optional 2FA requirement for selected roles
- `schedule` – lesson periods, breaks, school days and holidays
- `lending` – default durations, break-only handover, approval rules, reminders
- `monitoring` – probe intervals, thresholds, speed targets and outage detection
- `prints` – upload limits, allowed formats, queue and filament rules
- `notifications` – reminder and escalation switches
- `tickets` – category defaults, SLA minutes, auto-escalation
- `facilities` – bundled floor plans (replaceable per floor) and room defaults

Boot-time configuration uses environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address; use `0.0.0.0` only behind a trusted network boundary |
| `TEC_DATA_DIR` | `./data` | Database, uploads, signatures, logs and backups |
| `TEC_MAX_UPLOAD_MB` | `250` | Maximum upload size |
| `TEC_BACKUP_KEEP` | `14` | Number of scheduled backups retained |
| `TEC_PLUGIN_DIR` | `<data>/plugins` | Watched plugin folder; ZIP packages dropped here are applied automatically |
| `TEC_PLUGIN_SCAN_SECONDS` | `2` | Interval between plugin folder scans (1–60 seconds) |
| `TEC_PLUGIN_MAX_MB` | `5` | Maximum plugin ZIP upload size (1–50 MB) |
| `TEC_SQLITE_SYNCHRONOUS` | `NORMAL` | Set `FULL` (or `EXTRA`) to fsync every commit for power-loss durability; WAL with `NORMAL` stays consistent across app crashes |
| `TEC_VAULT_KEY` | generated key file | Optional base64/hex AES key for the password manager; otherwise `data/vault.key` is generated |
| `TEC_BACKUP_PASSPHRASE` | – | Passphrase (at least 12 characters) that encrypts vault-key sidecars; required for restorable vault backups |
| `TEC_BACKUP_PASSPHRASE_FILE` | – | File containing the backup passphrase; takes precedence over `TEC_BACKUP_PASSPHRASE`. Restrict it to mode `600`; production logs a warning when other users can read it |
| `TEC_METRICS_TOKEN` | – | Long random bearer token that enables `GET /metrics` for monitoring; unset disables the endpoint (404) |
| `NODE_ENV` | – | Set to `production` for production deployments; enables startup warnings and fail-fast behaviour |
| `TEC_TRUST_PROXY` | `false` | Trust `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host` from a reverse proxy. Enable only when the proxy overwrites these headers |
| `TEC_UPDATE_URL` | – | HTTPS URL of the signed update manifest (`…/tecstation-update.json`); enables update checks |
| `TEC_UPDATE_PUBLIC_KEY` | – | Ed25519 public key (Base64, 32 bytes) that verifies the update manifest signature |
| `TEC_UPDATE_AUTO` | `false` | Set `1`/`true` so `bun run service` installs signed updates during the maintenance window |
| `TEC_UPDATE_WINDOW` | `02:00-05:00` | Local maintenance window (`HH:MM-HH:MM`, may cross midnight) or `always` for test systems |
| `TEC_UPDATE_CHECK_MINUTES` | `60` | Interval between manifest checks in the service supervisor |
| `TEC_UPDATE_INITIAL_DELAY_SECONDS` | `60` | Delay after service start before the first update check |
| `TEC_UPDATE_HEALTH_TIMEOUT_SECONDS` | `90` | Wait for `/healthz` with the expected version after a server start |
| `TEC_UPDATE_PRIVATE_KEY_FILE` | – | Private signing key for `bun run release` only; never set on the production server |

## Data, backup and maintenance

For the complete German database reference, including table groups, relationships, reporting views, encryption, integrity checks and restore behavior, see [DATENBANK.md](DATENBANK.md).

```
data/
  tecstation.sqlite        main database
  vault.key                active AES key for vault values and TOTP seeds (keep secret)
  vault.keys/              keyring with the active and retired keys
  uploads/                 room, ticket, repair, print and plan files
  imports/                 reproducible CSV/JSON imports; includes the Schulzentrum Lintorf room equipment list and plan room positions
  signatures/              handover/return signatures
  backups/                 scheduled and manual backups plus .key, .manifest.json and .files/
  backups/pre-migration/   verified database snapshots taken before schema changes
  logs/app.log             application log
  plugins/                 plugin inbox, installed extensions, rejected packages and recovery backups
  desktop-profile/         desktop station browser profile
```

A current backup consists of four parts: `backup-….sqlite` (database),
`backup-….key` (passphrase-protected vault key), `backup-….manifest.json`
(SHA-256 checksums and metadata) and `backup-….files/` (`uploads/` and
`signatures/`). Keep all four together; pruning removes them as one bundle.

**Admin → Diagnostics** provides database integrity checks, WAL checkpoint, vacuum, optimization, upload pruning, backup creation and scheduler state. The scheduler creates rotating backups and runs network probes automatically. New backups are complete bundles; copying only the `.sqlite` file is not enough to restore uploads or vault data. Copy the database only while the server is stopped or after using the backup action, so WAL contents are included.

Password-manager entries and TOTP seeds are encrypted with the key in `data/vault.key`. New ciphertexts contain a key ID derived from the key fingerprint. TOTP seeds use `v3.<key-id>.<iv>.<tag>.<ciphertext>` with AAD `totp\0<user-id>`, so a seed cannot be moved to another account. Migration 7 encrypts legacy plaintext seeds, migration 8 binds every seed to its user and aborts if a seed cannot be read back, and key rotation re-encrypts them. Plaintext seeds are rejected at login; only the legacy encrypted `v1`/`v2` formats remain readable. Vault values are additionally bound to their entry ID and field (`secret_enc`/`notes_enc`) as AES-GCM associated data, so a ciphertext cannot be moved to another entry or field undetected. The bound format is `v3.<key-id>.<iv>.<tag>.<ciphertext>` with AAD `vault\0<entry-id>\0<field>`; `v2` is the older key-ID-only format. Legacy `v1`/`v2` values remain readable and are upgraded when an entry is read or updated. Additional keys in `data/vault.keys/` remain available for reading older ciphertexts after a rotation. New backups write a matching `.key` sidecar encrypted with `TEC_BACKUP_PASSPHRASE` (or the passphrase file). Without a configured passphrase, no key sidecar is written and the backup is reported as unverified; the scheduler logs a warning and the system check warns. Once a passphrase is configured, the scheduler adds a new verified backup on the next start even when a recent unverified backup exists. Keep the passphrase in a secret store and an offline recovery kit; losing it makes the vault data in the backups unrecoverable.

### Two-factor authentication and recovery

TOTP seeds are never stored as plaintext. They are encrypted with the active
vault key and bound to the owning user as AES-GCM associated data, so they are
protected in the SQLite database and in database backups as long as the
matching key sidecar is protected. Migration 7 (`encrypt-totp-seeds`) encrypts
existing plaintext seeds at startup, and migration 8 (`bind-totp-seeds-to-user`)
rebinds every seed to its user ID. Both read each new ciphertext back before
writing, so migrations abort instead of storing a seed that cannot be
decrypted. Migration 8 converts legacy `v1`/`v2` ciphertexts as well: at runtime
only `v3` seeds bound to the owning user are accepted. A seed copied to another
user row fails authentication and login falls back to recovery codes; a plaintext
or unbound legacy seed fails closed in the same way. The seed is only decrypted
while enabling 2FA, verifying a login code, checking a second factor for a vault
unlock or reveal, disabling 2FA, regenerating recovery codes and during key
rotation; no API returns it. Backup verification decrypts every encrypted seed
with the sidecar key and rejects plaintext or non-AAD-bound seeds in backups at
schema version 8 or newer; older backups remain verifiable because migration 8
rebinds them when restored.

- **Recovery codes:** Setup returns one-time recovery codes. Only their hashes
  are stored. They can be used instead of a TOTP code at login, when disabling
  2FA, regenerating recovery codes and unlocking or revealing vault entries. If the vault key is unavailable,
  recovery-code login still works, so the user can sign in and reset 2FA.
- **Lockout:** Wrong TOTP and recovery codes are counted per account across
  all challenges. After `security.max_failed_logins` failures (default 6) the
  second factor is locked for `security.lockout_minutes` (default 10), pending
  challenges are deleted and a correct password alone cannot start a new one.
  A successful login or **Users → Unlock** clears the counter and the lock.
- **Enforcement:** `security.require_2fa_roles` (for example `["admin",
  "staff"]`) requires TOTP enrollment for those roles. Existing accounts get a
  per-user deadline of `security.require_2fa_grace_days` (default 14) the first
  time the policy applies to them, and the account page shows the remaining
  time. After the deadline, password sign-in is refused until 2FA is enabled or
  an administrator resets the account. Passkey/Windows Hello sign-in remains
  available because it already combines possession and user verification.
- **User reset:** Disabling 2FA requires the password plus a TOTP or recovery
  code. It deletes the seed, recovery codes and pending challenges.
- **Admin reset:** Users → 2FA reset removes the seed, recovery codes and
  pending challenges without decrypting the seed. The user must enroll again
  and receives new recovery codes.
- **Unreadable seed:** if the seed cannot be decrypted, login falls back to
  recovery codes and writes a warning to `data/logs/app.log`. Enabling 2FA then
  fails with `TOTP_SEED_UNREADABLE` instead of a server error; use the admin
  reset and enroll again.
- **Lost key:** restore the matching key sidecar from a backup, or use the
  admin reset above. Without the key and without recovery codes, the seed
  cannot be recovered; re-enrollment is the only path. Recovery codes do not
  depend on decrypting the TOTP seed.

Backups and pre-migration snapshots created before migration 7 may still
contain plaintext TOTP seeds. Protect them like vault data and delete them once
the migrated database has been verified.

To restore a complete backup, stop the server and run the guided restore with
the backup passphrase:

```
TEC_BACKUP_PASSPHRASE="…" bun run restore -- data/backups/backup-….sqlite
```

Without a path the newest backup is used. The command verifies the manifest,
database, key and every file checksum first, then creates a safety copy under
`data/restore-safety-…`. It stages the database, key, uploads and signatures,
runs all migrations and decrypts every vault value with the restored key. Only
after that succeeds are the live files swapped together. If the swap fails, the
safety copy is restored automatically. The old safety copy is kept for manual
recovery after a successful restore; delete it once the application has been
checked. Use `--yes` for a non-interactive run. `TEC_VAULT_KEY` must be unset
during the restore, otherwise the key from the bundle would be ignored.

For an older backup without a manifest or `.files/` directory, restore the
database and `uploads/`/`signatures/` manually and use `restore-key` for the
key sidecar. The helper refuses to overwrite an existing key unless `--force`
is passed. Older plaintext sidecars remain readable, but they are not protected
by the passphrase.

### Key rotation

Stop the server and run the rotation with the backup passphrase:

```
TEC_BACKUP_PASSPHRASE="…" bun run rotate-key --yes
```

Rotation first creates and verifies a complete backup. It then writes the old
and new keys to `data/vault.keys/`, switches the active key, and re-encrypts
all vault passwords and notes with entry/field AAD, plus TOTP seeds, in one
database transaction. Every encrypted value is probed with the new key before
the transaction commits.
The old key stays in the keyring so older ciphertexts remain readable; after a
successful rotation all current data uses the new key. `TEC_VAULT_KEY` must be
unset during rotation. Requires `TEC_BACKUP_PASSPHRASE` so the pre-rotation
backup is verified and self-contained.

### Schema migrations

Schema changes are versioned. `PRAGMA user_version` stores the current version
and the `schema_migrations` table keeps the applied history with name, time and
duration. Every migration runs in its own transaction; a failed migration is
rolled back and the server start aborts instead of continuing with a mixed
schema. Schema version 15 adds read-only `report_*` views for common questions
and version 16 adds indexes for frequent filters and retention queries; the base
schema lives in `src/server/schema.ts`.

Before pending migrations run, TEC Station writes a verified snapshot to
`data/backups/pre-migration/`. If `TEC_BACKUP_PASSPHRASE` is configured, the
snapshot includes an encrypted key sidecar and is checked with the normal
backup verifier, which probes a vault value and an encrypted TOTP seed against
the sidecar key. Without a passphrase, the database is still checked for
integrity and against the active `vault.key`; the key itself is not copied into
the snapshot. The five most recent pre-migration snapshots are retained. The
current version, applied migration count and latest pre-migration snapshot are
shown under **Admin → Diagnostics**.

Logs are JSON lines in `data/logs/app.log`; recent errors and path information are also visible in Diagnostics.

## Production deployment

TEC Station is a single-process application with a local SQLite database. Run exactly one instance per data directory; do not share `TEC_DATA_DIR` between processes or put it on a network share with concurrent writers.

1. **Dedicated account and data directory.** Run the server as an unprivileged OS account. Set `TEC_DATA_DIR` to a private directory outside the source tree. The installer already restricts it to the current account; manual installations should use a directory that only that account can read.
2. **TLS at a reverse proxy.** Keep `HOST=127.0.0.1`, put Caddy, nginx or IIS in front and terminate HTTPS there. Set `TEC_TRUST_PROXY=1` only when the proxy overwrites `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host`; otherwise clients could spoof their address or force non-Secure cookies. The proxy must forward WebSocket upgrades for `/ws`.
3. **Backup passphrase and secrets.** Set `TEC_BACKUP_PASSPHRASE_FILE` (mode `600`) before the first production start and store the passphrase offline. Keep `TEC_VAULT_KEY` unset in normal operation; recovery and rotation tools also refuse to run while it is set. Without a passphrase, scheduled backups are reported as unverified and cannot restore the vault key. Test a restore on a separate machine.
4. **Accounts and 2FA.** Enforce `security.require_2fa_roles` for `admin` and `staff`, keep at least two trained administrators, store recovery codes offline, and test the admin 2FA reset and recovery-code login flow.
5. **Monitoring and logs.** Point a monitor at `/healthz` and optionally at `/metrics` with `TEC_METRICS_TOKEN`. Rotate `logs/app.log` or collect logs centrally so errors stay visible over several days.
6. **Service supervision.** Run the server through `bun run service` under systemd, Windows Task Scheduler/NSSM or another supervisor with automatic restart. The service wrapper starts `src/server/index.ts` as a child, restarts it after crashes and is required for automatic updates. A server started directly with `bun run start` never installs updates automatically, even when `TEC_UPDATE_AUTO=true` is set; the system check reports this as a warning. `SIGTERM`/`SIGINT` stop the scheduler, close the HTTP listener and checkpoint the WAL before exit. Do not rely on a terminal window staying open.
7. **Health checks.** Point the load balancer or monitoring agent at `GET /healthz` (liveness and database check; `503` when the database is unavailable). `GET /api/health` includes client and version details for diagnostics. Both are unauthenticated and must not be exposed beyond the school network. `GET /metrics` requires `Authorization: Bearer <TEC_METRICS_TOKEN>` and exposes aggregate operational metrics only.
8. **Updates.** Sign and publish releases with `bun run release` (see **Automatic updates** below). For a manual update stop the service, run `bun run update -- check`, create a full backup, apply on a copy or test system first, then run `bun run update -- apply --yes` while the service is stopped, start it, and verify `/healthz` and the system check. Migrations run at startup and abort on failure; keep the pre-migration snapshot until the new version has been checked. If the new version fails, `bun run update -- rollback --yes` restores the previous app files and the pre-update backup.

The production checklist is also in [DATENBANK.md](DATENBANK.md), the step-by-step German go-live checklist for schema 13 → 16 is in [GO-LIVE-CHECKLISTE.md](GO-LIVE-CHECKLISTE.md) and the full German runbook, including update/rollback, monitoring, responsibilities and emergency plan, is in [BETRIEB.md](BETRIEB.md). CI runs `bun run check` and `bun run test:e2e` in `.github/workflows/check.yml`.

### Automatic updates

Automatic updates are opt-in and run only under the service wrapper `bun run service`. A plain `bun run start` never changes application files. The update chain works as follows:

1. `bun run service` supervises the server and checks the signed manifest at `TEC_UPDATE_URL` every `TEC_UPDATE_CHECK_MINUTES` inside `TEC_UPDATE_WINDOW` (default `02:00-05:00` local time).
2. Only a newer `x.y.z` version is accepted. The Ed25519 signature over the canonical manifest payload must match `TEC_UPDATE_PUBLIC_KEY`; the downloaded archive must match the signed size and SHA-256 checksum and contain only allowlisted app paths (no `data/`, `.env`, keys or `node_modules`).
3. The release is extracted to a temporary staging directory and checked there with `bun install --frozen-lockfile --ignore-scripts`, `bun run build` and `bun test` with a clean test environment. Live files and data are untouched during this step.
4. Before any swap, TEC Station stops the server, creates and verifies a complete backup bundle (database, encrypted key sidecar, manifest, files) and snapshots the previous app files under `data/updates/rollback/`.
5. Managed app paths (`src/`, `tools/`, `tests/`, `.github/`, `package.json`, `bun.lock`, docs and install scripts) are replaced and runtime dependencies are installed. The transaction is recorded in `data/updates/status.json` as pending.
6. The supervisor starts the new server and waits for `/healthz` with the new version. On success it finalizes the update; on failure it restores the app snapshot, restores the pre-update backup with the restored old restore tool, reinstalls the previous dependencies and starts the old version. An interrupted swap (`phase: "swapping"`) is rolled back on the next service start; a completed swap (`phase: "swapped"`) is started and finalized when healthy. Rollbacks remain visible in the system check and `data/logs/update.log`.
7. A version that failed is not attempted again automatically, so a broken release cannot cause repeated outages. Automatic retries resume for a newer version or after `bun run update -- retry`. The newest rollback snapshots are kept (default 3, `TEC_UPDATE_ROLLBACK_KEEP`); older ones are removed after finalize or rollback while the pending transaction's snapshot is always protected. The running supervisor keeps its loaded wrapper code until the service is restarted once; the new server and update code itself are active immediately. Restart the service after a successful update if `tools/service.ts` or the update helpers changed.

Prepare the signing key once on the release machine, outside the app folder and data directory:

```bash
bun run release -- keygen --key-file ~/.config/tecstation-update/signing-key.pem
```

The command prints `TEC_UPDATE_PUBLIC_KEY=<base64>` and a fingerprint. Store the private key offline or as a CI secret (`TEC_UPDATE_PRIVATE_KEY_BASE64`); never copy it to the production server.

Create a release after bumping `version` in `package.json`:

```bash
bun run release -- --key-file ~/.config/tecstation-update/signing-key.pem --out releases --notes-file RELEASE_NOTES.txt
```

Upload both generated files together to an HTTPS location:

- `tecstation-<version>.tar.gz`
- `tecstation-update.json` (signed manifest; point `TEC_UPDATE_URL` to this URL)

The workflow `.github/workflows/release.yml` does this on version tags `vX.Y.Z` (for example `v1.2.0`) after the version in `package.json` is bumped. The repository secret `TEC_UPDATE_PRIVATE_KEY_BASE64` contains the Base64-encoded private signing key. The signing key is stored only as an encrypted GitHub Actions secret; the public key is in the server configuration below. The repository is public so the server can download release assets from GitHub without a token.

Release flow:

```bash
# 1. Bump the version in package.json (x.y.z) and commit your changes.
git add -A && git commit -m "Release vX.Y.Z"
# 2. Push the commit and the matching tag.
git push origin main
git tag vX.Y.Z
git push origin vX.Y.Z
```

The release workflow builds and tests the tagged commit, creates a signed release and publishes `tecstation-<version>.tar.gz` plus `tecstation-update.json` as GitHub release assets. `releases/latest/download/tecstation-update.json` then points to this signed manifest.

Server environment example for automatic updates directly from GitHub Releases:

```ini
TEC_UPDATE_URL=https://github.com/Gewinnernoah/tecstation/releases/latest/download/tecstation-update.json
TEC_UPDATE_PUBLIC_KEY=+XQPvzD5iDbN/H3+qjI3ENO40h3DIpGHD7eU/8yHdeE=
TEC_UPDATE_AUTO=true
TEC_UPDATE_WINDOW=02:00-05:00
TEC_UPDATE_CHECK_MINUTES=60
# optional: number of kept rollback snapshots (default 3)
TEC_UPDATE_ROLLBACK_KEEP=3
```

The public key fingerprint is `d19159b4cee37f9f`.

Manual commands are available on the server. `apply` and `rollback` require a stopped server and the backup passphrase (`TEC_BACKUP_PASSPHRASE` or `TEC_BACKUP_PASSPHRASE_FILE`):

```bash
bun run update -- check          # verify manifest and compare versions
bun run update -- status         # show pending/last update and configuration issues
bun run update -- apply --yes    # stage, test, back up, swap (server stopped)
bun run update -- finalize       # after manual start: verify /healthz and close the pending update
bun run update -- rollback --yes # restore app snapshot and pre-update backup
bun run update -- retry          # allow automatic retry of a previously failed version again
```

Without the supervisor, after `apply --yes` start the service and check `/healthz` and **Systemcheck**; if the new version is healthy, run `bun run update -- finalize` to close the pending update; if it fails, stop it and run `rollback --yes`. The system check includes an **Automatische Updates** item for configuration issues, pending transactions, failed checks and rolled-back updates. The private key is never needed on the server; only the public key and the HTTPS URL are configured there.

On Windows, configure Task Scheduler or NSSM to run `bun.exe run tools/service.ts` in the app folder as the service account, with the same environment variables as above. Do not start a second server process on the same data directory while the service wrapper is running.

A minimal systemd unit on Linux (adjust user, paths and environment file):

```ini
[Service]
Type=simple
User=tecstation
WorkingDirectory=/opt/tecstation
EnvironmentFile=/etc/tecstation.env
ExecStart=/usr/local/bin/bun run tools/service.ts
Restart=on-failure
RestartSec=5
TimeoutStopSec=20
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/var/lib/tecstation

[Install]
WantedBy=multi-user.target
```

Example `/etc/tecstation.env` (mode `600`, not in version control):

```ini
NODE_ENV=production
HOST=127.0.0.1
PORT=8787
TEC_DATA_DIR=/var/lib/tecstation
TEC_TRUST_PROXY=1
TEC_BACKUP_PASSPHRASE_FILE=/etc/tecstation-backup.passphrase
# Optional: langes Zufallstoken für GET /metrics eintragen
# TEC_METRICS_TOKEN=...
# Optional: signierte automatische Updates im Wartungsfenster
# TEC_UPDATE_URL=https://github.com/Gewinnernoah/tecstation/releases/latest/download/tecstation-update.json
# TEC_UPDATE_PUBLIC_KEY=+XQPvzD5iDbN/H3+qjI3ENO40h3DIpGHD7eU/8yHdeE=
# TEC_UPDATE_AUTO=true
# TEC_UPDATE_WINDOW=02:00-05:00
```

Caddy reverse proxy example:

```caddyfile
tec.example.school {
  reverse_proxy 127.0.0.1:8787
}
```

Caddy sets the forwarding headers and upgrades WebSockets automatically. On nginx, add `proxy_set_header Host $host`, `X-Forwarded-Proto $scheme`, `X-Forwarded-For $proxy_add_x_forwarded_for`, and the usual `Upgrade`/`Connection` headers for `/ws`.

## Plugins (extensions)

TEC Station watches a plugin folder, by default `<TEC_DATA_DIR>/plugins/` (`data/plugins/`). Upload a `.zip` package under **Admin → Erweiterungen** or copy it directly into that folder. The server scans the folder every `TEC_PLUGIN_SCAN_SECONDS` (default 2 seconds) and applies a new package automatically without a restart; an upload through the admin page is applied immediately. Directly dropped ZIPs are processed after size and modification time stayed unchanged between two scans, and invalid packages are retried briefly before they are rejected, so a copy in progress is not quarantined. A package with the same `id` (same, older or newer version) replaces the old code, routes and client module while keeping the plugin's stored data. Rejected packages are moved to `plugins/failed/`, shown on the admin page and are not retried in a loop. Open browser tabs reload automatically when the plugin set changes. Installed packages live in `plugins/installed/<id>/`; a previous version is kept under `plugins/recovery/` only while an update is in progress or if a rollback could not restore it.

Only administrators with `settings.manage` can open **Admin → Erweiterungen**, upload packages or remove extensions. Extensions are trusted server-side JavaScript installed by an administrator. The manifest permission is enforced by the server for every plugin route, client file and asset; a plugin cannot widen its own access. Only upload packages from your own source or from authors you trust.

### Package format

A package is a ZIP file (stored or deflated) with `plugin.json` in the root, or inside one top-level wrapper folder:

```json
{
  "id": "demo-helper",
  "name": "Demo-Helfer",
  "version": "1.0.0",
  "description": "Short description shown in the admin page",
  "author": "Your name",
  "permission": "inventory.view",
  "server": "server.js",
  "client": "client.js"
}
```

- `id` – 2–40 lowercase letters, digits and `-`; also the install folder and URL part.
- `name`, `version` (`x.y.z`), `description`, `author` – display metadata.
- `permission` – an existing TEC Station permission key (for example `inventory.view`, `tickets.manage`, `settings.manage`), or `authenticated` for every signed-in user. Default: `settings.manage` (administrators only).
- `server` / `client` – optional relative paths to `.js`/`.mjs` files in the package.

Allowed package files are `plugin.json`, `.js`, `.mjs`, `.css`, `.json`, `.txt`, `.md`, images (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.ico`) and `.woff2`. Limits: 100 files, 2 MB per file, 8 MB extracted, `TEC_PLUGIN_MAX_MB` for the ZIP. The importer rejects absolute paths, `..`, backslashes, hidden paths, symlinks, encrypted ZIP entries, unsupported compression, oversized entries and CRC mismatches.

### Server API (`server.js`)

```js
export default function activate(api) {
  api.get("/items", (ctx) => ctx.json({ items: api.store.get("items", []), user: ctx.user.username }));
  api.post("/items", async (ctx) => {
    const body = await ctx.body();
    const items = [...api.store.get("items", []), body.name];
    api.store.set("items", items);
    api.changed(); // notifies pages that use refreshOn: ["plugin:demo-helper"]
    return ctx.json({ ok: true, items });
  });
}

export function deactivate(api) {
  api.log("info", "demo-helper stopped");
}
```

Routes registered with `api.get`, `api.post`, `api.patch`, `api.put`, `api.del` or `api.route(method, path, handler)` are mounted below `/api/plugins/<id>/…`. The path needs its own subpath (for example `/items`; `/client.js` and `/assets/...` are reserved). Handlers receive the normal request context (`ctx.json`, `ctx.body`, `ctx.params`, `ctx.query`, `ctx.user`, `ctx.ip`, `ctx.req`). Authentication and the manifest permission are applied centrally by TEC Station; plugin routes cannot opt out. Returning a cleanup function from `activate` or exporting `deactivate(api)` is optional.

`api.store.get(key, fallback)`, `api.store.set(key, value)` and `api.store.delete(key)` persist JSON values per plugin in the SQLite `meta` table (max. 256 KB per value). These values are part of database backups and are removed when the plugin is removed. `api.store.getFrom(pluginId, key, fallback)` reads a value from another plugin's store read-only. `api.notify({ userId?, role?, kind, title, body?, level?, link?, dedupeKey?, dedupeHours? })` creates a TEC Station notification, and `api.can(user, permission)` checks a core permission. `api.log(level, message, fields)` writes to the application log; `api.changed(resource)` broadcasts a realtime refresh event (`plugin:<id>` by default).

### Client API (`client.js`)

```js
export default function register(host) {
  host.registerNav({ label: "Demo-Helfer", icon: "star" });
  host.registerPage({
    title: "Demo-Helfer",
    async load() {
      return host.api.get("/items");
    },
    render(data) {
      return `<div class="page"><div class="card"><div class="card-body">
        <h3>${host.esc(host.plugin.name)}</h3>
        <p>${host.esc(data.user)} · ${data.items.length} Einträge</p>
      </div></div></div>`;
    },
    mount(root) {
      /* optional event listeners; return a cleanup function if needed */
    }
  });
}
```

- `host.registerPage(view)` adds a router page. Paths must start with `/plugins/<id>` (default `/plugins/<id>`); `title`, `load`, `render`, `mount`, `unmount`, `refreshOn` and `fullscreen` follow the normal view API.
- `host.registerNav({ label, icon, path })` adds an entry to the **Erweiterungen** navigation group; `path` defaults to `/plugins/<id>`. Built-in icon names such as `star`, `box`, `list`, `chart`, `book`, `wrench`, `shield`, `layers` or `tag` (fallback `star`) are available.
- `host.api.get/post/patch/put/del/upload(path, …)` call the plugin's own routes and add the `/api/plugins/<id>` prefix automatically.
- `host.assetUrl("logo.png")` addresses package assets served to users with the manifest permission; allowed asset types are CSS, fonts (`.woff2`), JSON/text/Markdown and raster images (no JavaScript or SVG).
- `host.esc`, `host.toast`, `host.navigate` and `host.plugin` expose the app helper for escaping HTML, notifications, hash navigation and plugin metadata.
- `host.printDocument(title, bodyHtml, { landscape?, schoolName? }?)` opens the application's print template with header, tables, signature rows and footer.

Plugin state lives in the data directory and is preserved across application updates and restores. Backup bundles include the SQLite plugin store, but not the installed plugin code; keep the plugin ZIP packages separately so they can be re-uploaded after a data restore. The system check includes an **Erweiterungen** item for load errors and rejected packages; failed load entries can be removed on the admin page. Update failures keep the previous version active and restore its files and routes; if restoring the old version fails, its backup stays in `plugins/recovery/` and the problem is shown on the admin page.

## Security

- Passwords are hashed with argon2id through `Bun.password`; password policy and lockout are configurable.
- Sessions use an HTTP-only, same-site cookie, server-side session records, idle timeout and forced sign-out. Cookies are marked `Secure` when the request arrives over HTTPS (including via a trusted proxy), and HSTS is sent only over HTTPS. Administrators can review and revoke sessions.
- WebAuthn/Windows Hello fingerprint sign-in is implemented server-side (challenge, CBOR/COSE parsing, ECDSA verification), not simulated.
- Every state-changing action writes an audit record with user, action, entity, details and IP address. Password reveals are audited without logging the secret.
- Password-manager secrets use AES-256-GCM with a random 32-byte key stored outside the database; list and detail responses expose only a `has_password` flag.
- API requests require a valid session and are checked against fine-grained permissions; mutations and WebSocket upgrades are same-origin protected and responses carry restrictive security headers.
- Request IPs are taken from the socket unless `TEC_TRUST_PROXY` is enabled; client-supplied forwarding headers are ignored by default.
- Unexpected API and server errors are logged with a request ID and returned as a generic message without stack traces or internal paths.
- Uploads are type- and size-validated and served with `nosniff`; uploaded files are not executed.
- `HOST=0.0.0.0` exposes the service to the network. Terminate TLS at a reverse proxy if stations connect over an untrusted network.

## Project layout

```
src/server/        Bun HTTP server, SQLite schema, auth, WebAuthn, scheduler, routes
src/web/           HTML, CSS and ES-module client (views, router, API helper, STL preview)
tools/install.ts   local installer (dependencies, build, data permissions, start)
tools/desktop.ts   Chromium app-window launcher for lending stations
tools/e2e.ts       headless browser smoke test (bun run test:e2e)
tools/service.ts   service supervisor with automatic updates and health checks
tools/update.ts    update CLI (check, apply, rollback, status)
tools/release.ts   signed release creator and Ed25519 key generator
tools/plugin-src/  sources of the bundled example plugins
src/server/update-format.ts  manifest signing, archive allowlist, status and rollback helpers
src/server/plugin-format.ts  plugin manifest validation and safe ZIP extraction
src/server/plugins.ts        plugin folder watcher, installation, runtime API and storage
src/shared/        domain values and German labels shared by server and client
data/              runtime data (created on first start, not source)
```

The server is deliberately modular: each route file owns one domain and imports shared model, permission and audit helpers. The client registers views with the hash router, so a new page normally needs one module in `src/web/js/views` and an import in `app.js`.

## Verification

```bash
bun run check
```

This bundles the server and the browser entry point, then runs the full test suite. For a deployment check, start the server on a non-default port and confirm `GET /healthz` returns `200` with `{"ok":true,"database":"ok"}` and `GET /api/health` returns `{"status":"ok","database":"ok"}` before pointing stations at it.

Also verify that `GET /` includes the CSP header, that a cross-origin `POST` is rejected with `403`, and that a stop via `SIGTERM` ends the process cleanly.

## Troubleshooting

- **Port already in use** – stop the previous process or start with another `PORT`.
- **Desktop window does not open** – install Chrome/Edge or set `TECSTATION_BROWSER`; check `data/logs/desktop-server.log`.
- **Server does not start** – inspect `data/logs/app.log`; verify the data directory is writable and the Bun version is supported.
- **Changes to client files are not visible** – static assets are served with `Cache-Control: no-cache`; a normal reload fetches the current modules. If a browser tab was opened before an update, reload it once.
- **Scanner does not work** – configure the reader as a keyboard-wedge device that sends Enter after the code. The scan fields accept inventory numbers, barcode values, QR content and NFC identifiers.
- **Printer shows offline** – the print host must send heartbeats with the current token; check the token and network reachability.

## Operations runbook

See [BETRIEB.md](BETRIEB.md) for backup, restore, key rotation, new workstations, system checks, optional external notifications, retention rules and the browser smoke test. The HTTP API, WebSocket events and plugin APIs are documented in [API.md](API.md).

```bash
bun run test:e2e
```

The browser smoke test starts an isolated server and drives a local Chrome/Edge headlessly. It skips with a clear message when no browser is installed. Rarely used views (administration, plans, 3D printing, password manager, analytics, knowledge base and the wall display) are loaded on first visit; the build uses code splitting for these chunks.
