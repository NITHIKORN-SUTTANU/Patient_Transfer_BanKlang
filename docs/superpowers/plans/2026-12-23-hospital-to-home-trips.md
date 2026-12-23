# Hospital-to-Home Trips Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Citizens can book a vehicle from hospital to home, using the same booking, approval, assignment and driver flow as trips to hospital.

**Architecture:** Add one `direction` value to bookings and schedules, defaulting to `TO_HOSPITAL`. The scheduling code calculates forward from the collection time for `TO_HOME` and backward from the appointment for `TO_HOSPITAL`. Statuses, commands and API routes stay the same; screens and messages choose wording by direction.

**Tech Stack:** React + TypeScript, Node API (`.mjs`), PostgreSQL/PostGIS, Node test runner, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-23-hospital-to-home-trips-design.md`

## Global Constraints

- Direction values are exactly `TO_HOSPITAL` and `TO_HOME`. A missing direction always means `TO_HOSPITAL`.
- One hourly limit (FR-057, default 1) counts both directions together. Do not add a direction filter to either hour count.
- No building/ward field anywhere.
- 48-hour notice, whole-hour slots, service hours, closures and driver hours apply to `appointment_at` in both directions.
- `pickup_address`, `pickup_point` and `village_id` always mean the patient's home. `appointment_at` always means the time the citizen chose.
- `origin_to_pickup_seconds` / `originToPickup` is always the first leg (start point to where the patient is collected). `pickup_to_hospital_seconds` / `pickupToHospital` is always the second leg (with the patient on board). Keep the names; add a comment.
- Existing `TO_HOSPITAL` results, wording and tests must not change, except tests that list exact response or snapshot keys.
- Product text is Thai. Reuse existing components and styles.
- Never edit an applied migration. Do not commit, push or deploy without the owner's authorization; the commit steps below need it once at the start.
- Keep `ALLOW_LINE_DELIVERY=false`.
- Database, API and integration tests need Docker running and `npm run db:start`.

## Review Focus

1. A direction changed after a time was picked: the time must be cleared, and the other entered details kept. (Task 4)
2. A same-hour booking in the other direction: the second must be refused as full. (Task 3)
3. A home address with no map pin: the driver still gets the hospital map, and is told to phone about the home. (Task 6)
4. A trip after a return trip must not start "from the hospital" the patient has just left. (Tasks 1, 2, 5)
5. A message queued before the update has no direction: it must still read as a trip to hospital. (Task 3)

## Files

| File | Responsibility |
| --- | --- |
| `src/domain/direction.ts` (new) | `TripDirection` type, `tripDirection()`, all shared Thai wording by direction |
| `src/domain/scheduling.ts` | Both time calculations and the location after each trip |
| `database/migrations/036_trip_direction.{up,down}.sql` (new) | Columns, time checks, chain guard, message keys |
| `server/repository.mjs`, `app.mjs`, `destination.mjs`, `readiness.mjs`, `dispatch-review.mjs` | Intake, routing, response, refusals |
| `server/notification-messages.mjs` | LINE wording |
| `server/booking-lists.mjs`, `admin.mjs`, `daily-manifest.mjs`, `manifest-files.mjs`, `monthly-report.mjs` | Lists and reports |
| `src/components/DirectionLabel.tsx` (new) | The one direction label used by every role |
| `src/pages/*`, `src/components/*` | Citizen, dispatcher, driver and administrator screens |

---

### Task 1: Direction and time calculation

**Files:**
- Create: `src/domain/direction.ts`
- Modify: `src/domain/scheduling.ts` (`BookingRequest`, `calculateSchedule`, `validateReservations`)
- Test: `tests/scheduling.test.mjs`

**Interfaces:**
- Produces: `type TripDirection = 'TO_HOSPITAL' | 'TO_HOME'`; `tripDirection(value: unknown): TripDirection` (returns `TO_HOME` only for that exact value, otherwise `TO_HOSPITAL`); `BookingRequest.direction?: TripDirection`.

- [ ] **Step 1: Write the failing tests** in `tests/scheduling.test.mjs`

```js
function homeInput(id = 'home', time = '14:00', overrides = {}) {
  const base = input(id, time)
  return { ...base, request: { ...base.request, direction: 'TO_HOME' },
    originToPickup: { fromId: 'depot', toId: 'hospital', minutes: 15 },
    pickupToHospital: { fromId: 'hospital', toId: 'pickup', minutes: 35 }, ...overrides }
}
test('FR-058 a trip home is collected at exactly the chosen time and calculated forward', () => {
  const s = calculateSchedule(homeInput('home', '14:00', { pickupWaitingMinutes: 10 }), calendar)
  assert.deepEqual([s.departureAt, s.pickupAt, s.arrivalAt, s.readyAt].map(v => Date.parse(v)),
    ['13:45', '14:00', '14:45', '14:45'].map(c => Date.parse(stamp(c))))
})
test('FR-058 a trip home may finish after closing on the same day but not on the next day', () => {
  assert.equal(confirmReservation(context(), homeInput('home', '16:00'), now).ok, true)
  const late = homeInput('home', '16:00', { pickupToHospital: { fromId: 'hospital', toId: 'pickup', minutes: 481 } })
  assert.deepEqual(codes(confirmReservation(context(), late, now)), ['HOURS'])
})
test('FR-058 the route of a trip home must be start, hospital, home', () => {
  const wrong = homeInput('home', '14:00', { originToPickup: input().originToPickup, pickupToHospital: input().pickupToHospital })
  assert.deepEqual(codes(confirmReservation(context(), wrong, now)), ['INVALID'])
})
test('FR-058 after a trip home the next trip starts from the depot, not the hospital', () => {
  const ctx = reserve(context(), homeInput('first', '09:00'))
  assert.equal(confirmReservation(ctx, input('second', '11:00'), now).ok, true)
  const refused = confirmReservation(ctx, chained('11:00'), now)
  assert.equal(refused.ok, false)
  assert.ok(codes(refused).includes('LOCATION'))
})
test('FR-058 a trip home may start from the hospital where the previous trip ended', () => {
  const ctx = reserve(context(), input('first', '09:00'))
  const next = homeInput('second', '11:00', { origin: { kind: 'previous_hospital', locationId: 'hospital', previousTripId: 'first' },
    originToPickup: { fromId: 'hospital', toId: 'hospital', minutes: 0 } })
  assert.equal(confirmReservation(ctx, next, now).ok, true)
})
test('FR-058 the one-hour gap applies across directions', () => {
  const ctx = reserve(context(), input('first', '09:00'))
  assert.ok(codes(confirmReservation(ctx, homeInput('second', '09:30'), now)).includes('CONFLICT'))
})
```

- [ ] **Step 2:** Run `npm run test:domain`. Expected: the new tests fail; all earlier tests pass.
- [ ] **Step 3:** Create `src/domain/direction.ts` with the type and `tripDirection`.
- [ ] **Step 4:** Implement in `calculateSchedule`. For `TO_HOME`: `pickup = appointment`, `arrival = pickup + waiting + second leg`, `departure = pickup − first leg`, `ready = arrival`; expected endpoints are origin → `hospitalId` → `pickupId`. The lead-time, closure, service-hours and same-day checks stay shared. Leave the `TO_HOSPITAL` arithmetic as it is.
- [ ] **Step 5:** In `validateReservations`, when building `effective`, set the trip's end location (`schedule.hospitalId`) to `request.pickupId` for `TO_HOME`. The existing depot-return rule then allows a depot start and refuses a hospital start.
- [ ] **Step 6:** Run `npm run test:domain` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 7:** Commit `feat: calculate hospital-to-home trips from the collection time (FR-058)`.

### Task 2: Migration 036

**Files:**
- Create: `database/migrations/036_trip_direction.up.sql`, `database/migrations/036_trip_direction.down.sql`
- Test: `tests/database.test.mjs`

**Interfaces:**
- Produces: `bookings.direction`, `schedules.direction` (both `text NOT NULL DEFAULT 'TO_HOSPITAL'`, limited to the two values); `direction` accepted in `notifications.message_data` and `dispatcher_alerts.message_data`.

- [ ] **Step 1: Write the failing test** `FR-058 direction migration keeps existing trips and checks trips home`, following the seeded inserts used by the overlap tests in that file. Assert:
  - a booking and a schedule inserted without a direction read back `TO_HOSPITAL`;
  - an unknown direction is refused with `23514`;
  - a `TO_HOME` schedule with `pickup_at = appointment_at`, `departure_at = pickup_at − first leg` and `arrival_at = ready_at = pickup_at + waiting + second leg` is accepted;
  - the same schedule with `pickup_at` one minute later is refused with `23514`;
  - a `TO_HOSPITAL` schedule using the `TO_HOME` times is refused with `23514`;
  - a committed schedule whose direction differs from its booking is refused with `23514`;
  - a `previous_hospital` schedule naming a `TO_HOME` trip as the preceding trip is refused with `Invalid chained resource departure`;
  - rollback is refused while a `TO_HOME` booking exists, and succeeds without one.
- [ ] **Step 2:** Run `npm run test:database`. Expected: the new test fails on the missing column.
- [ ] **Step 3: Write the up migration.**
  - Add both columns.
  - Replace the arrival check. It is unnamed in migration 001 and the pickup check was already replaced in 002, so find it the way 002 does, by `pg_get_constraintdef(oid) LIKE '%(arrival_at =%'` with `INTO STRICT`. Confirm the match against the real definition first.
  - Replace `schedules_pickup_with_waiting`.
  - New named checks:

```sql
ADD CONSTRAINT schedules_arrival_by_direction CHECK (CASE direction
  WHEN 'TO_HOME' THEN arrival_at = pickup_at + pickup_waiting_seconds * interval '1 second' + pickup_to_hospital_seconds * interval '1 second'
  ELSE arrival_at = appointment_at - interval '20 minutes' END),
ADD CONSTRAINT schedules_pickup_by_direction CHECK (CASE direction
  WHEN 'TO_HOME' THEN pickup_at = appointment_at
  ELSE pickup_at = arrival_at - pickup_to_hospital_seconds * interval '1 second' - pickup_waiting_seconds * interval '1 second' END)
```

  - `CREATE OR REPLACE VIEW effective_reservations`: same columns as now, with `effective_hospital_location_id` NULL for a `TO_HOME` schedule. `guard_srs_chain` then refuses it as a preceding trip without being changed.
  - `CREATE OR REPLACE FUNCTION guard_schedule_commit`: copy the **latest** body (migration 031) and add `OR b.direction<>NEW.direction` to the existing `Schedule snapshot does not match booking` check.
  - Recreate the two message-key checks from migration 026 with `'direction'` added.
- [ ] **Step 4: Write the down migration.** First raise an exception if any `TO_HOME` booking exists. Then restore the previous checks, view and function, and drop the columns. Remove `direction` from stored message data only if the history trigger allows it; otherwise also refuse rollback while such rows exist.
- [ ] **Step 5:** Run `npm run test:database`. Expected: PASS.
- [ ] **Step 6:** Run `npm run test:api` with the server code still unchanged. Expected: PASS. This proves the old code works with the new schema.
- [ ] **Step 7:** Commit `feat: store trip direction (migration 036)`.

### Task 3: API, messages and reports

**Files:**
- Modify: every `server/` file in the table above
- Test: `tests/api.test.mjs`, `tests/message-policy.test.mjs`, `tests/monthly-report.test.mjs`

**Interfaces:**
- Consumes: `tripDirection` (Task 1), columns (Task 2).
- Produces: `direction` on every booking response, `/driver/history`, `/driver/missed` and the administrator trip list; `hospitalLatitude`, `hospitalLongitude` (numbers) on booking responses for drivers and dispatchers, from the booking's hospital location snapshot; `direction` in message data; monthly group dimension `direction`.

- [ ] **Step 1: Write the failing API tests** as one subtest, `FR-058 hospital-to-home bookings`:
  - `POST /bookings` without `direction` returns `direction: 'TO_HOSPITAL'`;
  - `direction: 'HOME'` returns 400 with `field: 'direction'`;
  - with the limit at 1, a `TO_HOME` booking at 14:00 makes a `TO_HOSPITAL` booking at 14:00 fail with `BOOKING_HOUR_FULL`, the reverse order fails the same way, and `/booking-slots` (use the real route name) lists hour 14 as full;
  - after approval, scheduling and assignment, `schedule.pickupAt` equals `appointmentAt`, and the router was called for start → hospital, then hospital → home;
  - the driver completes every step to `COMPLETED`, and the resource holds and Start Trip readiness work as they do for a trip to hospital;
  - destination revision after pickup is refused with 409 for `TO_HOME`;
  - scheduling a later trip with `originKind: 'previous_hospital'` after the return trip is refused with 409;
  - a dispatcher's time change to 15:00 moves `pickupAt` to 15:00;
  - duplicate review does not list a booking of the other direction;
  - another citizen gets 403 and an unassigned driver gets 403 on the booking.
- [ ] **Step 2: Write the failing message tests:** for every citizen event, a `TO_HOME` message never contains `ไปโรงพยาบาล`, `ถึงโรงพยาบาล` or `วันนัด`; handover reads `ผู้ป่วยเดินทางถึงบ้านเรียบร้อยแล้ว ขอบคุณที่ใช้บริการ`; the time lines read `วันเดินทางกลับ:` and `คาดว่าจะถึงบ้าน:`; data without `direction` renders exactly as today.
- [ ] **Step 3: Write the failing report test:** a cohort of two `TO_HOSPITAL` and one `TO_HOME` gives `direction` groups of 2 and 1 whose total equals the summary, labelled `บ้าน → โรงพยาบาล` and `โรงพยาบาล → บ้าน`.
- [ ] **Step 4:** Run `npm run test:api`, `npm run test:messages`, `npm run test:reports`. Expected: the new tests fail.
- [ ] **Step 5: Intake.** `createBooking` accepts optional `direction` and stores it. Leave both hour counts unfiltered.
- [ ] **Step 6: Scheduling.** `buildScheduleInput` and `inputFromSchedule` set `request.direction` and the leg endpoints; `buildScheduleInput` routes start → hospital → home for `TO_HOME`; `saveSchedule` stores the direction.
- [ ] **Step 7: Refusals.** `reviseDestination` refuses `TO_HOME` (409, `Destination revision is not available for trips home`), and the dispatcher error map gets Thai text for it. `requireChainedOrigin` requires the preceding schedule to be `TO_HOSPITAL`. The `dispatchReview` candidate query matches direction.
- [ ] **Step 8: Responses and lists.** Add the fields named under Interfaces. The daily manifest gets a `ทิศทาง` column in both xlsx and pdf, and its destination and arrival columns must not call the home a hospital.
- [ ] **Step 9: Messages and report.** `messageSnapshot` stores `direction`; wording for `TO_HOME` is an override table over the existing texts, covering the citizen, driver and dispatcher audiences. Add the monthly group dimension.
- [ ] **Step 10:** Run the three commands again, plus `npm run lint`. Expected: PASS.
- [ ] **Step 11:** Commit `feat: hospital-to-home bookings in the API, messages and reports (FR-058)`.

### Task 4: Citizen screens

**Files:**
- Create: `src/components/DirectionLabel.tsx`
- Modify: `src/domain/direction.ts`, `src/services/booking.ts`, `src/services/citizenApi.ts`, `src/services/citizenSession.ts`, `src/services/dispatcherApi.ts` (`ApiBooking`, `viewBooking`, `bookingStatusLabel`), `src/data/seed.ts` (`Booking`), `src/pages/BookingPage.tsx`, `src/components/AppointmentPicker.tsx`, `BookingSummaryCard.tsx`, `BookingTripTimeline.tsx`, `src/services/demoApiBackend.ts`
- Test: `tests/citizen-api.spec.ts`, `tests/accessibility.spec.ts`

**Interfaces:**
- Produces: `directionLabels: Record<TripDirection, string>` = `บ้าน → โรงพยาบาล`, `โรงพยาบาล → บ้าน`; `<DirectionLabel direction={...} />`; `BookingDetails.direction: TripDirection`; `Booking.direction?: TripDirection`; `bookingStatusLabel` and the exported `tripStatusLabel(status: string, direction?: TripDirection): string` choose wording by direction.

`TO_HOME` status wording: `IN_TRANSIT` = `กำลังเดินทางกลับบ้าน`, `COMPLETED` = `ส่งผู้ป่วยถึงบ้านแล้ว`, `ABORTED` = `ยุติการเดินทางโดยไม่ส่งถึงบ้าน`. Other statuses are unchanged.

- [ ] **Step 1: Write the failing tests** in `tests/citizen-api.spec.ts`:
  - `เริ่มจองรถ` opens `/booking/direction` with two buttons named by `directionLabels`; choosing one opens the privacy notice;
  - a full `โรงพยาบาล → บ้าน` booking shows `เวลาที่ให้ไปรับที่โรงพยาบาล`, uses home wording instead of `จุดรับ` in the address section, shows the direction first on review, and posts `direction: 'TO_HOME'`;
  - a `บ้าน → โรงพยาบาล` booking posts **no** `direction` key, so the new web page works with the old API during a deployment;
  - going back and changing direction keeps name, phone, hospital, date and address, and clears the time;
  - opening `/booking/patient` directly without a direction chosen goes to `/booking/direction`;
  - using a saved profile keeps the chosen direction;
  - status, list and timeline of a `TO_HOME` booking show the label and the wording above.
- [ ] **Step 2:** Run `npx playwright test tests/citizen-api.spec.ts`. Expected: the new tests fail.
- [ ] **Step 3:** Implement. Add the `direction` screen before `privacy`; the three-step progress bar is unchanged. `AppointmentPicker` takes `direction`; for `TO_HOME` its titles refer to the collection time and it omits the "choose the slot before your appointment" note. Home page headings that say only "to hospital" become neutral (`จองรถรับส่งผู้ป่วย`).
- [ ] **Step 4:** Demo mode: the demo backend stores and returns `direction`, using the forward times for `TO_HOME`.
- [ ] **Step 5:** Update existing citizen specs, including the integration specs, to pass through the direction step with one shared helper in `tests/helpers/`.
- [ ] **Step 6:** Run `npx playwright test tests/citizen-api.spec.ts tests/accessibility.spec.ts --workers=1`, `npm run typecheck`, `npm run lint`. Expected: PASS.
- [ ] **Step 7:** Commit `feat: citizens choose the trip direction first (FR-058)`.

### Task 5: Dispatcher and administrator screens

**Files:**
- Modify: `src/pages/DispatcherPage.tsx`, `src/domain/capacity.ts` (`computeBackwardBlockedWindow`), `src/services/dispatcherApi.ts` (`precedingTrips`), `src/components/ApiDispatchAssignment.tsx`, `DispatchAssignment.tsx`, `DispatcherOperations.tsx`, `DailyDispatchMapView.tsx`, `VehicleTimelineView.tsx`, `ScheduleOverlapNotice.tsx`, `AdminTripList.tsx`
- Test: `tests/dispatcher-api.spec.ts`, `tests/admin-api.spec.ts`, `tests/scheduling.test.mjs`

**Interfaces:**
- Consumes: `DirectionLabel`, `tripStatusLabel`, `Booking.direction`.
- Produces: `computeBackwardBlockedWindow(appointmentAt, { …existing options, direction?: TripDirection })`.

- [ ] **Step 1: Write the failing tests:**
  - domain: with `direction: 'TO_HOME'` and no saved schedule, the window's `pickupAt` equals the chosen time and `arrivalAt` is later; with a saved schedule, the saved times are used;
  - dispatcher: a `TO_HOME` booking shows its direction label in the request list, details, assignment, tracking, map and timeline; the time label is `เวลารับที่โรงพยาบาล`, not `นัด`; the assignment result shows `ถึงบ้าน` and does not show `ถึงโรงพยาบาลก่อนนัด 20 นาที`;
  - dispatcher: a `TO_HOME` trip is not offered as a preceding trip to start from, and `เปลี่ยนโรงพยาบาลหลังรับผู้ป่วย` is not offered for it;
  - admin: trip history shows the direction and `ส่งผู้ป่วยถึงบ้านแล้ว`.
- [ ] **Step 2:** Run `npm run test:domain` and `npx playwright test tests/dispatcher-api.spec.ts tests/admin-api.spec.ts`. Expected: the new tests fail.
- [ ] **Step 3:** Implement. `precedingTrips` excludes `TO_HOME` rows. Pass `direction` at every `computeBackwardBlockedWindow` call. The combined status filters use wording that fits both directions.
- [ ] **Step 4:** Run the same commands, `npm run typecheck` and `npm run lint`. Expected: PASS.
- [ ] **Step 5:** Commit `feat: staff screens show the trip direction (FR-058)`.

### Task 6: Driver screens

**Files:**
- Modify: `src/services/driverApi.ts`, `src/services/dispatcherApi.ts` (`viewBooking` hospital coordinates), `src/pages/DriverPage.tsx`, `src/components/DriverTripDetails.tsx`, `DriverNavigation.tsx`, `DriverHistory.tsx`, `DriverFutureTrips.tsx`
- Test: `tests/driver-api.spec.ts`

**Interfaces:**
- Consumes: `hospitalLatitude`, `hospitalLongitude` (Task 3).
- Produces: `driverLabel(phase: DriverPhase, direction?: TripDirection): string`; `DriverNavigation` gains `target: 'home' | 'hospital'` for its labels and error text.

`TO_HOME` actions: `patient_onboard` = `ออกเดินทางกลับบ้าน`; `going_to_hospital` = `ส่งผู้ป่วยถึงบ้านแล้ว`. Earlier actions are unchanged.

- [ ] **Step 1: Write the failing tests:**
  - today's card, details, other-day trips, missed trips and history show the direction label;
  - `TO_HOME` details list start, hospital, home in that order, without `ควรถึงก่อนเวลานัด 20 นาที`;
  - the first map button opens Google Maps with the **hospital** coordinates and the last with the **home** coordinates;
  - with no home pin, the hospital map button remains and the home stop asks the driver to phone for directions;
  - the last action button is `ส่งผู้ป่วยถึงบ้านแล้ว`, posts `CONFIRM_HANDOVER`, and history then says the same;
  - a `TO_HOSPITAL` trip renders as it does today.
- [ ] **Step 2:** Run `npx playwright test tests/driver-api.spec.ts`. Expected: the new tests fail.
- [ ] **Step 3:** Implement. The map pop-up state holds the booking and the target (`home` or `hospital`), not only the booking id. Add `direction` to `historyFields`.
- [ ] **Step 4:** Run the same command, `npm run typecheck` and `npm run lint`. Expected: PASS.
- [ ] **Step 5:** Commit `feat: driver screens for hospital-to-home trips (FR-058)`.

### Task 7: Complete flow, SRS and guides

**Files:**
- Create: `tests/hospital-to-home-postgres.spec.ts`
- Modify: `package.json` (`test:direction:integration`, same form as `test:destination:integration`), `docs/requirements/SRS.md`, `docs/requirements/SRS-TH.md`, `docs/guides/USER-GUIDE.md`, `docs/guides/API.md`, `docs/guides/DATABASE.md`, `docs/plans/INTEGRATION-PLAN.md`

- [ ] **Step 1:** Write one browser test on real PostgreSQL using `startOperationalTestApi`: citizen books `โรงพยาบาล → บ้าน` at 14:00; a second booking at 14:00 shows the hour as full; dispatcher approves and assigns; driver completes each step; the citizen's status reads `ส่งผู้ป่วยถึงบ้านแล้ว`; the database has the booking `COMPLETED` with `pickup_at = appointment_at`.
- [ ] **Step 2:** Run `npm run test:direction:integration`. Expected: PASS.
- [ ] **Step 3:** Update both SRS editions with identical IDs and numbers. Add **FR-058** and acceptance scenario **TC-C07**. Revise the exclusions and scope (including the sentence after FR-051 that puts hospital-to-home booking outside scope), FR-015 to FR-021, FR-032, FR-037, FR-038, FR-051, and FR-057 to say the limit counts both directions together. Update the message and report rules and the change-date line.
- [ ] **Step 4:** Update the guides, and add a short entry at the top of **Resume here**.
- [ ] **Step 5: Full check.** Run `npm run typecheck`, `npm run lint`, `npm run test:domain`, `npm run test:database`, `npm run test:api`, `npm run test:messages`, `npm run test:reports`, `npm run test:ui`, then the `:integration` scripts for citizen, destination, configuration, reassignment, collision, messages and reports. Report any failure with its output.
- [ ] **Step 6:** Commit `docs: hospital-to-home trips in the SRS and guides (FR-058)`.
- [ ] **Step 7: Release note for the owner.** Before any push: confirm the Supabase database URL, run `npm run db:migrate`, then authorize the push. The migration works with the code now live, so there is no need to stop the service.
