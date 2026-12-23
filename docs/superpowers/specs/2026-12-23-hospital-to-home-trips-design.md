# Hospital-to-home trips: design

Status: approved by the owner on 23 December 2026 with two changes: one hourly limit shared by both directions, and no building/ward field. Nothing has been built.

## Why

Some patients reach the hospital by themselves or with a relative, but that person may not be free when it is time to go home. Citizens should be able to book a vehicle ahead so the patient gets home safely.

## Goals

- A citizen chooses the direction first: **บ้าน → โรงพยาบาล** or **โรงพยาบาล → บ้าน**.
- A hospital-to-home booking stands alone. It does not need an earlier trip with us.
- The citizen enters the time to be collected at the hospital. They never enter or see a calculated travel time.
- Dispatchers, drivers and administrators can see the direction at a glance.

## Not included

- One form that books both directions, or a "book return trip" shortcut
- A "patient is ready" button; early or late changes are made by phone
- Same-day return requests
- Hospital-to-hospital trips
- Separate service hours for return trips

It would be a failure if existing home-to-hospital bookings behaved differently, or if a driver went to the wrong end first.

## Approaches considered

| Approach | Trade-off |
| --- | --- |
| **A. Direction on the existing booking (chosen by the owner)** | One list, one approval and assignment flow. Every place that says "to hospital" must be checked. |
| B. Separate return-trip system | Leaves the current flow untouched, but gives two lists and needs extra work to stop double booking. |
| C. Any place to any place | Most flexible, but a harder form and a much larger change. |

## Owner decisions

- Approach A.
- Return trips use the same service hours as now.
- The home address is filled in as in the current form.
- Both directions share one hourly limit: with the limit at 1, an hour takes one booking in total.
- No building/ward field.
- The 48-hour notice and the service hours (default latest collection 16:00) stay as they are.

## Citizen screens

```
1. เลือกเที่ยวเดินทาง   [บ้าน → โรงพยาบาล]  [โรงพยาบาล → บ้าน]
2. Privacy notice       unchanged
3. Patient              patient, hospital, date, time to be collected
4. Home and assistance  same fields, labelled as the home address
5. Review, submit       direction shown first
```

- Going back and changing direction keeps the entered details but clears the time, because its meaning changes.
- Status, list and timeline screens show the direction and use matching wording.
- Saved patient profiles work for both directions.

## Rules

| Rule | To hospital (unchanged) | To home (new) |
| --- | --- | --- |
| Meaning of the chosen time | Appointment | Collection time at the hospital |
| Planned pickup | Worked back from the appointment | Exactly the chosen time |
| Planned arrival | 20 minutes before the appointment | Pickup + waiting allowance + travel to home |
| Planned departure | Pickup − travel from start point to home | Pickup − travel from start point to hospital |
| Route | Start, home, hospital | Start, hospital, home |
| Next trip may start from | Hospital or depot | Depot only |

Both directions keep the 48-hour notice, whole-hour slots, service hours (applied to the chosen time), closure days, driver hours, vehicle capability, village choice, dispatcher approval, one-hour gap per vehicle and driver, and overlap warning. A return trip may finish after closing time, as long as it stays on the same day.

- **Hourly limit:** the existing setting (FR-057, default 1) counts bookings of both directions together, so a return trip takes a place in its hour like any other booking.
- **Starting from a hospital:** a return trip may still start from the hospital where the vehicle's previous outbound trip ended.
- **After a return trip:** the vehicle is at the patient's home, so the next trip is planned from the depot. This matches the current same-day depot rule.
- **Changing destination during a trip (FR-051):** not offered for return trips. Staff use the existing incident and abort steps.
- **Changing direction after submission:** not possible; cancel and book again. Dispatchers can still change time, hospital and address as now.
- **Duplicate warning:** compares bookings of the same direction only.

## Staff screens, messages and reports

- **Dispatcher:** a direction label on list rows, details, assignment, map and daily manifest.
- **Driver:** a clear direction label on each card. The first map button goes to the hospital and the last to the home. Buttons use the same steps with matching wording, ending in **ส่งผู้ป่วยถึงบ้านแล้ว**.
- **LINE messages:** the same events, with wording for the direction. No new message types.
- **Administrator:** direction in trip history. Monthly report counts are also split by direction.

## Data

One migration (036):

- `bookings.direction`: `TO_HOSPITAL` or `TO_HOME`, required, default `TO_HOSPITAL`, so every existing booking keeps its meaning.
- The schedule records its direction, and the time checks follow it. The guard for trips starting at the previous hospital refuses a return trip as the preceding trip.

Trip statuses and internal command names stay the same. `pickup_address` continues to mean the home address, and `appointment_at` the chosen time, in both directions. A request without a direction means `TO_HOSPITAL`, so an older open page still works during the update.

## SRS changes

- Remove return journeys from the exclusions and revise the scope text.
- Add **FR-058** for direction, with its acceptance scenario under a new unused ID.
- Revise the rules it affects: FR-015 to FR-021, FR-032, FR-037, FR-038, FR-051 and FR-057, plus message and report rules.
- Update both language editions, the user guide and the API guide.

## Checks

- **Domain:** both calculations, exact pickup time, same-day rule, one-hour gap across directions, no chain after a return trip.
- **Database:** existing bookings unchanged after migration; wrong times and wrong chains refused.
- **API:** old request format, one hourly limit shared by both directions, server checks for every role.
- **Screens:** the citizen flow in both directions, and dispatcher and driver wording.
- **Complete flow:** one return trip from booking to arrival home against real PostgreSQL.
- All existing outbound tests must still pass.

## Release

The owner applies migration 036 to the current Supabase project before the code is pushed. The new schema must work with the old code in between.

## Left to the builder

Exact Thai wording, following existing terms; label styling, using existing components; and the internal code structure.
