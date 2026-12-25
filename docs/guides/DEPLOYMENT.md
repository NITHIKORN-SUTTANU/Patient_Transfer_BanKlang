# Production deployment

Version 0.7, 25 December 2026 (migrations to 037; same behaviour as the trial, see "Trial and production"; release candidate rehearsed end to end on 11 December; cutover record form in NEW-MUNICIPALITY.md section 7).
One code base serves every municipality; each gets its own deployment. The Thai checklist for a new municipality is [NEW-MUNICIPALITY.md](NEW-MUNICIPALITY.md); day-to-day operation is in [OPERATIONS.md](OPERATIONS.md) (Thai). Covers the deployment/configuration and release/rollback items of SRS section 6.2.

## What the production stack is

`compose.production.yaml` runs everything on one Linux host with Docker:

| Service | Role |
| --- | --- |
| `database` | PostgreSQL 17 + PostGIS, volume `production_database` |
| `preflight` | Runs `server/production-preflight.mjs`; fails closed on a non-production configuration |
| `migrate` | Applies pending migrations; runs only after preflight passes and the database is healthy |
| `api` | Node API on the internal network, health-checked at `/api/health`; also sends LINE messages when `ALLOW_LINE_DELIVERY=true` |
| `gateway` | Caddy: HTTPS certificate for `SITE_HOST`, static UI, `/api/*` proxy, `/branding/` files |
| `routing` | OSRM road routing on the internal network (`http://routing:5000`), health-checked |
| `backup` | Hourly verified `pg_dump` into `BACKUP_DIR`; unhealthy if no success for 2 hours |
| `routing-download`, `routing-crop`, `routing-prepare` | One-off road-data preparation (`--profile routing-setup`) |

The web image is the live build (`npm run build`): no demo mode. LIFF ID, notice, contact phone, service hours and the municipality profile reach the browser at runtime through `/api/config`, so one image works for any municipality. `MUNICIPAL_CONTACT_PHONE` is the starting value; once an administrator sets the phone in **การตั้งค่าระบบ** (FR-054), the saved number is used instead.

## Server size

Measured on 4 December 2026 with the Thailand extract from Geofabrik (331 MB):

| Item | Measured |
| --- | --- |
| Road-data preparation, whole Thailand | Killed at about 3 GB with a 3.76 GB memory limit: needs **more than 4 GB**; not measured further |
| Road-data preparation, northern Thailand (`ROUTING_BBOX=97.3,17.0,101.5,20.5`, 60 MB) | About 1.2 GB peak, 50 seconds; 0.8 GB of routing files |
| Running routing server (northern Thailand) | About 0.3 GB |

Recommended: **2 vCPU, 4 GB RAM, 40 GB disk** with `ROUTING_BBOX` set to the municipality's region. Without `ROUTING_BBOX` (all of Thailand) use at least **8 GB RAM**, or prepare the routing data on a larger machine and copy the `routing_data` volume. Add disk for backups if `BACKUP_DIR` is local before syncing off-host. Host the server in Thailand where possible (patient data, PDPA).

## Inputs needed before cutover

All values go only into the private `.env.production` on the host (template: `deploy/production.env.example`). Never commit it or paste values into chat or documents.

1. Permanent hostname with DNS pointing at the host; ports 80 and 443 open.
2. Municipality-owned LINE Login channel ID and LIFF ID (same provider as the Messaging API channel). Set the LIFF endpoint URL to `https://<SITE_HOST>/booking`.
3. Approved privacy notice text and version. The municipal contact phone is optional here: the administrator can set it in the admin settings after start-up (FR-054).
4. Routing: the bundled service (`OSRM_URL=http://routing:5000`, recommended) with `ROUTING_BBOX` covering the service area and every supported hospital, or another approved HTTPS OSRM-compatible provider. The public OSRM demo server only triggers a warning, but is not an approved production provider.
5. Backup storage outside the server for `BACKUP_DIR` (network share or a folder synchronised off-host), with restricted access.
6. Municipality profile (FR-052): full, short and area names, map starting point (`latitude,longitude`), and optionally a logo placed in `deploy/branding/` and referenced as `MUNICIPALITY_LOGO_URL=/branding/<file>`.
7. Approved master data (depot, service hours, hospitals, service villages, closures, and the contact phone if it differs from the deployment value) and real staff/driver accounts, entered through the admin screens after start-up.

## Preflight

The preflight checks names and formats only and never prints values:

- every required setting is present;
- `SITE_HOST`, `PUBLIC_APP_URL` and `FRONTEND_ORIGIN` are the same HTTPS origin and not a tunnel, localhost or example host;
- the LIFF ID belongs to the LINE Login channel;
- the notice version is not a demo/development/test value; the contact phone, if given, is a Thai number (if absent, a `SET_IN_ADMIN` warning reminds you to set it in the admin settings);
- `OSRM_URL` is HTTPS, or exactly the bundled `http://routing:<port>`;
- `ALLOW_ADMIN_SEED`, `ALLOW_SYNTHETIC_SEED` and `VITE_DEMO_MODE` are absent or `false`;
- `ALLOW_LINE_DELIVERY` is `true` or `false`; `true` requires a Messaging token and still prints a warning;
- the database URL is PostgreSQL with a strong password;
- the municipality profile is set explicitly and valid (names without markup, a map point in Thailand, an HTTPS or `/branding/` logo); the Ban Klang defaults are never assumed in production.

Run it on its own before anything else:

```sh
node --env-file=.env.production server/production-preflight.mjs
```

The Compose `preflight` service runs the same check inside the release image; `migrate` and `api` do not start if it fails. Set `ENV_FILE` to use a settings file other than `.env.production`, for example in a rehearsal.

## Cutover

Shortcut used below: `alias pt='docker compose -f compose.production.yaml --env-file .env.production'`.

1. Record the release commit; set `RELEASE_TAG` to it.
2. Build on the host: `pt build api gateway`.
3. Prepare the road data once (about 1–3 minutes download plus preparation):
   ```sh
   pt --profile routing-setup run --rm routing-download
   pt --profile routing-setup run --rm routing-crop
   pt --profile routing-setup run --rm routing-prepare
   ```
4. Start: `pt up -d`.
5. Check: `pt ps` shows `preflight` and `migrate` exited 0 and `api`, `database`, `routing`, `backup`, `gateway` healthy or running; `pt logs migrate` lists the applied migrations (001–037 on a new database); the first file appears in `BACKUP_DIR` within a minute.
6. Create the first administrator without putting the password in the command or shell history:
   ```sh
   read -rs STAFF_PASSWORD && export STAFF_PASSWORD
   pt run --rm -e STAFF_USERNAME=<username> -e STAFF_NAME='<display name>' -e STAFF_ROLE=admin -e STAFF_PASSWORD \
     migrate node scripts/database/create-staff.mjs
   unset STAFF_PASSWORD
   ```
7. Sign in at `https://<SITE_HOST>/staff/login` and enter, in **การตั้งค่าระบบ**: the depot first (on a new database this creates the service settings; hours start at 08:00–16:00), then service hours, hospitals, villages, closures and **เบอร์โทรติดต่อเทศบาล** (required before go-live if `MUNICIPAL_CONTACT_PHONE` was left empty: citizens who decline consent are shown this number, FR-003); then vehicles, drivers, working windows and staff accounts. Load only approved data; never run the seed import.
8. Smoke checks over HTTPS: `/api/health`, `/api/config` (LIFF ID present, LINE enabled, correct municipality and hours), `/booking`, `/staff/login`, sign-in for each staff role, a schedule proposal for a test request (proves routing), and a LINE sign-in on Android and iPhone through `https://liff.line.me/<LIFF_ID>`.
9. Run a restore test ([OPERATIONS.md](OPERATIONS.md) section 3) and record it in the cutover record ([NEW-MUNICIPALITY.md](NEW-MUNICIPALITY.md) section 7).
10. Update **Live access by role** in the root `README.md` with the permanent links.

Keep `ALLOW_LINE_DELIVERY=false` until the municipality explicitly authorizes real LINE messages; then follow [OPERATIONS.md](OPERATIONS.md) section 5.

## Rollback

- **Application only:** set `RELEASE_TAG` back to the previous tag and run `pt up -d` again. Images are tagged per release, so keep the previous tag on the host.
- **Schema:** migrations are forward-only in production. `db:rollback` refuses populated databases on purpose. Restore from the pre-release backup into a new database if a schema rollback is unavoidable, after checking the down-script limits in the [integration plan](../plans/INTEGRATION-PLAN.md#apply-and-verify).
- Never delete the `production_database` volume.

## Verified rehearsals

**25 December 2026, release candidate for v1.1.2 (images only):** the production `api` and `web` images built; with fictional settings the preflight passed (only the `SET_IN_ADMIN` warning), 001–037 were applied to an empty database, the first administrator was created and signed in, and the administrator endpoints answered. Compose, routing, backup, restore and HTTPS were not repeated; see 11 December.

**11 December 2026, release candidate `aae77e1`:** a separate Compose project (`-p pt-rehearsal`) with fictional settings on Docker Desktop, removed afterwards. The preflight passed with only the `SET_IN_ADMIN` contact-phone warning; `api` and `gateway` images built; routing setup with `ROUTING_BBOX=98.8,18.4,99.2,18.7` took 2 min 43 s (download, crop, prepare); `migrate` applied **001–026**; `api`, `database`, `backup` healthy and `routing` running; OSRM returned a route from inside the API container (15.6 min, 14.5 km); the documented first-admin command created an account that signed in (`/api/auth/me` role `admin`) and read `/api/admin/service-data` on an empty database (no demo records); `/api/config` showed the municipality profile, LIFF ID and LINE enabled; backups were written every interval; `restore.sh` verified SHA-256 and restored all tables and 26 migrations into a new database. Still not run: the HTTPS gateway (needs a real hostname) and a LINE sign-in through LIFF on the production host. On Windows Git Bash, prefix the restore command with `MSYS_NO_PATHCONV=1` (otherwise `/scripts/restore.sh` is rewritten and nothing runs); a Linux server needs nothing extra.

**4 December 2026:** a separate Compose project with fictional settings on Docker Desktop: preflight blocked a demo-like configuration; with valid settings the routing setup (download, crop, prepare) completed, `migrate` applied 001–023 (024 and 025 were added later and are covered by the migration tests, not by this rehearsal), `api`, `database`, `routing` and `backup` became healthy, the API received an OSRM route from `http://routing:5000`, hourly-style backups rotated at `BACKUP_KEEP`, `restore.sh` verified SHA-256 and restored into a new database, the first-admin command created an account that could sign in, and `reset-staff-password.mjs` refused to run without a terminal. The HTTPS gateway was not run because it needs a real hostname for its certificate.

## Trial and production

The trial (web on Vercel, API on Render, PostgreSQL on Supabase; fictional data) and this production stack run the same system. Install the same Git commit that was last tested on the trial.

**The same in both**

| Item | Both use |
| --- | --- |
| Code | One Git commit (production: `RELEASE_TAG`; trial: GitHub `main`) |
| Node.js | 22 (`engines` in `package.json`, the Docker image, CI) |
| Web | `npm run build` (no demo mode; map tiles and place search use the built-in defaults) |
| API start | `npm start` = `node --experimental-strip-types server/index.mjs` (the Docker image runs the same command) |
| Database schema | The same `database/migrations` files |
| LINE messages | Sent by the API itself every 15 seconds, only when `ALLOW_LINE_DELIVERY=true` and `LINE_CHANNEL_ACCESS_TOKEN` are set |
| Driver days ahead | Created by the API every hour (FR-055) |

**Different on purpose**

| Item | Trial | Production |
| --- | --- | --- |
| Hosting | Vercel (web) + Render (API) | One server: Caddy gateway + API container |
| Road routing | Public FOSSGIS OSRM server (trial only) | Own OSRM (`http://routing:5000`). Same OSRM software and car profile; times can differ by a few minutes because the road data date differs |
| Database | Supabase | PostgreSQL 17 + PostGIS container |
| Migrations | Run by hand (`npm run db:migrate`) before pushing code | Run automatically by the `migrate` job at every start |
| Backups | Supabase's own | Hourly verified dumps (`backup`) |
| Preflight | Not run | Must pass before migrations and the API start |
| Always on | Render's free plan sleeps when idle | Always on |
| Data | Fictional test data | Starts empty; the municipality's administrator enters master data (villages and hospitals can be loaded with `scripts/database/master-data.mjs apply`). Never copy trial bookings or accounts |

**Settings: copy from the trial or set new**

- **Same meaning, the municipality's own values:** `MUNICIPALITY_*`, `MUNICIPAL_CONTACT_PHONE`, `PRIVACY_NOTICE_TEXT`, `ALLOW_LINE_DELIVERY`, `LINE_CHANNEL_ACCESS_TOKEN`, `LINE_LOGIN_CHANNEL_ID`, `LINE_LIFF_ID` (the municipality's own LINE channel and LIFF app, NEW-MUNICIPALITY 6.1.1).
- **Always new for production:** `SITE_HOST`, `PUBLIC_APP_URL`, `FRONTEND_ORIGIN`, `POSTGRES_PASSWORD`, `OSRM_URL=http://routing:5000`, and an approved `PRIVACY_NOTICE_VERSION` (the preflight refuses development versions).
- **Never in production:** `ALLOW_ADMIN_SEED`, `ALLOW_SYNTHETIC_SEED`, `VITE_DEMO_MODE` (the preflight refuses them) and `OSRM_FALLBACK_ESTIMATE` (it replaces real road times with straight-line guesses).

## Not covered by the stack

- Uptime monitoring and alert delivery outside the server (point a monitor at `/api/health`; see [OPERATIONS.md](OPERATIONS.md)).
- Encryption and retention of off-host backups (owner decisions O-04/O-07).
- Automatic retention/anonymisation of personal data: needs the municipality's approved policy (SRS 5.3, O-04).
