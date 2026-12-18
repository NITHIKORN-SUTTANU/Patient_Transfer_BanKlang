# Local development

This guide sets up a developer machine and runs the checks. For production, see [Deployment](DEPLOYMENT.md). For what each test covers, see [Development](DEVELOPMENT.md).

## 1. Requirements

- Node.js 22 (the version used by CI, the production image and the trial), and `npm install` run once in the repository root
- Docker Desktop with Linux containers, running
- Chromium for the browser tests: `npx playwright install chromium`

## 2. Private settings (`.env`)

1. Copy `.env.example` to `.env`. Do not commit it; it is git-ignored.
2. Choose a local password. Use the same password in `POSTGRES_PASSWORD`, `DATABASE_URL` and `DATABASE_TEST_ADMIN_URL`. URL-encode special characters in the URLs.
3. Keep `ALLOW_LINE_DELIVERY=false`. Leave the LINE settings empty unless you are testing with an approved channel (see [LINE setup](LINE-SETUP.md)).

**If the development database volume already exists** (`patienttransfer_patient_transfer_database`), its password was set when it was first created. A new `.env` must use that same password, or the database cannot be reached. If the password is unknown, do not delete the volume: run the tests that create their own database (section 5) instead.

## 3. Database and app

```powershell
npm run db:start      # PostGIS on 127.0.0.1:54329, data kept in a named volume
npm run db:migrate    # applies database/migrations in order
npm run db:status
```

Then run the API and the frontend in two terminals:

```powershell
npm run dev:api
```

```powershell
npm run dev
```

Open the address Vite prints. Staff sign in at `/staff/login`; create the first staff accounts as described in the [API guide](API.md). `npm run db:stop` stops the database and keeps its data.

**Demo mode without a database:** `npm run dev:demo` runs every screen against an in-browser demo backend with fictional data.

## 4. Quick checks (no database needed)

```powershell
npm run typecheck
npm run lint
npm run test:domain
npm run test:preflight
npm run test:ui       # browser tests with intercepted API responses
npm run test:demo     # demo smoke suite
```

## 5. Tests against a real PostgreSQL database

These tests create and remove their own uniquely named test database through `DATABASE_TEST_ADMIN_URL`. Never point it at a production server.

**Option A: a temporary container (does not touch any existing volume).** In PowerShell:

```powershell
$pw = [guid]::NewGuid().ToString('N')
docker run -d --rm --name pt-test-pg -e POSTGRES_PASSWORD=$pw -p 127.0.0.1:54339:5432 postgis/postgis:17-3.5
$env:DATABASE_TEST_ADMIN_URL = "postgres://postgres:$pw@127.0.0.1:54339/postgres"
npm run test:database
npm run test:api
npm run test:intake
npm run test:citizen:integration   # browser + real API + PostgreSQL; run browser suites one at a time
docker rm -f pt-test-pg
```

The other `test:*:integration` suites listed in [Development](DEVELOPMENT.md) work the same way.

**Recovery and backup tests** (`test:recovery`, `test:backup`) also run `pg_dump`/`pg_restore` through `docker compose exec database`. They need port 54329 and a test database with a generated name. To run them without touching the development volume, use a separate, throwaway Compose project:

```powershell
$env:COMPOSE_PROJECT_NAME = 'pt-recovery-test'
$env:POSTGRES_PASSWORD = [guid]::NewGuid().ToString('N')
docker compose up --detach --wait database
$env:DATABASE_TEST_ADMIN_URL = "postgres://patient_transfer:$($env:POSTGRES_PASSWORD)@127.0.0.1:54329/patient_transfer"
npm run test:recovery
npm run test:backup
docker compose down -v    # removes only the pt-recovery-test project and its volume
Remove-Item Env:COMPOSE_PROJECT_NAME, Env:POSTGRES_PASSWORD, Env:DATABASE_TEST_ADMIN_URL
```

The development database must be stopped first (`npm run db:stop`), because both use port 54329. Check `$env:COMPOSE_PROJECT_NAME` before running `down -v`: without it, the command targets the development project.

## 6. What the results mean

- `test:ui` and `test:demo` use intercepted or in-browser responses. They prove the screens, not the server.
- `test:api`, `test:database` and the `*:integration` suites use the real API and PostgreSQL with synthetic LINE and routing providers.
- None of these send real LINE messages or prove live provider behaviour. Live LINE checks follow [LINE setup](LINE-SETUP.md) and need explicit authorisation.
