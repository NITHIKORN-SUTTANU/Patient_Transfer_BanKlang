# Production deployment

Version 0.2, 4 December 2026 (municipality profile added).
One code base serves every municipality; each gets its own deployment. The Thai checklist for a new municipality is [NEW-MUNICIPALITY.md](NEW-MUNICIPALITY.md).
 Applies to the 14 December cutover and 15 December go-live (SRS section 9). Covers the deployment/configuration and release/rollback items of SRS section 6.2. Backup scheduling, outage runbooks and Thai user guides are separate deliverables and still pending.

## What the production stack is

`compose.production.yaml` runs one host with:

| Service | Role |
| --- | --- |
| `database` | PostgreSQL 17 + PostGIS, volume `production_database` |
| `preflight` | Runs `server/production-preflight.mjs`; fails closed on a non-production configuration |
| `migrate` | Applies pending migrations; runs only after preflight passes and the database is healthy |
| `api` | Node API on the internal network, health-checked at `/api/health` |
| `gateway` | Caddy: HTTPS certificate for `SITE_HOST`, static UI, `/api/*` proxy |

The web image is the live build (`npm run build`): no demo mode. LIFF ID, notice and contact phone reach the browser at runtime through `/api/config`, so one image works for any host.

The stack does **not** yet include a notification worker, scheduled backups or monitoring. Those need the owner decisions O-04/O-07 (backup storage, encryption keys, schedule, alert owner) and LINE delivery authorization.

## Inputs needed before cutover

All values go only into the private `.env.production` on the host (template: `deploy/production.env.example`). Never commit it or paste values into chat or documents.

1. Permanent hostname with DNS pointing at the host; ports 80 and 443 open.
2. Municipality-owned LINE Login channel ID and LIFF ID (same provider as the Messaging API channel). Set the LIFF endpoint URL to `https://<SITE_HOST>/booking`.
3. Approved privacy notice text and version, and the municipal contact phone.
4. Approved HTTPS routing provider (OSRM-compatible). The public OSRM demo server only triggers a warning, but is not an approved production provider.
5. Approved master data (hospitals, service villages, depot, closures) and real staff/driver accounts.
6. Municipality profile (FR-052): full, short and area names, map starting point (`latitude,longitude`), and optionally a logo placed in `deploy/branding/` and referenced as `MUNICIPALITY_LOGO_URL=/branding/<file>`. The gateway serves that folder read-only at `/branding/`.

## Preflight

The preflight checks names and formats only and never prints values:

- every required setting is present;
- `SITE_HOST`, `PUBLIC_APP_URL` and `FRONTEND_ORIGIN` are the same HTTPS origin and not a tunnel, localhost or example host;
- the LIFF ID belongs to the LINE Login channel;
- the notice version is not a demo/development/test value; the contact phone is a Thai number;
- `ALLOW_ADMIN_SEED`, `ALLOW_SYNTHETIC_SEED` and `VITE_DEMO_MODE` are absent or `false`;
- `ALLOW_LINE_DELIVERY` is `true` or `false`; `true` requires a Messaging token and still prints a warning;
- the database URL is PostgreSQL with a strong password.
- the municipality profile is set explicitly and valid (names without markup, a map point in Thailand, an HTTPS or `/branding/` logo); the Ban Klang defaults are never assumed in production.

Run it on its own before anything else:

```sh
node --env-file=.env.production server/production-preflight.mjs
```

The Compose `preflight` service runs the same check (set `ENV_FILE` to use a settings file other than `.env.production`, for example in a rehearsal) inside the release image; `migrate` and `api` do not start if it fails.

## Cutover (14 December)

1. Record the release commit; set `RELEASE_TAG` to it.
2. Build on the host: `docker compose -f compose.production.yaml --env-file .env.production build api gateway`.
3. Start: `docker compose -f compose.production.yaml --env-file .env.production up -d`.
4. Check: `docker compose ... ps` shows `preflight` and `migrate` exited 0, `api` healthy; `docker compose ... logs migrate` lists the applied migrations.
5. Create the first administrator without putting the password in the command or shell history:
   ```sh
   read -rs STAFF_PASSWORD && export STAFF_PASSWORD
   docker compose -f compose.production.yaml --env-file .env.production run --rm \n     -e STAFF_USERNAME=<username> -e STAFF_NAME='<display name>' -e STAFF_ROLE=admin -e STAFF_PASSWORD \n     migrate node scripts/database/create-staff.mjs
   unset STAFF_PASSWORD
   ```
   Then create staff, drivers, vehicles and working windows through the admin screens. Load only approved master data; never run the seed import.
6. Smoke checks over HTTPS: `/api/health`, `/api/config` (LIFF ID present, LINE enabled), `/booking`, `/staff/login`, sign-in for each staff role, and a LINE sign-in on Android and iPhone through `https://liff.line.me/<LIFF_ID>`.
7. Take and verify a backup (`pg_dump -Fc`) before accepting real requests, and record it in the cutover record.
8. Update **Live access by role** in the root `README.md` with the permanent links.

Keep `ALLOW_LINE_DELIVERY=false` until the owner explicitly authorizes real LINE messages.

## Rollback

- **Application only:** set `RELEASE_TAG` back to the previous tag and run `up -d` again. Images are tagged per release, so keep the previous tag on the host.
- **Schema:** migrations are forward-only in production. `db:rollback` refuses populated databases on purpose. Restore from the pre-cutover backup into a new database if a schema rollback is unavoidable, after checking the down-script limits in the [integration plan](../plans/INTEGRATION-PLAN.md#apply-and-verify).
- Never delete the `production_database` volume.

## Not covered yet

- Scheduled hourly backups with off-host storage and restore drills (see [Database](DATABASE.md), O-04/O-07).
- Notification worker scheduling (`npm run notifications:send`) once delivery is authorized.
- Monitoring and alert delivery, routing/LINE outage procedures, incident runbooks and Thai staff guides (SRS 6.2).
