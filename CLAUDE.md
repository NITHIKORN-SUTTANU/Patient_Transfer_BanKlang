# Project instructions

Patient transfer booking for Thai municipalities (Ban Klang first). Citizens book through LINE OA → LIFF → the booking screens. Dispatchers, drivers and administrators use the authenticated web application.

## Start each task

1. Use the `caveman` skill for chat replies if it is installed. Code, commits, documentation and product text stay in normal language.
2. Run `git fetch` and `git status`. Two people may push to this repository: if `origin/main` is ahead, tell the owner and bring in those changes before editing. Preserve uncommitted and untracked work.
3. For recent context, read only the newest entries at the top of **Resume here** in `docs/plans/INTEGRATION-PLAN.md` (about 20 lines). The file is very large; search it for anything older.
4. Inspect the current code before assuming how a feature works. Old progress notes may be out of date.

## Requirements

- The owner changes the system often. Their latest request wins over the SRS and older documents.
- The SRS (`docs/requirements/SRS.md`, Thai: `SRS-TH.md`) records how the system should behave now. Before changing behavior, search it for the affected requirement (e.g. `FR-057`). Do not read the whole file.
- If a request conflicts with the SRS, say which rule changes in one or two sentences, then do it. Ask first only if the change could lose data, weaken privacy or access control, or break existing bookings.
- When behavior changes, update code, tests and both SRS editions in the same change. Keep requirement IDs, numbers and acceptance criteria identical in both languages. Give new rules new IDs; never reuse an old ID.
- Changes that do not alter a rule (wording, colors, layout, bug fixes) need no SRS update.
- Never change behavior the owner did not ask to change. If the code and SRS disagree, report it and ask which is correct.
- Before tagging a release, check every SRS requirement against the code and report mismatches to the owner.

## Design

- Keep the existing design style and reuse existing components. Change screens when the owner asks; do not redesign on your own. This replaces the "final UI" wording in `docs/design/UI-BASELINE.md`.
- Product text is Thai.

## Code map

- `src/`: React frontend. `pages/` has one page per role, `components/` shared UI, `services/` API clients, `domain/` scheduling, assignment and lifecycle rules.
- `server/`: Node API, authentication, LINE and notifications.
- `database/migrations/`: numbered `.up.sql` and `.down.sql` files.
- `tests/`: `*.test.mjs` use the Node test runner; `*.spec.ts` use Playwright.
- `docs/README.md`: index of the guides.

## Checks

Run what matches the change, and report failures with their output.

| Change | Run |
| --- | --- |
| Any code | `npm run typecheck`, `npm run lint` |
| Domain rules | `npm run test:domain` |
| Screens | the affected spec, e.g. `npx playwright test tests/driver-api.spec.ts`; `npm run test:ui` for wide changes |
| API | `npm run test:api` |
| Migrations | `npm run test:database` |
| A complete flow | the matching `test:*:integration` script in `package.json` |

- `test:ui` intercepts API responses, so it does not prove that the real API or database works. API, database and integration tests need local PostgreSQL (`npm run db:start`).
- State which kind of test passed: intercepted browser, real API/PostgreSQL, or live LINE.

## Safety

- Do not commit, push, deploy, reset the workspace or delete untracked work without the owner's authorization for that action.
- Never print `.env` values or put credentials in documentation or chat. The GitHub repository is public.
- Keep `ALLOW_LINE_DELIVERY=false` unless the owner explicitly authorizes real delivery. Tests use synthetic external providers.
- Never edit an applied migration; add a new one. Preserve database volumes.
- Keep role and ownership checks on the server. Never fall back to demo records or a fake citizen identity.
- Preserve `reference_files/` and the original requirements.

## Deployment

- The trial runs on Vercel (web), Render (API) and Supabase (database). Pushing to `main` deploys web and API automatically, but does **not** run migrations.
- If a change includes a migration, tell the owner before pushing. They run `npm run db:migrate` against the current Supabase project first, after confirming the database URL is the right one.
- A company installs the final version for the municipality; see `docs/guides/DEPLOYMENT.md`.
- When a public URL, role route, staff sign-in or LIFF entry changes, update **Live access by role** in `README.md` in the same change, check that the links respond, and record any that do not.

## Finish

- After a meaningful change, add a short entry at the top of **Resume here** in `docs/plans/INTEGRATION-PLAN.md`: what changed, what was checked, and any limitation or next step. Do not create other handoff documents.
- Update `docs/guides/USER-GUIDE.md` when users will see a difference.
- Reply in concise, plain English.
