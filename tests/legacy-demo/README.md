# Legacy prototype demo specs (retired 1 December 2026)

These specs were written for the original prototype store (`demoStore`, key `ban-klang-transit:demo:v1`) and controls that have since been replaced by the API-backed screens. Against the current demo build 99 of 111 failed for that reason, not because of product regressions.

They are kept for reference and excluded from every Playwright config. Current coverage:

- `npm run test:ui` — intercepted API tests for every role, navigation and staff sign-in.
- `npm run test:*:integration` — real API and PostgreSQL journeys.
- `npm run test:demo` — the demo smoke suite (`tests/demo-smoke.spec.ts`) against `vite --mode demo`.

Do not re-enable a spec here without rewriting it against the current UI and demo API backend.
