# Patient Transfer

The [main SRS v2.1](docs/requirements/SRS.md) governs requirements, system design, acceptance and real-environment go-live by 15 December 2026. The current UI is the final design; only small SRS-required additions are authorized.

อ่าน SRS ฉบับเดียวกันได้ทั้ง [ภาษาไทย](docs/requirements/SRS-TH.md) และ [ภาษาอังกฤษ](docs/requirements/SRS.md) โดยคงรหัสข้อกำหนด ตัวเลข และแผนภาพตรงกัน

Start with the [documentation index](docs/README.md). Use the [integration plan](docs/plans/INTEGRATION-PLAN.md) for actual progress and remaining work.

## Live access by role

Trial deployment (fictional data only, not for real patients): web on Vercel, API on Render, PostgreSQL on Supabase. Production runs on one server installed by the company ([Deployment](docs/guides/DEPLOYMENT.md)).

| Role | Entry point |
| --- | --- |
| Citizen or caregiver | [Open booking in LINE](https://liff.line.me/2012622841-ICLJ2q8K), also available from the LINE OA rich menu; browser entry [booking](https://patienttransferbanklang.vercel.app/booking) |
| Dispatcher | [Dispatcher dashboard](https://patienttransferbanklang.vercel.app/dispatcher) |
| Driver | [Driver dashboard](https://patienttransferbanklang.vercel.app/driver) |
| Administrator | [Admin dashboard](https://patienttransferbanklang.vercel.app/admin) |

Staff use the [shared staff sign-in](https://patienttransferbanklang.vercel.app/staff/login). Vercel forwards `/api/*` to `https://patient-transfer-banklang.onrender.com`, the owner's own Render service since 15 December 2026 (deploys automatically from GitHub `main`; the friend's former service `patient-transfer-banklang-api.onrender.com` was deleted on 15 December and returns 404). Since 14 December 2026 the site is the owner's own Vercel project (same address, deploys automatically from GitHub `main`). Checked on 15 December 2026 after the switch to the owner's Render: `/`, `/booking`, `/liff`, `/staff/login`, `/dispatcher`, `/driver`, `/admin`, `/admin/settings`, `/api/health` (queries the database) and `/api/config` return 200; `/api/config` returns LIFF `2012622841-ICLJ2q8K` with LINE login enabled; a wrong staff password returns 401 from the database. The free Render service sleeps when idle, so the first request can take 30–60 seconds unless an uptime check calls `/api/health` regularly.

The citizen LINE link opens LIFF app `2012622841-ICLJ2q8K` (the owner's channel, used for now; see [NEW-MUNICIPALITY](docs/guides/NEW-MUNICIPALITY.md) 6.1.1). Its Endpoint URL in LINE Developers must be the [trial booking endpoint](https://patienttransferbanklang.vercel.app/booking); **not yet confirmed on 12 December 2026** (it was last set to the stopped tunnel `seems-strengthening-roommates-lcd.trycloudflare.com`, which no longer responds). The former local demo and its tunnel are retired.

For local setup, follow [Local development](docs/guides/LOCAL-DEVELOPMENT.md), then consult [development](docs/guides/DEVELOPMENT.md), [API](docs/guides/API.md), [database](docs/guides/DATABASE.md) and [LINE](docs/guides/LINE-SETUP.md). Staff enter through `/staff/login`; driver accounts require a linked roster and shifts. Citizen core screens use verified LIFF/API sessions; admin accounts/resources/working windows use protected API management. Hospital/village/depot/closure settings now use protected revisioned APIs with dispatcher configuration review. Post-pickup destination changes now use a separate dispatcher preview/commit action with versioned route history. New event messages now use minimized snapshots/authenticated links and a dispatcher web-alert queue. Live LINE validation and other SRS refinements remain pending as recorded in the plan.

## Modes: Live Production vs. Standalone Interactive Demo

- **Live Production Build (`npm run build`):** Connects strictly to the authenticated API/PostgreSQL backend (`server/`). Interactive Demo Mode, `?demo=1` activation, demo role switchers, and synthetic seed shortcuts are disabled in production builds.
- **Standalone Interactive Demo (`npm run dev:demo` / `npm run build:demo`):** Sets `VITE_DEMO_MODE=true` so all 4 roles (Citizen, Dispatcher, Driver A–E, Admin) can be previewed in a browser using local storage without PostgreSQL or LINE LIFF (used for remote UAT previews).
- **Server Seed Import Guard:** `POST /api/admin/seed-import` and `POST /api/admin/seed-reset` are disabled by default (`403`) unless `ALLOW_ADMIN_SEED=true` is explicitly configured for a non-production/UAT environment. Keep `ALLOW_LINE_DELIVERY=false` unless real LINE delivery is explicitly authorized.

Original requirements and reference files are preserved. Credentials, database records and generated outputs are not documentation sources.
