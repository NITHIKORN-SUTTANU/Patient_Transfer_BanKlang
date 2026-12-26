# Software Requirements Specification

**System:** Ban Klang Municipality Non-Emergency Patient Transportation System  
**Document ID:** SRS-BK-2026  
**Version:** 2.1 — refined team requirements baseline  
**Date:** 11 November 2026; timeline revised 28 November 2026; FR-024 approval undo added 29 November 2026; reusable municipality profile (FR-052) and administrator-set service hours (FR-053) added 4 December 2026; FR-010 village eligibility without area geometry 5 December 2026; FR-020 overnight depot return 6 December 2026; administrator-set municipal contact phone (FR-054) and participant user testing/UAT replaced by the project owner's own testing 10 December 2026; FR-053 service hours bound the appointment time, not the whole trip, 13 December 2026; daily driver working hours (FR-055) 14 December 2026; FR-055 standing daily hours without an end date 15 December 2026; FR-055 days off chosen by date 17 December 2026; FR-055 driver hours are the service hours and bound the appointment time, FR-020 every resource starts at the current depot, the administrator trip list without patient details (section 3.1), and one-press readiness at the depot after ended work (section 2.6), 17 December 2026; FR-019 the dispatcher may assign while readiness is unconfirmed, 19 December 2026; FR-056 dispatcher closes bookings whose appointment day passed as เลยวันนัด, 21 December 2026; FR-028 rejection cause simplified 22 December 2026; FR-010/FR-015 typed pickup addresses no longer need coordinates, travel is estimated from the village, 22 December 2026; FR-046 administrator changes need a typed reason only when they stop something or alter access, 23 December 2026; bookings per hour set by the administrator (FR-057), 23 December 2026; hospital-to-home trips (FR-058), 23 December 2026; dispatcher calendar view (FR-059) , urgent work list (FR-060) and suggested vehicles and drivers (FR-061), 24 December 2026; 90-day booking limit (FR-006), no staff booking by telephone (FR-003), LINE messages to requesters only (FR-040), late assignment (FR-019), staff cancellation (FR-062), staff change of appointment time (FR-063) and sign-in limit (FR-064), 24 December 2026; call verification outcomes (FR-030) withdrawn and every requirement compared with the running system and aligned with it, 25 December 2026; trips without a vehicle near or past their time (FR-056, FR-060, FR-069), 25 December 2026; requesters who missed a LINE message (FR-070), 25 December 2026; administrator view of today's vehicles and drivers (FR-071), 25 December 2026  
**Status:** Project implementation baseline; municipal acceptance pending  
**Completion target:** Operation in the real municipal environment by 15 December 2026 (planned date, passed; the municipal installation is done by the installing company and its acceptance is not yet recorded)  
**Languages:** Thai product interface and user guides; English technical specification

This document defines the required final system. It is not a claim that every feature is already implemented. It replaces the previously generated requirements/design pack as the primary specification. Original requirements and reference documents remain preserved as source records.

| Version | Date | Change | Authority/status |
|---|---|---|---|
| 1.3 | 10 Nov 2026 | Earlier detailed SRS and confirmed operational decisions | Preserved source baseline |
| 2.0 | 11 Nov 2026 | Consolidation into nine requested sections; embedded design diagrams, verification traceability, user-documentation requirements and November delivery plan | Requested by project owner; municipal review/sign-off pending |
| 2.1 | 11 Nov 2026 | Project-owner adoption of post-pickup destination-change rules, permission matrix, field validation, report calculations, notification/verification rules, measurable operational targets and acceptance planning; added FR-051 | Approved for the project baseline by the project owner's instruction; feasibility evidence and municipal acceptance pending |

## 1. Purpose and Scope

### 1.1 Purpose

The system shall support reservation, scheduling, human dispatch, execution and auditing of scheduled non-emergency patient transport operated by Ban Klang Municipality, Mueang Lamphun District, Lamphun Province. It shall replace fragmented form, notebook, telephone and calendar coordination with a shared, controlled operational record.

This SRS shall be used by the project team to implement the real application; by the documentation team to prepare diagrams, specifications and reports; by testers to derive acceptance scenarios; and by municipal stakeholders to review the service and authorize release.

### 1.2 Scope

The system shall support one-way transportation in either direction (FR-058, 23 December 2026): from an eligible home or pickup point within the municipality's approved service villages (12 for Ban Klang) to a supported hospital, or from a supported hospital to such a home. Each trip shall carry one patient in one vehicle. Citizens or caregivers shall enter through a LINE Official Account rich-menu link opening the LINE LIFF booking interface. Dispatchers, drivers and administrators shall use authenticated web interfaces.

Included capabilities are consent, requester-owned saved patient information, booking intake, map/GPS pickup selection, scheduling backward from an appointment or forward from a hospital collection time, vehicle/driver conflict checks, dispatcher approval and assignment, driver milestones, cancellations and exceptions, LINE notifications, resource/master-data administration, closure and geospatial-change review, access controls, audit records, reports, and operational documentation.

Excluded capabilities are emergency dispatch, medical assessment, clinical-record integration, shared multi-patient rides, one request that books both directions, same-day return requests, inter-hospital transfer booking, continuous live vehicle tracking, hardware telemetry, fares, payment/refund processing and commercial billing. An incident response may record an actual alternative patient arrangement without turning this platform into an emergency dispatch service.

Ban Klang is the first deployment. The same software shall be reusable by other municipalities: each municipality receives a separate deployment with its own database, LINE Official Account/LIFF channels, privacy notice, master data and accounts. Municipality-specific identity (names, logo and map starting area) shall be deployment configuration and master data rather than source-code changes. A single shared multi-municipality (multi-tenant) installation is excluded.

The team shall keep the existing design style: its layouts, typography, spacing, navigation, responsive behavior, cards and dialogs, and shall reuse existing components. Screens change when the project owner asks. The team shall not replace the interface with an unrelated workspace design.

### 1.3 Stakeholders and responsibilities

| Actor/stakeholder | Responsibility | Access boundary |
|---|---|---|
| Citizen/caregiver | Provide consent and accurate transport details; review, submit, track and permissibly cancel own requests | Own bookings and authorized saved profiles only |
| Municipal dispatcher | Review requests, resolve conflicts, confirm schedules and assignments, handle changes/incidents/readiness and operational reports | Authorized transport operations; reasons/history required for controlled decisions |
| Driver | Review assigned work, navigate to pickup, record actual milestones and report problems | Assigned shift work or active overruns; own trips assigned for later days, view only (FR-032); minimized finished-trip history |
| Administrator | Maintain accounts, roles, fleet/master data, geography/settings, closures, audit and authorized reports | No dispatcher decision authority or unrestricted patient access merely because of administrator status |
| Municipal service owner | Confirm service data, operational policy, training and release acceptance | Accountable stakeholder; not an additional automatic application role |
| Project team | Implement, test, document and demonstrate the system | Development/test access shall use synthetic records unless separately authorized |

### 1.4 Definitions and requirement conventions

| Term | Meaning |
|---|---|
| Requester | Authenticated citizen/caregiver who owns a request; may differ from the patient |
| Appointment | Hospital appointment date/time used for backward scheduling. For a trip home (FR-058), rules that name the appointment time apply to the chosen collection time at the hospital |
| Hospital target | Appointment minus the fixed 20-minute arrival buffer |
| Pickup waiting | Explicit additional waiting at pickup, separate from verified route duration; zero by default |
| Origin | Depot, previous destination hospital for a chained trip, or dispatcher-verified pre-pickup handoff location |
| Turnaround | Preparation at the destination hospital after handover. No fixed time is planned for it (the former fixed 30 minutes was removed on 23 December 2026); the driver judges it |
| Reservation | Planned interval allocated to vehicle and driver by final assignment |
| Operational hold | Actual unavailability that may outlast or remain after reservation release |
| Start Trip | Separately recorded event that keeps ASSIGNED but locks citizen cancellation |
| Execution version | Assignment identity/version used to reject actions by a superseded driver execution |
| ABORTED | Ended after actual pickup without hospital handover, with dispatcher-recorded disposition |
| Outbox | Persisted notification work committed with an operational transaction and delivered separately |
| RPO / RTO | Recovery point objective (maximum acceptable data loss: one hour) / recovery time objective (restore verified service within four hours) |
| SUS | System Usability Scale; report results if collected, without an invented acceptance threshold |

“Shall” denotes a requirement. Must requirements are mandatory for acceptance. Should requirements require implementation or an explicit, recorded stakeholder decision to defer them. Detailed FR-001–FR-050 retain their existing identifiers; FR-051 extends the baseline for post-pickup destination changes; FR-052 adds the reusable municipality profile; FR-053 adds administrator-set service hours; FR-054 adds the administrator-set municipal contact phone; FR-055 adds daily driver working hours; FR-056 adds closing bookings whose appointment day passed; FR-057 adds the administrator-set number of bookings per hour; FR-058 adds hospital-to-home trips; FR-059 adds the dispatcher calendar view; FR-060 adds the dispatcher's urgent work list; FR-061 adds suggested vehicles and drivers; FR-062 adds staff cancellation; FR-063 adds staff change of appointment time; FR-064 adds the sign-in limit; FR-065 saves the requester's relationship; FR-066 keeps staff signed in after a refresh. FR-067 lets the citizen's status page and booking list update by themselves. FR-068 warns about possible duplicate bookings on the same day. FR-069 tells the citizen when a near trip still has no vehicle. FR-070 lists requesters to call when a LINE message could not be delivered. FR-071 shows administrators today's vehicle and driver status. FR-030 (call verification outcomes) was withdrawn on 25 December 2026. Original reference FR-01–FR-12 are a separate namespace. No original FR-13–FR-26 catalog is assumed.

### 1.5 Assumptions, dependencies and items requiring confirmation

Fixed business decisions in this SRS shall not be reopened merely because earlier prototype code behaves differently. The following actual values/approvals remain to be supplied or verified; they shall not be invented:

| ID | Item | Decision owner | Required before |
|---|---|---|---|
| O-01 | Approved list of 12 service villages, supported hospitals, depot and resource capabilities | Municipality | Service-data acceptance and live operation |
| O-02 | Actual closure calendar/source and dates | Municipality | Calendar acceptance and live operation |
| O-03 | Official municipal contact number, current privacy wording, caregiver authority and privacy responsibilities | Municipality/privacy reviewer | Final citizen acceptance and live operation |
| O-04 | Retention durations, deletion/anonymization rules and legal-hold procedure | Municipality/privacy reviewer | Retention acceptance and live operation |
| O-05 | LINE provider/channels/LIFF settings, approved routing/maps, hosting/domain/TLS and secret ownership | Service owner and technical team | Live integration and deployment acceptance |
| O-06 | Municipal confirmation of daily/monthly report fields within section 2.7 | Municipality | Report sign-off |
| O-07 | Hosting feasibility and measured evidence for the adopted targets in section 3.3; approved load-test workload and backup/recovery procedure | Service owner and technical team | Operational performance/recovery acceptance |
| O-08 | Named owners, team capacity and the exact device/browser versions the project owner tests. The participant cohort was dropped by the project owner on 10 December 2026 | Project owner | Test scheduling and milestone commitment |

These open service inputs do not authorize omission of required product features. Where an input is missing, development shall use explicit synthetic configuration and mark corresponding live acceptance as pending. November delivery shall not be represented as authorization for real-patient operation without the acceptance gates.

Earlier operational targets were unspecified. The project owner has now adopted the recommendations as the project baseline in section 3.3. Their successful measurement, hosting feasibility and municipal acceptance remain to be established under O-07; target adoption is not evidence that the deployed service meets them.

### 1.6 Source records and precedence

This SRS consolidates the [preserved earlier SRS](SRS-Complete-Official-EN.md), [completed production inputs](PRODUCTION-INPUTS.md), [actors](../../reference_files/user-roles-and-actors.md), [use cases](../../reference_files/use-case-list.md), [functional/non-functional references](../../reference_files/NR_and_NFR.md) and [system logic](../../reference_files/designs/system-logic.md).

Confirmed project-owner decisions, including the revised November completion target, take precedence over superseded seminar scope and earlier proposed designs. This document governs the required target behavior; the implementation plan records actual progress separately. Municipal approval fields shall remain pending until the named stakeholders actually approve them.

## 2. Functional Requirements

### 2.1 Citizen consent and booking

| ID | Priority | Requirement | Acceptance tests |
|---|---|---|---|
| FR-001 | Must | The system shall display the current privacy/consent notice before the citizen can access the booking form. | TC-C01, TC-P01 |
| FR-002 | Must | The system shall record accepted/refused consent, authenticated requester, notice version and server timestamp. | TC-C01, TC-P01 |
| FR-003 | Must | Refusal shall stop digital booking and display the approved municipal telephone contact for questions. Staff do not make bookings by telephone (revised 24 December 2026). | TC-C01 |
| FR-004 | Must | The system shall support booking for the requester or another patient, preserving patient/requester distinctions. | TC-C02 |
| FR-005 | Must | The system shall offer eligible previously saved patient information for requester-authorized auto-fill and review. Each account keeps one saved patient profile, the latest one saved. | TC-C02, TC-C06, TC-P01 |
| FR-006 | Must | Submission shall be at least 48 hours before the appointment. The appointment date shall be no later than 90 days after today in Bangkok time (revised 24 December 2026); the picker shall not offer later dates and the server shall refuse them. | TC-C03 |
| FR-007 | Must | Citizen booking screens shall show a persistent non-emergency notice and emergency contact link for 1669. | TC-C01, TC-U01 |
| FR-008 | Must | The system shall capture standard seating, wheelchair or stretcher needs and permitted additional functional assistance. | TC-C02, TC-C06, TC-D02 |
| FR-009 | Must | The system shall accept pickup coordinates from GPS or a draggable/manual map pin and provide a manual alternative when GPS fails. | TC-C04 |
| FR-010 | Must | The requester shall choose the pickup village from the municipality's approved service villages (12 for Ban Klang; village numbers 1–99 per deployment) for both map and address pickups, and the server shall accept only an active village. Village areas (boundaries or radii) are not configured or checked; the approving dispatcher judges whether the pickup point is eligible and may reject the request with a reason. A typed address may be approved without coordinates (revised 22 December 2026); the dispatcher may add verified coordinates at approval but need not. | TC-C04, TC-P01 |
| FR-011 | Must | The citizen shall review patient/contact, destination, appointment, assistance and pickup details before submitting. | TC-C02 |
| FR-012 | Must | The system shall issue a unique booking reference and display the request's authoritative status. | TC-C05 |
| FR-013 | Should | Valid draft input shall survive validation/service errors and remain editable before submission. After submission, changes shall be handled by a dispatcher, not direct citizen editing. | TC-C02, TC-C06, TC-F01 |
| FR-014 | Must | A citizen shall cancel only their own booking before the designated driver's Start Trip has occurred. Reassignment shall not reset this cutoff. | TC-C05, TC-R01 |
| FR-065 | Must | When booking for someone else, the requester shall choose their relationship to the patient: child, relative or caregiver (24 December 2026). The system shall save it with the booking and show it beside the contact name to dispatchers only among staff. A self booking has no relationship; earlier bookings remain not recorded. | TC-C02 |

Citizen flow: verify LINE identity → choose the trip direction (FR-058) → display notice → record decision → enter/reuse patient and appointment details → assistance and pickup → review/correct → submit REQUESTED → display reference/status. A refused notice or unverified identity shall not be bypassed by a direct route or browser storage.

The interface shall preserve a manually chosen pickup if a delayed GPS callback arrives later. Saved profile selection shall populate only the authenticated requester's authorized records; the user shall review them before submission. Existing browser demo data shall not be silently uploaded as authenticated production data.

#### 2.1.1 Shared field-validation dictionary

Client validation shall provide immediate guidance; server validation shall enforce the same rules and return field-specific errors without erasing valid input. String limits below are Unicode code points after trimming, applied consistently to Thai and other text; phone normalization follows the explicit rule below. The API and database shall reject or safely handle over-limit input consistently. Phone format validation is not proof of ownership or reachability.

| Field | Required/allowed values | Validation and history rule |
|---|---|---|
| Patient name | Required; 1–120 characters | Trim outer whitespace; accept Thai and other human names without an alphabet-only restriction; preserve display spelling. The citizen form offers an optional นาย, นาง or นางสาว as part of the patient name. The limit includes the selected title. |
| Requester name | Required; 1–120 characters | Preserve requester separately from patient; self-booking may initialize it from the patient name after review |
| Contact phone | Required Thai mobile number | Remove spaces/hyphens; accept domestic `0` followed by nine digits, or `+66` followed by the corresponding nine national digits; store the normalized ten-digit domestic form. Reject other formats with a clear message |
| Pickup address | Required for a typed address; 1–1,000 characters. A map pickup sends no address and is stored with a fixed label | Must accompany an active service-village selection; the approving dispatcher judges eligibility (FR-010) |
| Landmark | Optional with a typed address; maximum 1,000 characters; not used for a map pickup | Transport directions only; no clinical information |
| Coordinates | Required for a map pickup, optional for a typed address; finite numeric latitude/longitude, both or neither | Latitude −90 to 90; longitude −180 to 180; no village area is checked (FR-010) |
| Village and hospital | Required active catalog references | IDs must exist and remain eligible when the server commits; a UI label is not authoritative |
| Appointment | Required timezone-aware date/time | Interpret/display in Bangkok time; enforce the 48-hour and 90-day rules (FR-006) and whole-hour times (FR-057) at submission and scheduling rules thereafter |
| Mobility | Exactly one: `standard`, `wheelchair`, `stretcher` | Match required resource capabilities |
| Additional assistance | Set of controlled codes; empty means none | `boarding_support` = assistance getting on/off the vehicle; `caregiver_accompanies` = caregiver travels with patient. These preserve the current UI choices; no free-text clinical category. Dispatcher confirms operational feasibility before assignment |
| Booking relationship | Self or caregiver/other patient | Self does not require a separate relationship description; for another patient, exactly one of `child`, `relative` or `caregiver` is chosen on the form and saved (FR-065); caregiver identification/authority follows the approved notice and O-03 |
| Operational reason/note | Required for the action where specified; 1–1,000 characters | Nonblank after trimming; transport actions/arrangements only. An optional note may be empty but must respect the same length/content boundary |
| Actual end location and patient disposition | Required for ABORTED; each 1–1,000 characters | Describe actual location and confirmed handoff/next arrangement; never replace with a fabricated hospital completion |
| Profile, consent, revision and execution references | Valid server-issued values | Enforce authenticated ownership/current notice/current revision or execution; reject unknown intake fields |

Changing a saved profile shall affect future form auto-fill only. Submitted bookings shall retain their submitted data and consent snapshot; they shall not silently change when a profile or account display name changes. A newer notice version shall require the applicable current consent decision before a new booking; it shall not overwrite prior consent history or automatically invalidate previously accepted transport. Any retrospective policy action requires an explicit approved municipal procedure.

### 2.2 Scheduling and resource management

| ID | Priority | Requirement | Acceptance tests |
|---|---|---|---|
| FR-015 | Must | The server shall obtain verified road travel estimates from the actual origin to pickup and from pickup to hospital, or for a trip home (FR-058) from the actual origin to the hospital and from the hospital to the home. When a typed address has no coordinates (revised 22 December 2026), the home end of the routes is the chosen village's administrator-set point, or the municipality map centre while the village has none. The administration screen shall require a point when saving an active village and shall remind administrators until every active village has one; missing points shall not stop bookings. That point is used only for the estimate: the routing record says so, dispatchers and drivers are told that times are approximate, and it is never stored or shown as the patient's location. Changing a village point affects later calculations only and does not reopen planned work. | TC-A01, TC-D02, TC-F01 |
| FR-016 | Must | Hospital target arrival shall equal appointment time minus 20 minutes. This applies to trips to hospital only. | TC-D02 |
| FR-017 | Must | Pickup shall equal target arrival minus pickup-to-hospital travel and explicit pickup waiting. Waiting shall not falsify the route estimate or target. For a trip home (FR-058), pickup shall equal the chosen collection time exactly, and planned arrival at the home shall equal pickup plus waiting plus hospital-to-home travel. | TC-D02, TC-D03 |
| FR-018 | Must | Departure shall equal pickup minus origin-to-pickup travel. Chained departures shall respect both resources' location continuity; the preceding trip is the one with the previous appointment. A trip home may start from the hospital where the preceding trip to hospital ended; no trip may be chained from where a trip home ended (FR-058). | TC-D02, TC-D03 |
| FR-019 | Must | Planned readiness shall equal planned arrival at the destination (the hospital, or the home for a trip home), with no preparation time added. Planned times are estimates: when a trip's planned time overlaps another unfinished trip of the same vehicle or driver, the server shall not refuse the assignment but shall return both trips' times and any suitable free vehicle and driver (least equipped vehicle first), and shall assign only after the dispatcher accepts those exact trips; the acceptance is audited. The screen shall advise leaving earlier for the first trip and calling a patient who will be collected before the time already sent. Active work and unresolved holds shall prevent the driver starting new work; after a normal handover the driver's next Start Trip confirms readiness (section 2.6). A hold does not stop the dispatcher assigning new work to that vehicle and driver at any time; hours, capability and origin are still checked (revised 19 and 23 December 2026). Late work may still be scheduled, assigned or reassigned until 30 minutes after its planned arrival, which is also the driver's limit for Start Trip; the screen shall warn that the planned departure has passed. After that the appointment time must be changed first (FR-063, 24 December 2026). | TC-R01, TC-R04, TC-D04, TC-D11 |
| FR-020 | Must | The trip shall fit the availability, capability and service constraints of both vehicle and driver. Each vehicle and driver is assumed back at the depot at the end of a service day, so the first trip of a later day may start from the depot without a confirmed return; a position confirmation recorded after the previous trip takes precedence. Within the same day, a depot start after a trip in either direction needs no confirmed return (revised 23 December 2026); after a trip home the depot is the only planned start (FR-058). "The depot" is the current depot in the service settings (one per installation), so moving it applies to every vehicle and driver at once. | TC-D02, TC-D04 |
| FR-021 | Must | The system shall prevent one vehicle or one driver from holding committed unfinished trips whose appointments (or collection times, in any mix of directions) are less than one hour apart, including concurrent assignment requests (revised 23 December 2026; formerly any overlap of planned times). It shall not let a driver start a trip while that driver or vehicle has another active trip. When the driver's next trip that day must leave before the current one is planned to reach its destination, the first trip shall show the driver a reminder to leave earlier, with the next patient, appointment and the time to leave for them. That time is worked back from the day's last trip, so an early later trip also moves the trips before it. | TC-D04, TC-R01 |
| FR-022 | Must | When no suitable vehicle or driver is available, the booking shall keep its current status for dispatcher review and the reason shall be shown to the dispatcher, rather than automatically reject or reserve resources. Approval does not check resources; scheduling and assignment do. | TC-D01, TC-F01 |

Using appointment `A`, verified origin travel `R1`, verified hospital travel `R2` and waiting `W >= 0`:

```text
Hospital target = A - 20 minutes
Pickup          = Hospital target - R2 - W
Origin departure= Pickup - R1
Planned ready   = Hospital target
Reservation     = [Origin departure, Planned ready)
```

For a trip home (FR-058), using chosen collection time `C`, verified origin-to-hospital travel `R1`, verified hospital-to-home travel `R2` and waiting `W >= 0`:

```text
Pickup          = C
Origin departure= Pickup - R1
Home arrival    = Pickup + W + R2
Planned ready   = Home arrival
Reservation     = [Origin departure, Planned ready)
```

Time calculations shall use timezone-aware instants and the Bangkok service day. Operating hours are the administrator-set daily service hours (FR-053; default 08:00–16:00). The appointment time shall fall within those hours; the planned trip may depart before opening and finish after closing, provided the whole trip stays on the same Bangkok day. The trip's days shall respect explicit closures, and the appointment shall fall within the driver's window. Reservations may overlap only as FR-019 and FR-021 allow. A schedule stored with the former 30-minute preparation keeps its recorded time and remains valid; that preparation is not counted as busy time. Routes shall retain their provenance and shall not be replaced with fabricated duration values when routing fails.

Example: appointment 09:00, pickup-to-hospital travel 35 minutes, origin-to-pickup travel 30 minutes and no extra waiting produce target 08:40, pickup 08:05, departure 07:35 and planned readiness 08:40. A trip with a 10:00 appointment on the same vehicle and driver that must depart at 08:20 overlaps it: the dispatcher is warned and may still assign it.

### 2.3 Dispatcher operations

| ID | Priority | Requirement | Acceptance tests |
|---|---|---|---|
| FR-023 | Must | Dispatchers shall view incoming requests, complete transport details and scheduling guidance. | TC-D01 |
| FR-024 | Must | Dispatchers shall approve valid requests without a mandatory approval reason. The approving dispatcher may undo their own approval within 15 seconds while the booking is unchanged since approval; it returns to REQUESTED, both events are retained in history, and the citizen approval notification is held for those 15 seconds and withdrawn if the approval is undone. The screen offers the undo for 5 seconds; the server accepts it for 15. | TC-D01 |
| FR-025 | Must | Dispatchers shall change permitted vehicle/driver/schedule details only after fresh routing, availability and downstream checks. | TC-D03 |
| FR-026 | Must | Every dispatcher modification shall store a nonblank reason, actor, timestamp and preserved previous history. | TC-D03, TC-P01 |
| FR-027 | Must | Rejection shall require a persisted nonblank reason visible as appropriate to the requester. | TC-D01 |
| FR-028 | Must | When rejecting a request, dispatchers shall choose the cause, no free vehicle or driver or another reason, and enter an explicit reason. | TC-D01, TC-D05 |
| FR-029 | Must | Dispatchers shall view and follow daily assignments, actual progress and exceptional outcomes. | TC-D01, TC-R04 |
| FR-030 | Withdrawn | Withdrawn by the project owner on 25 December 2026: dispatchers no longer record call verification outcomes. Outcomes recorded earlier are kept unchanged. This ID shall not be reused. | — |
| FR-031 | Must | Pre-pickup reassignment shall revalidate resources/routes, record required handoff arrangements, show the change to the old and new crews in the application and reject stale execution actions. | TC-D03, TC-R01 |

Approval, confirmed schedule and final assignment shall be separate operations producing APPROVED, SCHEDULED and ASSIGNED respectively. A confirmed schedule proposal shall not reserve resources. Final assignment shall atomically recheck current state, commit both reservations and persist the event, audit and applicable notification work.

Submitted appointment/hospital/pickup changes shall be reviewed by the dispatcher and committed only with successful recalculation and validation. On failure, original details and confirmed reservations shall remain. Changes affecting subsequent work shall generate review/conflict handling rather than silent schedule replacement. The screen changes the time, vehicle, driver and schedule (FR-063). The server also accepts a hospital or pickup change for an assigned trip before collection, but no screen offers it; staff cancel and the citizen books again, or the destination is changed after pickup (FR-051).

After Start Trip but before pickup, reassignment shall require a dispatcher-confirmed location, operational arrangement and confirmation no older than five minutes and not earlier than the start. A replacement assignment shall establish a new execution version. Released old crew may remain held; their holds shall not falsely block a verified replacement crew merely because both relate to the same booking.

#### 2.3.1 Possible duplicates and rejection

A duplicate warning shall compare the normalized patient name among active bookings on the same Bangkok day and in the same direction (FR-058, FR-068), at any hour and hospital. Between bookings of one requester account the name is enough; between different accounts the normalized contact phone shall also match, because a matching name alone shall not establish identity. The same patient profile at the same appointment instant shall also be flagged, even where contact details differ. Completed, cancelled, rejected and aborted bookings shall not be flagged. Other similarity rules require a separately documented change.

Warnings shall support review; they shall not automatically reject, merge or cancel a request. Citizens shall not receive other requesters' identities/details through a duplicate check. Cross-requester comparisons and review details belong to the authorized dispatcher view. UI retry/double-click deduplication shall use request/event identity separately from this possible-duplicate rule.

Call verification outcomes are no longer recorded (FR-030 withdrawn, 25 December 2026). Outcomes recorded earlier shall remain readable and unchanged.

To reject a request, the dispatcher shall choose one cause, **ไม่มีรถหรือคนขับว่าง** (no free vehicle or driver) or **เหตุผลอื่น** (another reason), and enter an explicit reason. The server shall refuse a rejection without both and shall record the cause with the decision so that reports count rejections for lack of vehicles or drivers separately. No separate availability check or recorded alternatives are required (owner decision, 22 December 2026); evidence recorded under the earlier rule shall remain readable and unchanged. Neither an unreachable call nor a duplicate warning shall automatically cause a rejection.

### 2.4 Driver execution

| ID | Priority | Requirement | Acceptance tests |
|---|---|---|---|
| FR-032 | Must | Drivers shall see assigned daily work, approved pickup/navigation information, hospital/appointment and required assistance within their authorized operational scope. Their own assigned trips on later days (revised 18 December 2026) show the same card and details so they can prepare, read-only: Start Trip and problem reports stay unavailable until the trip day. For a typed address without coordinates, trip details show the address, landmark and contact number and tell the driver to call for directions before leaving, instead of a map. Trip details include the service village, the appointment date and, when booking for someone else, the contact person's name; other requester and submission data stay with the dispatcher. For a trip home (FR-058) the hospital is the first stop and its map comes first, the home is the last; a home without coordinates tells the driver to call for directions. Finished work (history, revised 18 December 2026) lists each trip compactly by day and opens what happened: outcome and end reason category, direction, village, hospital, vehicle, origin, and planned versus recorded times; it never shows the patient's name, contact, address or coordinates. | TC-R01, TC-P01 |
| FR-033 | Must | The normal lifecycle shall be REQUESTED → APPROVED → SCHEDULED → ASSIGNED → PICKING_UP → PICKED_UP → IN_TRANSIT → COMPLETED. | TC-R01 |
| FR-034 | Must | Start Trip shall persist separately while leaving ASSIGNED unchanged and locking citizen cancellation. | TC-R01, TC-C05 |
| FR-035 | Must | Depart Origin shall move ASSIGNED to PICKING_UP and identify the verified depot, previous hospital or handoff origin. The driver records it when the vehicle actually leaves, which may be before the planned departure; the planned time guides and does not block. | TC-R01 |
| FR-036 | Must | Confirm Patient Pickup shall move PICKING_UP to PICKED_UP for the current assigned driver execution only. | TC-R01 |
| FR-037 | Must | Depart for Hospital shall move PICKED_UP to IN_TRANSIT after the required preconditions. The driver records it when the vehicle actually leaves with the patient; the planned pickup waiting allowance is a planning margin and does not block an earlier departure. On a trip home the same command records leaving the hospital for the home and is worded so (FR-058). | TC-R01 |
| FR-038 | Must | Confirm Hospital Handover shall move IN_TRANSIT to COMPLETED and retain required readiness restrictions. On a trip home the same command records that the patient reached home and is worded so (FR-058). | TC-R01, TC-R04 |
| FR-039 | Must | A driver shall report failed pickup only before actual pickup, with a reason; the reservation shall be cancelled/released while operational holds remain. | TC-R04 |

The driver identity shall come from the verified staff account's linked roster, never a browser-selected or first available driver. Commands shall carry current revision/execution information. The server shall prevent a driver or vehicle from starting another job while still executing an incompatible active job or hold. The interface shall show an update as unconfirmed until server commitment, preserve input on failures and require safe reconciliation after uncertain outcomes.

Operational details shall be available only for the driver's own assigned work: current-day work during verified shifts, an already active overrun, and later-day trips for viewing only (FR-032). Finished history shall expose the reference, outcome, end-reason category, direction, village, hospital, vehicle, origin, and planned and recorded times; it shall not retain patient names, contacts, pickup addresses or coordinates. Continuous live tracking is outside scope.

### 2.5 Notifications, administration, audit and reports

| ID | Priority | Requirement | Acceptance tests |
|---|---|---|---|
| FR-040 | Must | Applicable booking confirmation, schedule/assignment changes, lifecycle, cancellation and rejection notifications shall be delivered to the requester through LINE using auditable, retry-safe outbox processing. Each message shall be a LINE card with a status heading, the direction, hospital and appointment, the pickup or arrival time when the event sets one, one button to the authenticated booking page, and a short summary for the phone notification. Driver start, undone start, patient pickup, departure with the patient and readiness confirmation shall send no LINE message; the requester sees the trip steps on the status page. Drivers, dispatchers and administrators shall not receive LINE messages; they see work and alerts in the authenticated application (revised 24 December 2026). | TC-N01, TC-N02, TC-F01 |
| FR-041 | Must | Administrators shall manage vehicle, driver, hospital, service-village and system-configuration data with purpose-limited permissions. | TC-A01 |
| FR-042 | Must | Moving the depot, moving a hospital or turning it on or off, turning a village on or off, closing a day and changing the service hours shall create recalculation proposals for affected trips that have not started. | TC-A02 |
| FR-043 | Must | Existing confirmed schedules shall remain authoritative until a dispatcher reviews and accepts a valid replacement. | TC-A02 |
| FR-044 | Must | Vehicle/driver deactivation shall be blocked while the resource has unfinished operational work. An administrator may delete a vehicle, driver or staff account with a reason, recorded in the audit. Deletion is refused while a vehicle or driver has current or future work (an unreleased schedule of a booking that has not ended, or an open readiness hold), for an account linked to a driver still on the roster (delete the driver first), for the administrator's own account and for the last active administrator. A record never used in operations is removed. A record with only finished work is hidden instead: it leaves every list and picker, is never active again and cannot sign in, while trip history, reports and the audit keep it; its plate, account link or username becomes free for a new record. Deleting a driver keeps its login account. Every vehicle and driver starts each service day at the installation's one depot (FR-020), so the administrator does not choose a starting position or ready time: a new record is placed at the current depot and is ready once saved. | TC-A01 |
| FR-045 | Must | Suspension or role reduction shall revoke affected existing sessions promptly; stale access shall not continue. | TC-P01 |
| FR-046 | Must | Administrator and dispatcher actions shall be attributed and audited with necessary timestamps, entities and reasons/history. An administrator shall enter a reason when suspending an account, turning off a vehicle or driver, changing an account's role, changing a driver's login account, deleting a record, closing a service day, changing the service hours, or marking or removing a driver's day off. Other administrator changes (additions, corrections, a new password, turning a record back on, reopening a service day by deleting its closure, the contact phone, and hospital, village and depot records) need no typed reason; the audit still keeps the actor, time and before/after values, and records that a password was reset without storing it (revised 23 December 2026). | TC-A01, TC-A02, TC-A05, TC-P01 |
| FR-047 | Must | The system shall produce daily dispatch manifests as `.xlsx` and printable PDF, and monthly `.xlsx` reports with the three specified sheets, subject to municipal field acceptance. | TC-X01, TC-X02 |
| FR-052 | Should | Each deployment shall supply its municipality profile (full, short and area names, optional logo, map starting point and zoom) through validated deployment configuration. Screens, the page title and exports shall use it instead of fixed municipality text, and a production deployment shall refuse to start without an explicit valid profile. Service hours are set under FR-053. | TC-A03 |
| FR-053 | Should | Administrators shall set the daily service hours (opening and closing time in Bangkok time, whole minutes, at least two hours apart; default 08:00–16:00) with a reason and the current settings revision. Booking intake, appointment selection, scheduling and the database shall enforce the configured hours on the appointment time, so every appointment a citizen can book can be scheduled; departure and readiness may fall outside the hours on the same day. A change shall be audited and shall flag not-started work whose appointment is outside the new hours for dispatcher review without changing or cancelling existing schedules. The service hours are also every driver's working hours (FR-055). | TC-A04 |
| FR-054 | Should | Administrators shall set the municipal contact phone shown to citizens (consent refusal under FR-003 and the booking screens) with the current settings revision; no reason is required (FR-046). The number shall be a Thai mobile (ten digits) or landline (nine digits) starting with 0; spaces, hyphens and +66 are accepted and stored as domestic digits. The deployment may supply an optional starting value; until an administrator sets the phone, that value applies. Installation shall not require it, but the number shall be set before go-live because consent refusal depends on it. A change shall be audited and shall not affect existing bookings. | TC-A05 |
| FR-055 | Should | Drivers are hired staff who work the service hours (FR-053): every active driver's working hours are the administrator-set service hours, every day, with no end date and no per-driver hours. The system shall keep one ordinary working window per Bangkok day for every active driver, created automatically when the driver is added and kept for at least the next 60 days and for every day that still has an unfinished booking, skipping a day already covered by another active window and never re-creating a day whose generated window an administrator closed (leave or day off). Changing the service hours shall reshape every driver's open generated windows that have not started yet, except a day an unfinished assignment still needs, and the counts of days changed, created and kept are recorded with the service-hours audit. Administrators shall mark a driver's days off by choosing one or more Bangkok dates from today to the end of the 60-day horizon on a calendar, with one reason and the current resource revision. Each day off closes that date's generated window; a date an unfinished assignment still needs is refused and named, a date covered only by an administrator-added window is cut out of that window (the parts before and after the day remain), a date that already is a day off is reported as skipped, and the other dates are saved. Upcoming days off are listed for the driver with their reason, and removing one reopens that day with the service hours. Each day off and removal is audited. Each day remains an ordinary window, and all existing window, scheduling and assignment rules apply unchanged. Like the service hours for citizens, a driver's working hours bound the appointment time, not the whole trip: with service hours 08:00–16:00 a driver may be assigned a 09:00 appointment and leave before 08:00, sees the day's trips and may start them before 08:00; a day off still blocks the whole day. Overlap, readiness and same-day rules are unchanged. | TC-A06 |
| FR-056 | Should | When a booking's appointment day (Bangkok date) has passed and the trip never started (REQUESTED, APPROVED, SCHEDULED or ASSIGNED without Start Trip), the dispatcher screen shall offer only **ปิดงาน · เลยวันนัด** for it instead of approval, rejection, scheduling or assignment. In **จัดรถและคนขับ** these trips come last, never open the assignment form and also offer a call to the contact person (25 December 2026). After a confirmation pop-up, the dispatcher closes it: the booking becomes CANCELLED with the fixed reason "เลยวันนัด", any reservation is released, history is kept, and it appears in history with the status **เลยวันนัด** for dispatchers, the requester, the driver (if assigned) and the administrator trip list. A booking closed while it was REQUESTED, APPROVED or SCHEDULED never had a vehicle and shall be shown as **ไม่ได้จัดรถ** instead, and its pop-up asks the dispatcher to call the contact person first and offers the call (25 December 2026). No notification is sent to the requester or driver. The server refuses the closure before the appointment day has passed, after Start Trip, or from any role other than dispatcher. The pop-up reminds the dispatcher to ask an assigned driver first if the patient may actually have travelled. Until it is closed, the assigned driver sees the trip read-only under **งานที่เลยวันนัด** on their dashboard ("เลยวันนัด — รอเจ้าหน้าที่ปิดงาน"; reference, planned pickup, village and hospital only, no actions). Monthly reports count it as `other_cancelled` and also state, without adding it again, how many never had a vehicle. | TC-D06 |
| FR-057 | Should | Administrators shall set how many bookings citizens may make for each clock hour of the appointment time (Bangkok time; a whole number from 1 to 20; default 1), counting trips to hospital and trips home together (FR-058), with the current settings revision; no reason is required (FR-046). Citizens choose fixed whole-hour slots only (07:00, 08:00 and so on, within the service hours; revised 23 December 2026), and the server refuses any other time; the picker shall tell a citizen whose hospital appointment is not on the hour to choose the slot before it. An appointment at exactly the closing time belongs to its own hour. A booking takes a place from submission until it is rejected or cancelled. The appointment picker shall show every slot, mark full ones so they cannot be chosen, and ask for another day when none is free, without showing counts or other people's bookings. The server shall refuse a request for a full hour, including when two people submit at the same moment, and keep the entered data. A change shall be audited and shall not affect existing bookings. The limit and the whole-hour rule do not apply when a dispatcher changes the time of a booking (FR-063), and they do not replace the vehicle and driver conflict checks (FR-018 to FR-021). | TC-A07 |
| FR-058 | Must | A booking shall have one direction, chosen first by the citizen: **บ้าน → โรงพยาบาล** or **โรงพยาบาล → บ้าน** (23 December 2026). A trip home stands alone and needs no earlier trip. The citizen enters the hospital, the date and the time to be collected at the hospital, and the home address with the same fields and rules as a pickup address; they never enter or see a calculated travel time. The 48-hour notice, whole-hour slots, shared hourly limit, service hours, closures, driver hours and one-hour gap apply to the collection time; the trip may finish after closing on the same Bangkok day. Changing the direction before submission shall keep the entered details and clear only the time; after submission it cannot be changed, and the citizen cancels and books again. A missing direction means a trip to hospital, so earlier bookings, messages and pages keep their meaning. Every role shall see the direction on lists and details, with status, message, manifest and history wording that matches it, and lifecycle states and commands are unchanged. Maps for drivers and dispatchers open the hospital's current position at once when an administrator corrects it; the planned location and times change only when the dispatcher accepts the configuration review. The server and database shall enforce the direction's own time rules. | TC-C07 |
| FR-059 | Should | The dispatcher dashboard shall offer a calendar view (**มุมมองปฏิทิน**) beside the table and map views (24 December 2026). The dashboard shall open on the map view until the dispatcher chooses another view, and then open on the last chosen view on that device (26 December 2026). Each day shall show its number of trips, how many still wait for approval or a vehicle (**ค้าง**), and whether the service is closed (**ปิด**), highlighted when a closed day still has trips; cancelled and rejected bookings are not counted. Choosing a day shall list its trips in time order with direction, status and the next step. The calendar, map and timeline shall share one date, starting on today or else the next day with trips. Vehicle and driver status shall stay visible in every view and always describe today. The screen shall say when counts cover only loaded bookings. When an active driver is off (FR-055), an open day from today on shall also show how many drivers work out of all active drivers (**ขับได้ 1/3**), highlighted when nobody works and the day has trips; choosing the day names who is off and who works, or says that every driver is off. Only dispatchers receive these days off, without the reason. | TC-D07 |
| FR-060 | Should | The dispatcher dashboard shall start with **ต้องทำตอนนี้**, the work that needs a dispatcher now, in every view (24 December 2026). In this order: an unresolved incident; a trip not yet approved or without a confirmed vehicle and driver from 3 hours before its appointment or collection time until the end of that day (25 December 2026); an assigned trip whose driver has not recorded leaving 10 minutes after the planned departure; any other trip today or tomorrow not yet approved or without a confirmed vehicle and driver; a vehicle or driver waiting for a readiness check, except after a normal handover (FR-019); a schedule to review after a settings change; and a trip whose appointment day passed before it started (FR-056). Each trip shall appear once under its most urgent reason, earliest first, with the button for its next step; five items are shown until the dispatcher asks for all. A trip near or past its time without a vehicle shall state how long is left or how long ago the time passed, and offer a call to the contact person; once the time has passed, an approved trip offers a new time (FR-063) or cancellation (FR-062). **จัดรถและคนขับ** marks such a passed trip **เลยเวลานัดแล้ว** (or **เลยเวลารับแล้ว**) with the same steps and opens its form with the new-time fields. For a late departure the dispatcher can call the driver and the contact person; driver phone numbers shall be sent only to dispatchers and administrators. When nothing is waiting, one line says so. A trip still waiting on a day when every driver is off shall say **คนขับหยุดทุกคน** and come first among the waiting trips. The list sends no message and changes no trip. | TC-D08 |
| FR-061 | Should | When a dispatcher opens a trip to assign, the system shall fill in the best free vehicle and driver, marked **แนะนำ**, and list the others best first with the reason each fits or not (24 December 2026). The best vehicle supports the patient, is free and has the least extra equipment; the best driver works that day, is free and has the fewest trips that day. Vehicles that do not support the patient, inactive resources, drivers on a day off and resources with a trip less than one hour apart cannot be chosen; overlapping planned times and an unconfirmed readiness are notes and can be chosen (FR-019). Nothing is filled in when nothing is free, or over a dispatcher's or saved choice. This is advice only: it reserves nothing, the dispatcher decides, and scheduling and assignment check everything again. Without a route the advice omits overlaps and says so. The vehicle counts on the page shall describe the trip's day. | TC-D09 |
| FR-062 | Must | Dispatchers shall cancel an approved, scheduled or assigned booking, including one whose driver has started but not collected the patient, with a required reason and an explicit confirmation (24 December 2026). The booking becomes CANCELLED, its reservation is released, history is kept, the requester is notified through LINE and sees the reason on the authenticated status page. The message itself does not contain the reason. After Start Trip the vehicle and driver stay held until readiness is confirmed. The screen shall remind the dispatcher to call an assigned driver, because drivers receive no LINE message (FR-040). | TC-D10 |
| FR-063 | Must | Dispatchers shall change the appointment time (or the collection time of a trip home) of an approved, scheduled or assigned booking until the patient is collected, together with its vehicle, driver and schedule, with a required reason (24 December 2026). The new time shall be in the future, within service hours (FR-053), at least 48 hours after the request was sent and at most 90 days ahead (FR-006), and pass every schedule check. Whole-hour times and the hourly booking limit (FR-057) apply to citizens only. If any check fails, the old time and schedule stay. The audit keeps the old time, new time, reason and actor. The requester sees the new time on the status page and in the assignment message. | TC-D10 |
| FR-064 | Must | Sign-in shall be limited by failed attempts in a 15-minute window without one person's failures blocking others who share the hosting proxy (24 December 2026): 10 staff and 20 LINE failures per client address, 30 failures per staff account, and 300 per connection address. Successful sign-ins do not count. | TC-A08 |
| FR-066 | Must | Staff shall stay signed in after refreshing or reopening the page, for at most 12 hours from sign-in or until they sign out (24 December 2026). The session key shall be kept in an HttpOnly, Secure, SameSite=Strict cookie that page scripts cannot read, and accepted only with a header that other websites cannot send. Signing out, suspension, a role change and a password reset end the session on the server at once (FR-045). One browser holds one staff account per role (dispatcher, driver, administrator), so tabs of different roles stay signed in side by side; signing out ends only that role, and other tabs of the same role follow when its account changes. The role a page names only selects the session; authority always comes from the account. An unreachable service shall offer a retry, not sign the person out. Citizen sign-in through LINE is unchanged. | TC-A09 |
| FR-067 | Must | The requester's open booking status page and booking list shall show changes without a manual reload, checking every 25 seconds and at once when the page becomes visible or the connection returns (24 December 2026). Checks shall stop while the page is hidden and, on a status page, when the booking is completed, cancelled, rejected or aborted. A form or an open cancellation confirmation shall never be refreshed. The page shall show when it was last updated, announce only a changed status to assistive technology, keep the last status with a retry message during an outage, and remove the booking when access or the sign-in is lost. | TC-C08 |
| FR-068 | Should | The system shall warn, and never block, when a patient already has another active booking on the same Bangkok day in the same direction (24 December 2026). The requester shall see only their own such bookings on the review page before sending, and may still send. The dispatcher shall see such bookings from every account automatically when opening a request, and may still approve. A failed dispatcher check shall say so and offer a retry. Waiting requests that match shall also be marked in the dispatcher's table, calendar and map, wherever a request can be approved without opening it. Section 2.3.1 defines the match. | TC-D12 |
| FR-069 | Should | When a booking is not yet approved or has no confirmed vehicle and driver from the day before its appointment or collection time (Bangkok date), the requester's status page shall say that no vehicle is arranged yet and offer a call to the municipality; once the time has passed it shall say so (25 December 2026). No message is sent. | TC-C09 |
| FR-070 | Should | The dispatcher dashboard shall list **ผู้จองไม่ได้รับ LINE**: requesters whose latest LINE message finally failed (no retry left), until the end of the appointment day (Bangkok date), with what they have not been told, the patient, the appointment, a call to the contact person and a way to open the trip (25 December 2026). A failed booking receipt and a COMPLETED trip are not listed, and a later sent or failed message replaces an earlier one. **โทรแจ้งแล้ว** records who called and when, and removes the entry; it shall not resend a message, mark it delivered or change the trip. Nothing is shown when there is no one to call. Only dispatchers shall receive this list. | TC-N03 |
| FR-071 | Should | The administrator overview shall show **รถและคนขับวันนี้**: how many vehicles and drivers are working, free, waiting for readiness, in an incident, off or turned off today, and a list of those with a problem, a running trip or a later trip, problems first (25 December 2026). It shall use the same status words and rules as the dispatcher dashboard, update by itself about every 25 seconds while the page is visible, state the time of the data, and say when an update failed. It is view only. The server shall send only vehicle and driver names and the finished status: no booking reference, patient, contact, place or reason. Status comes from recorded milestones and planned times, not from GPS. Only administrators shall receive this list. | TC-A10 |

Notification provider acceptance shall not be displayed as message-read confirmation. Transient delivery failure shall retry with stable deduplication keys and bounded scheduling; permanent failure shall be visible to authorized staff. Missing credentials shall not produce fake delivery success. No confidential clinical content shall be included in messages.

Administrative geospatial and closure changes shall not silently approve operational replacements or cancel assigned jobs. Administrators initiate configuration changes; dispatchers own confirmation of replacement schedules, including UC-28. Suspected duplicates shall support human review, not automatic abuse rejection based on unapproved heuristics.

#### 2.5.1 Notification event and recipient matrix

| Event | Required audience | Minimum permitted content |
|---|---|---|
| Request received | Requester; dispatcher work queue | Outcome in plain Thai and authenticated status link |
| Final assignment | Requester; the assigned driver sees it in the application | Confirmed pickup time and authenticated status link |
| Schedule/destination change | Requester; dispatcher change record | Revised time or hospital and authenticated status link |
| Reassignment | Requester | Revised pickup time; superseded driver loses operational access |
| Failed pickup | Requester; dispatcher work queue; reporting driver receives an on-screen confirmation | Failed-pickup outcome and authenticated status link |
| Incident or resolution | Requester; dispatcher work queue | Outcome and next-action guidance without clinical detail |
| Rejection or cancellation | Requester; dispatcher record | Outcome; the reason is read only through the authenticated status link. Closing as เลยวันนัด (FR-056) sends nothing |
| Arrival at the hospital or home/COMPLETED | Requester; dispatcher record | Actual completion outcome; do not imply that readiness is already confirmed |
| ABORTED | Requester; dispatcher record | Distinct ended-early outcome with authenticated status link, not a false completion |
| Approval | Requester, after the undo time of FR-024 | Approved, and the pickup time follows when a vehicle is assigned |
| Vehicle leaves to collect the patient | Requester | Vehicle is on its way; prepare the patient |
| Approval undone after its message was already being sent, or a corrected trip status | Requester | Corrected status and authenticated status link |
| Start Trip and its undo, patient collected, departure with the patient, readiness confirmation, proposed schedule | No message | — |

Every message also carries the booking reference, hospital and appointment time. The dispatcher audience is served by the dispatcher's authenticated request and trip screens. No LINE message is sent to staff. Reporting staff receive an immediate API/UI confirmation. Multiple roles held by one person shall not create duplicate messages for the same event/recipient.

Messages shall exclude patient names, phone numbers, pickup coordinates/addresses and detailed patient dispositions by default. Provide necessary timing and an authenticated link for authorized details. Loss of recipient authorization shall block sensitive link access even if an earlier message exists. Citizen messages shall use formal, plain Thai without status codes or system terms; they shall name the hospital and appointment time so the requester recognises the booking, and color shall never be the only sign of the status. A proposed schedule sends no citizen message; the citizen is told the pickup time once, at final assignment.

Delivery shall permit five attempts total: the initial attempt and up to four retries, scheduled after delays of 1, 5, 30 and 120 minutes from the preceding failed attempt. If a provider explicitly requires a later retry time, respect that later time while retaining the five-attempt bound. Transient failures alone are retryable; permanent failures such as an invalid/unverified recipient shall go directly to the visible failure queue. Exhausted retries shall also enter that queue with attempt count, sanitized failure, event/recipient reference and next staff action. The administrator screen shows configuration and service failures without patient or booking details, and a named administrator claims each one and records a review note. The server keeps the same review for dispatchers with booking references, but the dispatcher screens show only the requesters to call (FR-070), not this review (project owner decision, November 2026; revised 25 December 2026). A retry stops when the LINE retry key expires after 24 hours and then needs review. Retries shall retain the event/recipient deduplication identity and shall not create a second operational transaction or false read receipt.

### 2.6 Corrections, cancellation, incidents and readiness

| ID | Priority | Requirement | Acceptance tests |
|---|---|---|---|
| FR-048 | Must | Only dispatchers shall correct an accidentally recorded milestone to its immediately preceding permitted milestone, with reason, preserved history and physical-state confirmation, and not while an incident is open. The correction leaves the schedule unchanged. Actual pickup and terminal work shall not be reversed. | TC-R02 |
| FR-049 | Must | Only dispatchers shall record ABORTED from PICKED_UP or IN_TRANSIT when transport ends without hospital handover, with reason, actual end time/location and patient handoff/next arrangement; readiness holds shall remain. | TC-R03, TC-R04 |
| FR-050 | Must | Administrators shall maintain closure dates; new closures shall flag existing assignments for dispatcher review without silently cancelling them, and new/changed schedules shall enforce closures. An administrator may delete a closure after confirming, which opens that day for bookings again and removes it from the list. Deletion shall need the current revision and no reason, be audited with the deleted values, leave existing bookings unchanged and keep any review already waiting for the dispatcher (added 23 December 2026). | TC-A02 |
| FR-051 | Must | After actual pickup, a dispatcher shall change to an active supported hospital only through a justified, versioned route-leg revision on the same booking, preserving actual pickup/history, confirming current location and revalidating resources/downstream work; ABORTED shall be used only if transport actually ends without handover. It is not offered and is refused for a trip home, where incident reporting and ABORTED apply (FR-058). | TC-R05 |

| Situation | Required procedure |
|---|---|
| Citizen cancellation before Start Trip | Verify ownership/cutoff, record cancellation and release applicable reservation without deleting history |
| Appointment day passed, trip never started | Dispatcher confirms **ปิดงาน · เลยวันนัด** (FR-056): CANCELLED with reason "เลยวันนัด", reservation released, no notification; check with an assigned driver first if the patient may have travelled |
| Dispatcher cancellation after Start Trip but before actual pickup | Require reason; cancel under dispatcher authority and retain operational readiness holds |
| Accidentally recorded Start Trip | Only dispatcher may undo before Depart Origin, with reason and history; do not unlock a citizen cutoff already established by a real start/reassignment. The server accepts this undo, but no screen offers it; staff reassign or cancel the trip instead |
| Failed pickup | Driver records reason before pickup; CANCELLED, reservation released, physical readiness still controlled |
| Incident/breakdown | Driver reports; preserve actual stage and block progression until resolved. When the driver fixes the problem, the assigned driver may resolve their own incident with a note on what was done and continue from the same stage; the dispatcher sees the incident and note in the trip history. If the driver cannot fix it, the driver contacts the dispatcher, who may resolve, reassign, cancel or ABORT |
| Safe continuation | Dispatcher records reason and confirmed resolution; resume only when domain/resource constraints permit |
| Patient already onboard, transport cannot reach hospital | Record ABORTED with actual end/disposition; never relabel as failed pickup, routine citizen cancellation or completed handover |
| Readiness after ended work | One dispatcher confirmation per held trip releases its held vehicle and driver together (all or nothing) and means they are back at the current depot and ready; no location choice or typed reason is required, and the history records the fixed text "ยืนยันความพร้อม" with the dispatcher and time. Before confirming, the dispatcher sees what happened: the last incident, failed pickup, cancellation, stop or handover with the message written then (for a stopped trip, the incident report). Enforce the active-work check. Finalize an ended open incident only after its last hold is released (revised 17 December 2026). When every open hold on the vehicle and driver of the next assigned trip comes from a trip that ended normally with hospital handover, the driver's Start Trip on that trip confirms their readiness itself, at that trip's origin (the driver judges it), and the history records the fixed text "คนขับยืนยันความพร้อมเมื่อเริ่มงานถัดไป" with the driver and time; holds from an incident, failed pickup, cancellation or ABORTED still need the dispatcher (revised 19 December 2026) |

COMPLETED, CANCELLED, REJECTED and ABORTED are terminal booking outcomes. Terminal outcome alone shall not waive remaining operational holds or privacy restrictions. Original incident/events shall remain in history when resolution or correction records are appended.

#### 2.6.1 Destination change after actual pickup

This is distinct from pre-pickup modification/reassignment. The dispatcher shall retain the same booking/reference and actual pickup event. The driver shall not independently change the recorded destination, restart the trip, re-record pickup or reopen citizen cancellation.

This continuation applies to a supported-hospital destination during the same active pickup journey. It does not introduce standalone hospital-to-hospital transfer, which remains outside scope, and it does not apply to trips home (FR-058).

The dispatcher shall record the reason, an active supported destination hospital, a physically confirmed current location and the proposed continuation. Physical confirmation shall be no older than five minutes, no later than server time and not earlier than actual Start Trip. Obtain a verified route from that location to the new hospital, recompute remaining travel/readiness and evaluate the current vehicle/driver and affected later work. Preserve the prior hospital, appointment commitments, route estimates and milestones in history; never alter them merely to fabricate an on-time arrival. Revised arrival estimates and lateness shall be recorded separately from the original target.

Keep PICKED_UP or IN_TRANSIT according to the confirmed physical state. A destination revision is not permission to reassign an onboard patient through the pre-pickup reassignment command. If a different transport arrangement is actually needed, record dispatcher intervention and the real handoff/disposition; ABORTED is appropriate only when this booking's transport actually ends without hospital handover.

Commit the new route-leg version, destination/estimate changes, revision or execution invalidation, affected resource/downstream validation, audit and applicable outbox in one transaction. Failure shall preserve the earlier committed route/assignment and keep incident/hold restrictions visible. Stale driver commands shall fail and require reloading the new operational view. An active late trip may overrun its planned service interval; do not falsify timestamps to fit the normal booking formula or allow incompatible later work. Downstream conflicts require dispatcher resolution before confirming a continuation that purports to make those resources available.

### 2.7 Required report contents

The daily manifest shall contain booking reference/date, direction (FR-058), patient/requester names, authorized contact, pickup address/village/coordinates/landmark, destination and appointment, calculated departure/pickup and actual origin, vehicle/driver, mobility, lifecycle status, earlier verification records and permitted exception notes. Exclude prohibited clinical data.

The monthly workbook shall contain: (1) service summary with requests, approved/completed/cancelled/rejected/aborted/failed-pickup totals and completion rate; (2) totals by every configured service village; and (3) hospital/fleet summary by hospital, vehicle, driver, mobility, direction and outcome. ABORTED shall not count as completed or failed pickup. Reports shall enforce authorized scope/field minimization, state the reporting period/export time and record export activity. Final municipal field acceptance is O-06.

#### 2.7.1 Period, counting and rate definitions

Daily and monthly reports shall select the booking cohort by appointment date in Bangkok time: the start of the selected day/month inclusive to the start of the next day/month exclusive. Use a transactionally consistent dataset and label the export's `as of` timestamp, filters and Bangkok reporting period. Counts describe the selected cohort as known at generation time; they are not counts of events merely received during the calendar month. A trip home is selected by its collection date, and the monthly report also splits its counts by direction (FR-058).

The monthly cohort includes all valid submitted booking references in that appointment period. The daily dispatch manifest additionally selects bookings with committed assignment history; retain relevant cancelled/aborted/completed assigned trips and their historical crew references rather than inventing assignments for pending requests. The exported filters shall make this difference explicit. A daily operational summary, if included, shall state whether it describes assigned-manifest rows or the full request cohort and shall not mix their totals.

Every booking shall belong to exactly one current outcome/state bucket:

- `completed`: current state COMPLETED.
- `aborted`: current state ABORTED.
- `failed_pickup`: current state CANCELLED with a recorded FAILED_PICKUP event.
- `other_cancelled`: current state CANCELLED without a FAILED_PICKUP event.
- `rejected`: current state REJECTED.
- Open work: counts for each of REQUESTED, APPROVED, SCHEDULED, ASSIGNED, PICKING_UP, PICKED_UP and IN_TRANSIT.

The sum of these mutually exclusive buckets shall equal total distinct booking references in the cohort. A displayed combined cancelled total, if present, shall be explicitly labeled `failed_pickup + other_cancelled` and shall not be added again to those subcategories. Approved totals shall be a separate activity measure: distinct cohort bookings that have an APPROVE event by the report's `as of` time, not counting an approval undone later (FR-024); this may overlap later outcomes and shall not be summed into the outcome total.

```text
Service completion rate (%) =
  completed / (completed + aborted + failed_pickup) * 100
```

This rate measures completed versus the specified ended service attempts; rejected, other-cancelled and open work are excluded from its denominator. If the denominator is zero, display `N/A`, not zero percent. Calculate from unrounded counts and display to one decimal place. Village, hospital and fleet groupings shall use the same cohort and category rules, with a clearly labeled unassigned/not-applicable bucket where no resource was assigned. The API and exported sheets shall use these same definitions.

## 3. Non-functional Requirements

| ID | Requirement | Verification/acceptance basis |
|---|---|---|
| NFR-01 | A normal booking shall be completable within 120 seconds. | Project owner decision (10 December 2026): no participant usability test for this release; the owner's own timed walkthrough on their devices is recorded instead. The cohort method in section 7.3 applies only if a participant test is run later |
| NFR-02 | Defined scheduling simulations shall produce zero vehicle or driver reservation collisions. | Deterministic scenarios, boundaries and concurrent transaction tests |
| NFR-03 | Citizen UI shall target WCAG 2.1 AA practices, at least 16px primary text, high contrast and at least 48px touch targets. | Automated checks plus manual keyboard/focus, screen-reader, contrast, text-size and touch inspection |
| NFR-04 | The system shall enforce transport-data minimization, explicit consent and verified purpose/role/ownership controls. | Privacy review, negative authorization tests, field inspection and consent/audit evidence |

### 3.1 Security and privacy qualities

Production access shall use HTTPS. Passwords and session tokens shall not be stored in plaintext; secrets shall remain server-side and outside version control/frontend bundles. Authentication, ownership, account status and role authority shall be validated on every protected operation. User input shall be validated at the API boundary; SQL access shall use parameterization and database constraints. Untrusted client role, state, routing estimates or lifecycle recording time shall not become authority.

Session expiry/revocation/logout shall deny subsequent protected access without a prototype fallback. Authentication abuse controls and safe errors shall avoid exposing credentials or unnecessary internal details. Personal data shall not be sent to unapproved third-party services or third-party AI systems. The municipality shall confirm applicable privacy roles, notices, legal basis, caregiver authority and retention procedures; this specification is not a legal approval.

The following permission matrix is normative. `Own` means authenticated requester ownership; `Assigned` means the current driver execution within authorized shift/active-overrun scope; `Operational` means necessary dispatcher service access; `Aggregate` excludes patient/contact/pickup details. A dash means denied. Role selection in a prototype is not a grant of any permission.

| Action/data | Citizen | Dispatcher | Driver | Administrator |
|---|---|---|---|---|
| Consent and saved profiles | Own | — | — | — |
| Create/review own draft and submit | Own | — | — | — |
| Read booking operational details | Own | Operational | Assigned active work; own later-day trips, view only | — |
| See today's vehicle and driver status | — | Operational | — | Names and status only, view only (FR-071) |
| Read ended-trip history | Own booking status | Operational | Own trips without patient name, contact, address or coordinates (FR-032) | Aggregates, plus a trip list with reference, appointment/start/handover times, village, hospital, vehicle, driver, status and a fixed end-reason category only |
| Citizen cancellation | Own, before Start Trip | Separate justified dispatcher cancellation before pickup | — | — |
| Approve/reject, schedule/assign, pre-pickup modify | — | Yes, with applicable guards/reasons | — | — |
| Driver Start Trip/departure/pickup/transit/handover | — | — | Assigned, ordered and version-checked | — |
| Report failed pickup | — | Separate cancellation/intervention procedure | Assigned, before pickup only | — |
| Report transport incident | — | Operational | Assigned active work | — |
| Resolve own transport incident and continue | — | Yes, with reason | Assigned active work, with a note on what was done | — |
| Change post-pickup destination, correct, ABORT or confirm readiness | — | Yes, with physical/state/reason constraints | — | — |
| Manage accounts/roles/resources/windows/master data/configuration/closures | — | Read needed operational catalog only | Read needed assigned context only | Yes, with deactivation/revocation safeguards |
| Confirm geospatial replacement schedule | — | Yes, UC-28 | — | Initiate configuration/proposal only |
| Read audit/history | Own status/history only | Necessary operational history | Minimized own history | Protected administrative/minimized audit: administrative changes with before/after and a reason where FR-046 requires one; trip activities with action, booking reference, status change, fixed end-reason category, actor/role and time only (no patient details or free text typed by users) |
| Export patient-bearing daily manifest | — | Yes, for authorized service work | — | — |
| Export monthly aggregate report | — | Yes | — | Yes |
| Review booking delivery failures | — | Requesters to call for upcoming trips (FR-070); the full review queue is server only (section 2.5.1) | Own command acknowledgement only | Sanitized configuration/service diagnostics only |

Administrators shall not receive patient-bearing exports or operational detail merely because of administrator status. Where one person performs multiple duties, use explicitly authorized role context; do not assume an administrator inherits dispatcher powers. Access reduction shall deny the next protected request after the revocation/account-change transaction commits. Approved privacy/support procedures outside this matrix require explicit documented authorization rather than an implicit broad access exception. Test both allowed actions and negative cells under TC-P02.

### 3.2 Reliability, consistency and recovery

Booking state, reservations, lifecycle events, holds, audit and applicable outbox entries shall commit atomically. Invalid/stale/concurrent operations shall not partially update records. Requests shall use stable event identity for safe retries; uncertain outcomes shall be reconciled with server state. Client pending/error states shall preserve valid input and prevent duplicate uncontrolled submission.

Routing failure shall preserve the existing booking/schedule and block unverified assignment. Notification failure shall not undo a valid committed transaction. Reconnection shall not skip milestones or create a false successful update. Backup and recovery procedures shall preserve both operational state and required history; restore shall be tested before live operation.

### 3.3 Performance, availability and maintainability

The following values are adopted project targets. The technical/service owners shall verify hosting feasibility and demonstrate them; municipal operational acceptance remains O-07. A feasibility failure requires a recorded owner decision and controlled baseline revision, not silent relaxation or a false passing result.

| ID | Adopted measurable target | Measurement/acceptance |
|---|---|---|
| NFR-P01 | Support 50 concurrent users | Record a reviewed workload mix, dataset, operation rate and test duration; exercise realistic citizen and staff operations rather than idle sessions alone |
| NFR-P02 | At least 95% of normal interactive API requests complete within 2 seconds under the agreed 50-user workload | Measure request-to-complete-response latency in the documented test environment; classify export generation and third-party-routing operations separately; errors do not count as successful business outcomes |
| NFR-P03 | At least 95% of routing-dependent interactive operations complete within 10 seconds under the agreed workload | Include provider interaction; a timeout shall show a clear failure with unchanged committed state, not fake scheduling success. Report availability/functional failures separately from latency |
| NFR-P04 | At least 99.5% availability during published service hours | Measure monthly across published open days during the configured service hours (default 08:00–16:00 Bangkok time). All unavailability of required booking/dispatch/driver service during those hours counts; do not silently exclude maintenance or provider-caused service failure |
| NFR-P05 | RPO at most 1 hour; protected automated database backup/recovery-point creation at least hourly | Monitor failed/stale backups; protect backups outside the primary database failure domain with restricted access and approved encryption. Prove restoration to a recovery point no more than one hour before the injected failure |
| NFR-P06 | RTO at most 4 hours | Measure from declared service failure until restored application/database service, access controls, history and pending-outbox behavior are verified; complete restore rehearsal before release and after material recovery-affecting changes |

For availability, usable critical service means the authenticated booking/status, dispatcher review/assignment and driver-recording paths function; showing a landing page while these fail is not availability. Record actual downtime and calculate `100 * (published service minutes - unavailable minutes) / published service minutes`. If no service minutes exist in a period, display `N/A`. Backup retention duration remains governed by O-04; the hourly recovery target does not invent a retention schedule.

Before release, verify the probes, downtime accounting and alerts with controlled outages and report availability over the actual pilot observation window. Label a partial-month observation as partial; do not claim that a short rehearsal proves a complete production month. The 99.5% monthly service-hour objective remains an operational obligation after activation, with the first complete monthly result reviewed by the service owner.

The code shall separate presentation, authenticated interfaces, domain rules and persistence. Schema changes shall use versioned migrations; applied migration history shall not be edited. Tests and requirement IDs shall remain traceable. Errors, audit and notification outcomes shall be observable to authorized operators without leaking secrets or clinical content. Logs shall support incident investigation under the approved retention/access policy.

The citizen interface shall be tested inside LINE by the project owner on their own devices (an iPhone was tested on 4 December 2026; an Android device is tested if one is available). Staff web checks shall cover the browsers available to the owner, with exact OS/browser/LINE versions recorded for the tested release. Automated desktop emulation supplements, but does not replace, real-device LIFF validation. Critical tasks shall remain understandable on small screens and when external services are unavailable.

## 4. System Architecture

### 4.1 Logical architecture and external boundaries

The system shall use the existing React/TypeScript frontend, a Node.js JSON API and PostgreSQL/PostGIS. LINE supplies citizen identity and applicable messaging; an approved routing service supplies travel estimates; approved map/navigation services support location interactions. Browser clients shall not access the database directly.

```mermaid
flowchart TB
  citizen["Citizen or caregiver"] --> oa["LINE OA rich menu"]
  oa --> liff["Existing booking UI in LIFF"]
  staff["Dispatcher, driver and administrator"] --> web["Existing authenticated staff web UI"]
  liff --> api["Node.js JSON API"]
  web --> api
  api --> auth["Identity, role and ownership checks"]
  auth --> domain["Booking, scheduling and lifecycle rules"]
  domain --> route["Approved routing adapter"]
  domain --> tx["Transactional repositories"]
  tx --> db["PostgreSQL and PostGIS"]
  db --> worker["Notification delivery in the API service, off unless enabled"]
  worker --> line["LINE Messaging API"]
```

### 4.2 Component responsibilities and interfaces

| Component | Responsibility | Related requirements |
|---|---|---|
| Citizen presentation | Consent, profiles, intake, maps, review, own status/cancellation | FR-001–FR-014, FR-058, FR-065, FR-067–FR-069 |
| Dispatcher presentation | Review, scheduling, assignment, modifications, operations and exports | FR-023–FR-029, FR-031, FR-043, FR-047–FR-049, FR-051, FR-056, FR-058–FR-063, FR-068, FR-070 |
| Driver presentation | Scoped work, origin/navigation, ordered milestones, problem reports and minimized history | FR-032–FR-039, FR-055, FR-056, FR-058 |
| Administration presentation | Master data, accounts, geography, closures, audit and reporting permissions | FR-041–FR-047, FR-050, FR-052–FR-055, FR-057, FR-071 |
| API/auth layer | Verified identities, purpose-limited reads/writes, validation, revisions and safe errors | All protected requirements, FR-064, FR-066, NFR-04 |
| Domain services | Schedule arithmetic/constraints, lifecycle, reassignment, corrections, revised route legs and readiness | FR-015–FR-022, FR-025–FR-028, FR-031, FR-033–FR-039, FR-048–FR-051, FR-053, FR-055–FR-063 |
| Database/repositories | Atomic writes, constraints, schema/version history and audit/outbox persistence | FR-002, FR-012, FR-020–FR-021, FR-044–FR-046 |
| Notification delivery | Minimized templates, deduplication, retry and delivery-status evidence | FR-040 |

The API shall expose JSON boundaries for public configuration; staff/LINE login, current identity and logout; catalog; consent; owner-scoped profiles; free booking hours and the same-day check; booking create/read; lifecycle commands; schedule/assignment/modification; suggested vehicles and drivers; readiness; driver later-day and missed trips and minimized history; authorized master/account/availability management; recalculation review; delivery-failure review; closures/audit; and reports. Implementation of a boundary is not implied merely by its inclusion here.

The [detailed API document](../guides/API.md) and current physical schema provide existing concrete endpoint/field contracts. Remaining endpoint contracts shall be completed consistently with this SRS before their clients are wired. Command inputs shall include appropriate event identity and current revision/execution preconditions. The server shall own actor identity, state transitions, validated routes and recording timestamps. Actual end/handoff confirmation inputs shall be validated against server time and history.

### 4.3 UI ownership and implementation trace

| Route/surface | Existing implementation owner | Requirement scope |
|---|---|---|
| `/booking/*` | [BookingPage](../../src/pages/BookingPage.tsx) | FR-001–FR-014, FR-058, FR-065, FR-067–FR-069, citizen aspects of FR-040; NFR-01, NFR-03, NFR-04 |
| `/staff/login` | [StaffLoginPage](../../src/pages/StaffLoginPage.tsx), [RequireStaff](../../src/components/RequireStaff.tsx) | Verified staff authority, FR-045, FR-064, FR-066, NFR-04 |
| `/dispatcher/*` | [DispatcherPage](../../src/pages/DispatcherPage.tsx), [operational controls](../../src/components/DispatcherOperations.tsx) | FR-015–FR-029, FR-031, FR-043, FR-046–FR-049, FR-056, FR-058–FR-063, FR-068, FR-070 |
| Post-pickup destination change in dispatcher trip operations | Dispatcher trip operations with separate destination preview/commit controls | FR-051; same booking and actual phase with versioned route-leg history |
| `/driver/*` | [DriverPage](../../src/pages/DriverPage.tsx), [driver API adapter](../../src/services/driverApi.ts) | FR-019–FR-021, FR-032–FR-039, FR-055, FR-056, FR-058; dispatcher-owned exceptions remain dispatcher decisions |
| `/admin/*` | [AdminPage](../../src/pages/AdminPage.tsx) | FR-040–FR-047, FR-050, FR-052–FR-055, FR-057 |
| Domain/API/storage | [Lifecycle](../../src/domain/lifecycle.ts), [scheduling](../../src/domain/scheduling.ts), [assignment](../../src/domain/assignment.ts), [API](../../server/app.mjs), [repositories](../../server/repository.mjs) | Server invariants, authorization and data consistency |

These are ownership pointers, not completion claims. The existing [actor/use-case catalog](../../reference_files/use-case-list.md) and [maintained diagram source](../../reference_files/use-case-diagram.md) preserve UC-01–UC-29. Original and detailed FR identifiers shall use the crosswalk in the preserved SRS; no IDs shall be silently repurposed.

### 4.4 Booking and dispatch activity

```mermaid
flowchart TD
  identity["Verify citizen identity"] --> consent{"Consent accepted?"}
  consent -->|"No"| contact["Record refusal and offer municipal contact"]
  consent -->|"Yes"| form["Enter and review transport request"]
  form --> valid{"Server validation passes?"}
  valid -->|"No"| preserve["Preserve valid input and show errors"]
  preserve --> form
  valid -->|"Yes"| requested["REQUESTED with unique reference"]
  requested --> review["Dispatcher review and conflict investigation"]
  review --> decision{"Decision"}
  decision -->|"Pending resources"| requested
  decision -->|"Justified rejection"| rejected["REJECTED"]
  decision -->|"Approve"| approved["APPROVED"]
  approved --> schedule["Confirm validated non-reserving schedule"]
  schedule --> scheduled["SCHEDULED"]
  scheduled --> checks{"Final checks pass?"}
  checks -->|"No"| keep["Keep prior state and resolve conflict"]
  keep --> checks
  checks -->|"Yes"| assigned["ASSIGNED with reservations, audit and outbox"]
```

### 4.5 Lifecycle state model

The following state diagram shows principal paths. Incident and hold records supplement the state; Start Trip is not an extra booking state. Every transition remains subject to actor, ownership, revision, timing and physical-state rules.

```mermaid
stateDiagram-v2
  [*] --> REQUESTED
  REQUESTED --> APPROVED: Dispatcher approval
  APPROVED --> REQUESTED: Own approval undone within 15 seconds
  REQUESTED --> REJECTED: Justified rejection
  APPROVED --> REJECTED: Permitted justified rejection
  SCHEDULED --> REJECTED: Permitted justified rejection
  APPROVED --> SCHEDULED: Confirm non-reserving schedule
  SCHEDULED --> ASSIGNED: Final assignment
  ASSIGNED --> ASSIGNED: Start Trip records cancellation lock
  ASSIGNED --> PICKING_UP: Depart verified origin
  PICKING_UP --> PICKED_UP: Confirm actual pickup
  PICKED_UP --> IN_TRANSIT: Depart for hospital
  IN_TRANSIT --> COMPLETED: Confirm hospital handover
  PICKED_UP --> PICKED_UP: Dispatcher confirms versioned destination revision
  IN_TRANSIT --> IN_TRANSIT: Dispatcher confirms versioned destination revision
  REQUESTED --> CANCELLED: Authorized cancellation
  APPROVED --> CANCELLED: Authorized cancellation
  SCHEDULED --> CANCELLED: Authorized cancellation
  ASSIGNED --> CANCELLED: Citizen before Start Trip or dispatcher before pickup
  PICKING_UP --> CANCELLED: Failed pickup or justified dispatcher cancellation
  PICKING_UP --> ASSIGNED: Permitted reassignment or safe correction
  IN_TRANSIT --> PICKED_UP: Safe preceding-milestone correction
  PICKED_UP --> ABORTED: Dispatcher records actual end and disposition
  IN_TRANSIT --> ABORTED: Dispatcher records actual end and disposition
  COMPLETED --> [*]
  CANCELLED --> [*]
  REJECTED --> [*]
  ABORTED --> [*]
```

### 4.6 Identity and booking sequence

```mermaid
sequenceDiagram
  participant Citizen
  participant Liff as LIFF UI
  participant Api as Application API
  participant Line as LINE identity service
  participant Db as Database
  Citizen->>Liff: Open rich-menu link
  Liff->>Api: Exchange original ID token
  Api->>Line: Verify identity token
  Line-->>Api: Verified identity or rejection
  alt Verified and eligible
    Api->>Db: Issue revocable application session
    Api-->>Liff: Session and current configuration
    Citizen->>Liff: Review notice and decide
    Liff->>Api: Record consent decision
    Api->>Db: Persist requester, version, decision and time
    alt Consent accepted
      Citizen->>Liff: Review and submit transport details
      Liff->>Api: Submit intake using own accepted consent
      Api->>Db: Validate and commit REQUESTED
      Api-->>Liff: Reference and authoritative status
    else Consent refused
      Liff-->>Citizen: Stop booking and offer municipal contact
    end
  else Invalid or revoked identity
    Api-->>Liff: Deny without a demo fallback
  end
```

### 4.7 Assignment and notification sequence

```mermaid
sequenceDiagram
  participant Staff as Dispatcher
  participant Api as API and domain
  participant Route as Routing provider
  participant Db as Transactional database
  participant Worker as Notification worker
  participant Line as LINE Messaging API
  Staff->>Api: Confirm schedule with current revision
  Api->>Route: Request verified travel estimates
  Route-->>Api: Estimates or failure
  alt Valid routes and schedule
    Api->>Db: Persist non-reserving SCHEDULED
    Staff->>Api: Confirm final assignment
    Api->>Db: Recheck constraints and atomically persist reservation, event, audit and outbox
    Db-->>Api: Commit or rollback
    Api-->>Staff: Authoritative result
    Worker->>Db: Read due committed outbox records
    Worker->>Line: Deliver with stable retry key
    Line-->>Worker: Acceptance or delivery error
    Worker->>Db: Record outcome or bounded retry
  else Invalid or unavailable route/schedule
    Api-->>Staff: Error with previous state preserved
  end
```

### 4.8 Post-pickup route revision sequence

The post-pickup destination operation shall have its own authenticated dispatcher boundary and shall not reuse the pre-pickup modification command with weakened guards. Its request shall contain event identity, expected booking/execution revision, destination hospital, reason, confirmed current location and physical-confirmation timestamp. The server shall obtain routes and recording timestamps and commit a new route-leg version without resetting actual pickup or the active phase. Exact transport/response schemas shall be maintained in the API specification; the implemented preview/commit contract is documented in [the API guide](../guides/API.md), with acceptance evidence and limitations in the integration plan.

```mermaid
sequenceDiagram
  participant Dispatcher
  participant Api as API and domain
  participant Route as Routing provider
  participant Db as Database
  Dispatcher->>Api: Propose new supported hospital with reason and confirmed current location
  Api->>Db: Verify dispatcher, active picked-up state and current execution
  Api->>Route: Obtain current-location to new-hospital route
  Route-->>Api: Verified estimate or failure
  Api->>Db: Revalidate remaining resources and affected later work
  alt Continuation is valid
    Api->>Db: Atomically save route version, estimates, revision, audit and outbox
    Api-->>Dispatcher: Same booking and actual phase with revised destination
  else Invalid, stale or unavailable
    Api-->>Dispatcher: Preserve prior committed route and show unresolved issue
  end
```

No diagram shall be interpreted as allowing a bypass of the validation/authorization conditions in section 2. The current UI and source flows provide presentation detail; this SRS governs the required operational semantics.

## 5. Data Management

### 5.1 Data dictionary and ownership

| Entity group | Principal information | Ownership/invariants |
|---|---|---|
| Users and sessions | User ID, role, account/access status, staff credential hash or verified LINE identity link, session hash/expiry/revocation | Privileged fields are server-managed; access reduction revokes sessions |
| Consent | Requester, notice version, decision and recorded time | Booking requires that requester's applicable accepted decision |
| Saved patient profiles | Patient/contact, mobility, service village and saved pickup reference | One per account; requester-owned; no cross-requester selection |
| Locations/villages/hospitals | Origin/destination points, village number/name and active status | Approved operational master data; active-village validation on server; pickup eligibility judged by the dispatcher |
| Service settings/closures | Depot, Bangkok timezone, administrator-set service hours, bookings per hour and contact phone, configuration revision and explicit closure dates/reasons | Configuration changes retain appropriate proposal/audit history |
| Vehicles/drivers/windows | Capabilities, active status, linked driver user, actual positions and availability windows | No unsafe deactivation; both resources must satisfy constraints |
| Booking | Unique reference, direction, requester/patient/contact and relationship (FR-065), consent/profile reference, pickup/hospital, appointment, mobility/assistance, status, start/cancellation lock, revision and execution version | 48-hour lead time; purpose-limited fields; exact lifecycle and owner scope |
| Schedule/reservation | Booking/version, direction, vehicle/driver, origin, route estimates/provenance, waiting, departure/pickup/arrival/readiness and commitment/release state | Non-reserving proposals distinct from committed reservations; overlaps only as accepted under FR-019, never appointments less than one hour apart (FR-021) |
| Hold/position updates | Resource, related trip where applicable, actual location, start/end, reason and confirming actor/time | Physical availability is not inferred from reservation cancellation |
| Events/incidents/disposition | Ordered commands/history, actor/time, reasons, incident resolution, actual end/location and patient arrangement | Preserve originals; corrections/resolutions are attributable |
| Revised route legs | Booking, ordered leg/version, prior leg, confirmed actual origin, new supported hospital, route provenance/estimate, revised arrival/readiness, reason and authorizing actor/time | Preserve original pickup/commitments and active phase; atomically invalidate stale route/execution actions; add versioned persistence for FR-051 |
| Verification | Booking, authorized actor/time, outcome and operational notes | Earlier records only (FR-030 withdrawn); kept unchanged, without clinical data |
| Notifications | Recipient, booking/event, template, deduplication key, attempt/outcome/retry state | Minimized payloads and safe retries; no false read receipts |
| Audit | Actor, action, entity, time and reason/history reference | Protected, attributable and purpose-limited |

Physical tables, columns, types, foreign keys, checks and indexes are defined by ordered migrations in [`database/migrations/`](../../database/migrations/), 001 to 037. They are the current physical-schema reference, not a declaration of complete requirements acceptance. Required changes shall use new versioned migrations. The `trip_route_legs` entity below is persisted by migration 009; implementation verification and remaining acceptance limits are recorded in the integration plan.

### 5.2 Core entity relationships

```mermaid
erDiagram
  users ||--o{ auth_sessions : authenticates
  users ||--o{ consent_records : decides
  users ||--o{ patient_profiles : owns
  users ||--o{ bookings : requests
  consent_records ||--o{ bookings : authorizes
  patient_profiles o|--o{ bookings : populates
  service_villages ||--o{ bookings : contains_pickup
  hospitals ||--o{ bookings : receives
  locations ||--o{ hospitals : locates
  locations ||--o{ schedules : defines_origin
  users ||--o| drivers : links_roster
  vehicles o|--o{ availability_windows : has_windows
  drivers o|--o{ availability_windows : has_windows
  bookings ||--o{ schedules : preserves_versions
  vehicles ||--o{ schedules : assigned
  drivers ||--o{ schedules : assigned
  bookings ||--o{ trip_events : records
  bookings ||--o{ trip_route_legs : preserves_route_versions
  locations ||--o{ trip_route_legs : defines_confirmed_origin
  hospitals ||--o{ trip_route_legs : receives_revised_leg
  users ||--o{ trip_route_legs : authorizes
  bookings ||--o{ trip_incidents : encounters
  bookings ||--o| trip_dispositions : ends_with
  bookings o|--o{ resource_holds : relates_to
  vehicles o|--o{ resource_holds : held
  drivers o|--o{ resource_holds : held
  vehicles o|--o{ resource_position_updates : positioned
  drivers o|--o{ resource_position_updates : positioned
  locations ||--o{ resource_position_updates : confirms_position
  bookings ||--o{ verification_logs : verified
  bookings ||--o{ notifications : queues
  users ||--o{ notifications : receives
  users ||--o{ audit_logs : acts
  locations ||--o| service_settings : depot
  users ||--o{ service_closures : maintains
```

This is a logical relationship view. SQL constraints define exact optionality, resource-target combinations, uniqueness and temporal/geographic restrictions. Audit entity references are polymorphic and shall not be falsely represented as a booking-only foreign key.

### 5.3 Data lifecycle, retention and protection

The system shall collect only transport identities/contact, pickup, assistance, appointment/destination and necessary operational/security records. It shall not collect diagnoses, symptoms, medical history, medical records, laboratory results, physician notes, national ID scans, payment data or unrelated marketing data.

Records shall be validated on entry, scoped on every read/write and minimized in reports, notifications and finished driver history. Personal data shall not be copied into unrestricted logs, demonstrations or public screenshots. Development/test databases shall use fictional records; demonstration villages and locations shall not be represented as approved municipality data.

Consent, booking/assignment changes, incident resolution and audit evidence shall remain reconstructable. Account/profile/master changes shall not break historical records. Deletion/anonymization shall follow approved retention and legal-hold policy O-04; the team shall not choose an arbitrary duration or silently remove coordinates immediately after completion.

Backups shall be protected with restricted access and handled under the approved policy. Restore tests shall verify bookings, schedules, history, permissions and pending notification work, including safe post-restore retries. Backup frequency, recovery point and recovery time are O-07 and must be closed before operational sign-off.

## 6. User Documentation

### 6.1 Required user-facing documents

| Deliverable | Audience | Mandatory content |
|---|---|---|
| Citizen quick-start guide | Citizens/caregivers, including seniors | Open rich menu, consent/refusal, self/caregiver form, assistance, GPS/manual pickup, 48-hour rule, review, reference/status, cancellation cutoff, municipal contact phone for questions (no telephone booking, FR-003) and 1669 |
| Dispatcher operating guide | Fleet coordinators | Triage, pending resources, separate approval/schedule/assignment, conflict resolution, justified rejection/change, chained origins, reassignment/handoff, incidents, ABORTED, corrections, readiness, closures/recalculation review and exports |
| Driver quick guide | Drivers | Verified login/shift scope, actual origin, navigation/contact use, separate Start Trip/departure, pickup/transit/handover, failed pickup, incidents, disconnection/retry and minimized history |
| Administrator guide | Authorized administrators | Accounts/roles/revocation, resources/capabilities/windows, master geography, closures, safe deactivation, proposal/audit boundaries and authorized reports |
| Service/privacy instructions | Public and authorized staff | Approved notice/contact, consent implications, request/complaint route, emergency exclusion and approved data-subject procedures |

User-facing guides shall be in clear Thai with screenshots from the actual accepted UI and fictional examples. They shall match button labels, workflow order and mobile behavior; no fabricated screen or unimplemented feature shall be presented as operational. Quick guides shall be suitable for printing or sharing through the municipality's approved channel.

### 6.2 Required technical and operational documents

The team shall maintain deployment/configuration instructions; secret ownership/rotation procedures without publishing values; migration/rollback limitations; API/data documentation; backup/restore instructions; monitoring and support contacts; routing/LINE outage procedures; failed-pickup, reassignment and post-pickup incident runbooks; retention/deletion and breach-response procedures; and release/rollback instructions.

Documents shall have a version/date, owner and applicable release. Updates to requirements, UI labels, APIs, diagrams and training materials shall be reviewed together. Training and a rehearsal using synthetic data shall be completed for dispatchers, drivers and administrators before operational acceptance. Staff acknowledgement and unresolved questions shall be recorded.

## 7. Testing Requirements

### 7.1 Test strategy and evidence

The team shall maintain requirement-to-test traceability and test both success and failure/unauthorized paths. Tests shall distinguish pure domain rules, physical database constraints, HTTP API behavior, browser integration, simulated external services and live configured integrations. Passing one layer shall not be described as proof of another.

Test evidence shall identify the requirement/test ID, build/version, date, environment, dataset, preconditions, steps/inputs, expected result, actual result, pass/fail, tester and defect/evidence reference. Screenshots/logs shall use synthetic or appropriately minimized data and shall not expose secrets. A failed or unavailable test shall remain failed/pending; it shall not be silently omitted.

### 7.2 Required acceptance scenarios

| Test ID | Requirement coverage | Required scenario/result |
|---|---|---|
| TC-C01 | FR-001–FR-003, FR-007 | Current notice gates intake; accept/refuse decisions persist; refusal offers official contact; emergency link remains visible |
| TC-C02 | FR-004–FR-005, FR-008, FR-011, FR-013, FR-065 | Self/caregiver and authorized profile flows; correct assistance/review; draft editing and preserved valid input |
| TC-C03 | FR-006 | Exactly 48 hours accepted, earlier rejected, the 90th day accepted and the 91st refused; explicit timezone interpretation |
| TC-C04 | FR-009–FR-010 | GPS refusal/timeout, manual pin, stale GPS race, required village for map and address pickups, inactive-village refusal, dispatcher approval of a pin without any area check, and approval of a typed address with no coordinates |
| TC-C05 | FR-012, FR-014 | Unique reference/true status; own-only access and cancellation; Start Trip and reassignment cutoff remain enforced |
| TC-C06 | FR-001–FR-005, FR-008, FR-011, FR-013 | Required/length/Unicode/phone/enum validation at client and server; rejected unknown assistance codes; saved-profile updates do not mutate bookings; current notice required for new intake while historical consent remains intact |
| TC-C07 | FR-058 | The direction is asked first and shown to every role; a trip home is collected exactly at the chosen time and its arrival is worked forward; an unknown direction is refused and a missing one means a trip to hospital; one hourly limit covers both directions; changing direction clears only the time; the driver goes to the hospital first and finishes at the home; no later trip starts from that hospital; a destination change is refused; messages, manifest, history and monthly counts match the direction; earlier bookings and trips to hospital are unchanged |
| TC-D01 | FR-022–FR-024, FR-027–FR-029 | Queue, pending resource handling, approval without reason, own-approval undo within 15 s with withdrawn citizen notice (refused after 15 s, by another actor or after a later change), justified rejection, conflict investigation and daily view |
| TC-D02 | FR-008, FR-015–FR-018, FR-020 | Both verified routes, village-point and municipality-centre estimates for a typed address, fixed buffer, separate waiting, correct origin, service hours, capabilities and complete windows |
| TC-D03 | FR-017–FR-018, FR-025–FR-026, FR-031 | Earlier pickup, chained continuity, atomic detail/resource changes, failed-change preservation, fresh post-start handoff and old/new execution handling |
| TC-D04 | FR-019–FR-021 | Vehicle and driver independent conflicts for appointments less than one hour apart, exactly one hour accepted, proposals not reserving and concurrent commits with zero such collisions; overlapping planned times return both trips and free suitable resources, are assigned only after those trips are accepted, and are audited; one vehicle and driver can complete two such trips in order; the driver sees the leave-early reminder |
| TC-D05 | FR-028 | Exact/profile-based possible duplicates flag for human review without cross-requester disclosure or automatic rejection; no new call verification outcome can be recorded and earlier ones stay readable; rejection requires a chosen cause and a reason, and reports count no free vehicle or driver separately |
| TC-D06 | FR-056 | Past-appointment bookings show only the close button and, while assigning, a call; they are listed last and a link to one opens no assignment form; the pop-up can be dismissed without change; confirming closes REQUESTED/APPROVED/ASSIGNED bookings as CANCELLED with the fixed reason and `expired`, releases the reservation, sends no notification and shows เลยวันนัด in history, or ไม่ได้จัดรถ when it never had a vehicle, for each role and in the monthly count; the assigned driver sees a read-only งานที่เลยวันนัด card until closure; refused on the appointment day, after Start Trip, with another reason, or by citizen/driver |
| TC-D07 | FR-059 | The dashboard opens on the map on a first visit and on the last chosen view afterwards; Day counts, waiting marks and closed days are correct and exclude cancelled and rejected bookings; a closed day with trips is highlighted; a chosen day lists its trips in time order and opens review, assignment or status; changing the date in the calendar, map or timeline changes all three; browsing months keeps the date; vehicles, drivers and the timeline stay in every view; working-driver counts appear only on open days when an active driver is off, highlighted only when nobody works and trips exist, with the right names; the reason is never sent, and citizens and administrators do not receive this list; usable at 320 px |
| TC-D08 | FR-060 | No warning at 9 minutes 59 seconds after the planned departure and one at 10 minutes; pressing Start Trip alone keeps it and recording departure removes it; a trip without a vehicle becomes urgent at exactly 3 hours, changes its words when the time passes, and opens the new-time or cancellation step, from the dashboard and from จัดรถและคนขับ; order, one entry per trip and Bangkok today/tomorrow limits are correct; a normal handover is not listed; each button opens the right step; call links use the driver's and contact's numbers; citizens and drivers never receive driver numbers; a waiting trip on a day when every driver is off says so and leads the waiting trips; usable at 320 px |
| TC-D09 | FR-061 | Plainest suitable vehicle and least-used working driver first; each reason correct, with exactly one hour apart allowed; unsuitable options disabled, overlaps and holds selectable; a dispatcher's choice is kept and sent; dispatcher-only, no patient data and no database change from the request; routing outage and an unavailable request leave a usable list; usable at 320 px |
| TC-D10 | FR-062–FR-063 | Cancellation refused without a reason or confirmation, accepted for approved and assigned bookings, releases the reservation and shows the reason to the requester; a time change refused without a reason, outside service hours, in the past, less than 48 hours after the request or beyond 90 days, leaving the old time; an accepted change is audited with both times and assigned at the new time; usable at 320 px |
| TC-D11 | FR-019 | After the planned departure a trip can be scheduled, assigned and reassigned and the driver can start it; refused from 30 minutes after planned arrival until the appointment time is changed; the late warning is shown |
| TC-R01 | FR-014, FR-019, FR-031–FR-038 | Verified driver scope, separate Start Trip/departure, ordered actions, stale driver/version rejection, second-job blocking and true hospital handover |
| TC-R02 | FR-048 | Only authorized preceding correction, physical confirmation/reason/history; no actual-pickup reversal, incident bypass or terminal reopening |
| TC-R03 | FR-049 | Post-pickup incident remains active; only dispatcher ABORT with actual end/location/disposition; distinct outcome and held resources |
| TC-R04 | FR-019, FR-029, FR-038–FR-039, FR-049 | Failed pickup, late work, current versus old crew holds, partial readiness and final ended-incident resolution |
| TC-R05 | FR-051 | Dispatcher-only post-pickup supported-hospital change retains same reference, actual pickup/phase/history and original commitments; verified current location/route, stale-action rejection, atomic rollback, downstream/readiness checks and correct continuation versus ABORTED |
| TC-A01 | FR-015, FR-041, FR-044, FR-046 | Authorized master/account/window edits, a reason refused as missing only for suspension, turning off, role or login-account change and deletion, a password reset audited without the password, valid references/capabilities, blocked unsafe deactivation, and deletion refused with current or future work, never-used records removed and records with only finished work hidden with history kept; the administration screen refuses an active village without a point and reminds until every active village has one |
| TC-A02 | FR-042–FR-043, FR-046, FR-050 | Recalculation proposals and dispatcher confirmation preserve old schedule; closures flag existing work without silent cancellation; closing a day requires a reason, deleting the closure does not, opens the day for bookings again, removes the row, refuses a stale revision or a non-administrator, keeps waiting reviews and is audited |
| TC-A03 | FR-052 | A second fictional municipality profile shows its own names, logo and map start with no Ban Klang text on staff screens; an unconfigured development deployment shows the Ban Klang default; production preflight rejects a missing or invalid profile |
| TC-A04 | FR-053 | Only an administrator can change hours (with reason and current revision; under two hours or malformed rejected); intake and appointment selection follow the new hours; a trip with an appointment at the opening or closing time can be scheduled; an assigned not-started trip whose appointment is outside them stays ASSIGNED and is flagged for review; the database refuses to recommit it; the change is audited |
| TC-A05 | FR-054 | Only an administrator can change the contact phone (with the current revision and no reason; malformed numbers rejected; stale revision refused); before any change the deployment value is shown; after a change the citizen configuration returns the new number; the change is audited with before and after values |
| TC-A06 | FR-055 | Per-driver hours cannot be set (the former daily-hours endpoint is gone and creation refuses hour fields); adding a driver creates one Bangkok-day window per day with the service hours for the next 60 days, and further when an unfinished booking needs it, and repeating creates nothing; changing the service hours reshapes every driver's days not yet started and keeps closed days closed; days off accept only distinct dates from today within 60 days (administrator, reason, current resource revision), close each date's window, cut a day out of an administrator-added window, name dates already off as skipped, are listed with their reason and reopen with the service hours when removed, each audited; a 06:00 appointment beyond the 60-day horizon can be scheduled; with service hours 08:00–16:00 a 09:00 appointment can be assigned although it departs before 08:00, and the driver sees and starts it before 08:00, while a citizen cannot book 07:30 |
| TC-A07 | FR-057 | Only an administrator can change the limit (whole number 1 to 20, current revision, no reason); with a limit of 1 two simultaneous requests for one hour give exactly one booking; only whole hours are accepted and 15:00 and 16:00 are separate slots; rejection or cancellation frees the place; raising the limit reopens an hour and lowering it keeps existing bookings; the picker shows whole hours only, marks full ones so they cannot be chosen and asks for another day when all are full; the change is audited with before and after values |
| TC-A08 | FR-064 | Failures from one client address do not block another; successful sign-ins are not counted; guesses at one account stop at 30 even when the address header changes |
| TC-A09 | FR-066 | The key is only in the protected cookie; a refresh keeps the same page; the cookie without the page header, after 12 hours, after sign-out and after suspension is refused; an outage offers a retry; dispatcher, driver and administrator tabs stay signed in together and sign out separately; a second tab of the same role follows sign-out and account change |
| TC-A10 | FR-071 | Status words match the dispatcher's for a free, later, running, finished and held vehicle and driver; problems come first; other roles are refused; no booking, patient, contact, place or reason is in the response; a failed update keeps the last data and says so; usable at 320 px |
| TC-C08 | FR-067 | A new status appears in place without a loading screen or scroll change and is announced once; hidden pages, finished bookings, forms and the cancellation confirmation make no request; returning checks at once; an outage keeps the last status and recovers; lost access removes the booking; the real API/PostgreSQL trip is followed |
| TC-C09 | FR-069 | No notice two days ahead; notice with the municipal phone from the day before; different words once the time has passed; no notice once a vehicle is assigned; a booking closed without a vehicle reads ไม่ได้จัดรถ |
| TC-D12 | FR-068; section 2.3.1 | Same patient, Bangkok day and direction at any hour or hospital is flagged; another day, patient or direction and finished bookings are not; another account needs the same name and phone and is never revealed to a requester; staff cannot use the requester check; sending and approval stay possible; a failed dispatcher check never reads as none found; matching waiting requests are marked for the dispatcher only |
| TC-P01 | FR-002, FR-005, FR-010, FR-026, FR-032, FR-045–FR-046; NFR-04 | Token/role/ownership negatives, consent/profile isolation, finished-detail denial, minimized history, audit attribution and access revocation |
| TC-P02 | Section 3.1 matrix; FR-045–FR-047, FR-051; NFR-04 | Exercise allowed and denied cells for every role, including administrator denial of patient-bearing daily exports and operational decisions; revocation denies the next protected request after commit |
| TC-N01 | FR-040 | Correct recipients/templates, no message created for staff, transactional outbox, stable retry identity, bounded/permanent failures and no false read receipt |
| TC-X01 | FR-047 | Daily `.xlsx`/PDF and monthly three-sheet `.xlsx`, correct scope/fields/totals, separate ABORTED and audited export |
| TC-X02 | FR-047; section 2.7.1 | Bangkok day/month boundaries, consistent as-of cohort, exactly one outcome bucket per reference, cancelled subcategory exclusion, separate approval activity, rate denominator/one-decimal rounding and zero-denominator N/A |
| TC-F01 | FR-013, FR-015, FR-022, FR-040; reliability | Routing/LINE/network/database interruption, stale revisions and uncertain writes preserve valid state/input without false success |
| TC-U01 | FR-007; NFR-01, NFR-03 | Project owner's timed walkthrough of a normal booking inside LINE (target 120 seconds) and inspection of readable text, contrast, touch, keyboard/focus on the owner's devices and browsers, with versions recorded. No participant cohort (owner decision, 10 December 2026) |
| TC-O01 | NFR-04; section 5.3 | Approved retention/legal-hold behavior, backup restore, permissions and pending-outbox recovery |
| TC-O02 | NFR-P01–NFR-P06 | Documented realistic 50-user workload, 95th-percentile 2-second normal/10-second routing results, 99.5% service-hour availability method/evidence, hourly protected recovery points, RPO ≤1 hour and verified RTO ≤4 hours; record actual feasibility/result rather than assuming success |
| TC-N02 | FR-040; section 2.5.1 | Event/recipient/content matrix, staff queue without LINE messages, initial attempt plus 1/5/30/120-minute retries, later provider retry instruction, permanent failure/exhaustion queue and stable deduplication |
| TC-N03 | FR-070 | Not listed while retries remain; listed after the final failure; replaced by a later sent or failed message; receipt excluded; gone at the end of the Bangkok appointment day; one press records the call and audit entry without changing the trip or delivery status; stale press refused; citizen, driver and administrator refused; no box when empty; usable at 320 px |

### 7.3 Required test levels and execution conditions

- Domain tests shall cover lifecycle guards, cancellation lock, exact arithmetic, time boundaries, origin continuity, capabilities, readiness, corrections and reassignment.
- Database tests shall cover migrations, foreign keys/ownership, geography, temporal constraints, immutable history, collision exclusion and concurrent rollback behavior using temporary databases.
- API tests shall verify real authentication/authorization, persisted commands, version conflicts, idempotency, admin safeguards, limited history and outbox behavior.
- Browser tests shall exercise the existing UI across separate identities/sessions and mobile/desktop layouts. Full journeys shall include a real test API and PostgreSQL, not only intercepted responses.
- External integration tests shall use synthetic providers for reproducible failures and separately record live LINE/routing/map checks after approved configuration exists. Real outbound messages require the authorized test procedure.
- No participant usability test is run for this release (project owner decision, 10 December 2026); the owner tests on their own devices. If a participant test is run later, use an agreed cohort including seniors. Record participant counts, task definitions, success rules and elapsed time; report SUS results if collected, without inventing an unapproved SUS pass threshold.
- Security/privacy tests shall include horizontal and vertical privilege attempts, expired/revoked sessions, driver reassignment, profile isolation and absence of prohibited fields/secrets in responses, exports, logs and messages.

If a participant usability test is run later, the baseline cohort shall contain ten distinct participants, seven classified as seniors under the municipality-agreed recruitment criteria and three other representative users. At least nine of ten overall and six of seven seniors shall complete the normal task in no more than 120 seconds. If a separately approved larger cohort is used, round `0.90 * total participants` and `0.85 * senior participants` up to obtain the required success counts. The cohort shall not be redefined after results are seen.

The timed task starts when the participant selects booking entry within a verified LINE session and ends when a valid submitted reference is displayed. It includes the notice/consent, form, pickup choice, review and submission, but not dispatcher approval. Use equivalent fictional eligible appointments/patient data; record assistance, errors, abandonment, provider/environment failures and timing. Unassisted success is required for the timed completion measure. A blocked/failed attempt shall remain recorded even if an environment-corrected repeat is performed; do not silently discard unfavorable results. Document recruitment criteria and test conditions before testing. This is the project's acceptance cohort, not a claim about population-wide usability.

Record the project owner's LINE tests and staff browser/OS versions. Automated accessibility passes shall be accompanied by manual inspection; synthetic-provider tests do not replace the owner's real-device checks.

### 7.4 Defects and regression control

Defects shall record severity, impacted requirement, reproduction, expected/actual behavior, owner and retest result. Fixes shall be verified at their responsible layer and through affected user flows. No unresolved defect that permits unauthorized disclosure, unsafe resource allocation, lost committed data, false completion or prohibited state transition shall remain at acceptance. Any accepted lower-impact deviation shall have an explicit named-owner decision and delivery plan.

## 8. Acceptance Criteria

### 8.1 Product acceptance

| Gate | Required evidence | Responsible acceptance parties |
|---|---|---|
| AC-01 Requirements | Every Must requirement implemented and traced to a passing test; every Should requirement implemented or explicitly dispositioned; original FR IDs retained | Project owner and municipal reviewer |
| AC-02 Integrated journeys | Citizen request → dispatcher review/schedule/assignment → driver handover → citizen status, plus permitted cancellation and failure/incident variants, verified through browser/API/database | Test lead and operational reviewers |
| AC-03 Scheduling safety | Correct route/buffer/waiting calculations; zero defined simulation collisions within one hour of appointments and rejected concurrent conflicts | Test lead and dispatcher reviewer |
| AC-04 Authorization/privacy | Passing permission-matrix tests, field/profile/notice rules, verified identities, ownership/revocation, minimized history and approved data-handling/retention procedures | Technical lead and municipal/privacy reviewer |
| AC-05 Operations/exceptions | Correct failed pickup, post-pickup incidents and same-booking destination revision, ABORTED, corrections, late work and independently confirmed resource readiness with preserved history | Dispatcher/driver reviewers |
| AC-06 Reporting/delivery | Accepted daily/monthly formats and deterministic cohort/bucket/rate definitions; permitted exports; notification event/recipient matrix and exact retry/permanent-failure rules verified | Municipality and test lead |
| AC-07 Usability/accessibility | Owner's timed walkthrough recorded (NFR-01, no participant cohort) and NFR-03 inspection accepted on the owner's devices | Project owner |
| AC-08 Operability | Demonstrated load/latency/recovery targets; availability probes, outage accounting and actual pilot-window evidence as specified in 3.3, followed by monthly service monitoring; approved hosting/secrets/TLS, actual service data, support/incident/rollback procedures and staff training. Any changed target requires an explicitly approved baseline revision | Service owner and technical lead |
| AC-09 Delivery | Required source/build, SRS/design diagrams, interface/data specifications, user/runbook documentation, traceability and test/approval records delivered before November closes | Project owner |

### 8.2 Traceability and completion rules

The FR tables in section 2 provide individual requirement-to-test mappings for FR-001–FR-071, except the withdrawn FR-030. Sections 2.1.1, 2.3.1, 2.5.1, 2.6.1 and 2.7.1 refine those requirements and are verified by TC-C06, TC-D05, TC-N02, TC-R05 and TC-X02 respectively. The permission matrix maps to TC-P02; NFR-P01–NFR-P06 map to TC-O02. Section 4.2 maps requirements to architectural owners; section 4.3 maps them to actual web routes/source. Section 5 maps the persisted concepts and invariants; section 7 defines acceptance scenarios. A reviewer can therefore trace an SRS requirement to design, app owner, data rule and required test, and trace a real app surface back to its requirements.

The evidence record for each requirement shall contain: requirement ID, owning use case(s), route/component, API/domain owner, affected entities/constraints, test IDs, executed evidence, result and outstanding defect/decision. A file pointer alone is not proof of completion. The implementation plan may record progress, but shall not redefine this SRS to hide incomplete work.

Booking, scheduling, driver, administration, reports and privacy acceptance shall use the actual accepted application design. Screenshots, test counts and stakeholder signatures shall reflect real evidence; no completed-looking prototype or simulated provider result shall be described as a fully verified live municipal system.

### 8.3 Operational release and approvals

Real-patient activation additionally requires closed O-01–O-07 items, municipality-approved service/privacy/retention/report inputs, verified external accounts/providers, completed training/rehearsal, accepted backup/restore and a recorded release/rollback decision. An external approval delay may block live operation even if the software demonstration is delivered on time.

| Approval role | Named approver | Decision/date/evidence |
|---|---|---|
| Project owner | To be recorded | Pending |
| Municipal service representative | To be recorded | Pending |
| Technical/test representative | To be recorded | Pending |
| Privacy/operational reviewer as appointed | To be recorded | Pending |

No signature or approval shall be assumed from document generation. Any remaining gap shall be stated in the release record together with its impact and owner; safety/privacy-critical gates shall not be waived through an undocumented deadline exception.

## 9. Project Timeline

### 9.1 Target and planning basis

On 28 November 2026 the project owner revised the target: the system shall **operate in the real municipal environment by 15 December 2026**, replacing the former 30 November handover date. Operating in the real environment means a permanent HTTPS deployment, the municipality-owned LINE OA/LIFF entry, live routing, approved master data, real staff accounts and production PostgreSQL backups, with no demo records, intercepted responses or synthetic providers on the production path. Real-patient operation still requires the recorded municipal release decision in Section 8.3. This is an accelerated schedule based on the existing foundation; it is a plan, not a guarantee that staffing, external approvals and outstanding scope already fit the available time.

The team shall confirm O-08 capacity/owners and O-01–O-07 dependencies immediately. Any dependency delay or failed critical test shall trigger a documented scope/resource/schedule discussion rather than an unreported reduction in mandatory requirements or test coverage.

### 9.2 Proposed milestones

| Window | Milestone/work | Exit evidence | Dependencies |
|---|---|---|---|
| 28–30 Nov | Baseline the current implementation, confirm named owners and production inputs, and freeze the go-live scope | Recorded source baseline, open-item register with owners, production input checklist and agreed go-live scope | Project owner and municipal contacts available |
| 1–4 Dec | Prepare the production environment: permanent domain/HTTPS, production PostgreSQL/PostGIS with backups, secrets, monitoring, municipal LINE Login/LIFF/Messaging channels and rich menu, live routing/maps and approved master data | Reachable production URL, verified migration ledger, real LINE sign-in on Android and iPhone, live road estimates and a restore-tested backup | Hosting/domain access, municipal LINE channels, approved notice/contact, routing provider and service data |
| 5–8 Dec | Close remaining Must gaps and run full multi-actor integration, negative security/privacy, concurrency, routing/notification failures and recovery rehearsal | Reproducible cross-layer test results, collision simulation, restore evidence and defect register | All required modules integrated in a production-equivalent environment |
| 9–11 Dec | Project owner's own testing on their devices, accessibility inspection, Thai documentation and staff training. Municipal user testing/UAT dropped (owner decision, 10 December 2026) | Owner test notes with devices/versions, manual/automated accessibility evidence and training materials | Owner availability and realistic synthetic scenarios |
| 12–13 Dec | Resolve/retest acceptance-blocking defects, freeze the release candidate and review go/no-go | Accepted candidate, requirement/evidence coverage, cutover and rollback plan, and explicit remaining issues | Test and stakeholder gates satisfied |
| 14 Dec | Production cutover: deploy the frozen candidate, load approved data without demo records, enable authorized notification delivery and run live smoke checks | Cutover record, artifact digest, smoke results for every role and confirmed backup | Go decision and production access |
| 15 Dec | Go-live in the real environment and handover | Deliverable package, recorded product acceptance and municipal release decision for real-patient operation | All applicable acceptance gates and accountable sign-off |

Milestone dates are proposed planning windows under the confirmed 15 December target. They shall be updated with actual owner assignments and capacity estimates. The team shall prioritize unconfirmed external inputs immediately; live configuration shall not be assumed merely because code can run with injected synthetic providers. These dates are the past plan and are kept as a record. On 25 December 2026 the system is still a trial; the installing company deploys the final version, and no go-live or municipal approval is recorded yet.

#### 9.2.1 Named ownership and acceptance appointments

The project owner shall assign a named person to each responsibility below by 30 November and record the names in the team's delivery/evidence register. One person may hold multiple responsibilities, but a shared team label shall not conceal an unowned deliverable. The SRS does not invent team-member names or confirm their capacity.

| Responsibility | Accountable delivery/acceptance work |
|---|---|
| Requirements owner | Baseline, FR/test/design traceability, open-item decisions and controlled requirement changes |
| Backend/data owner | API/domain/database, authorization, atomic changes, route revisions, reports/outbox and recovery feasibility |
| Frontend/integration owner | Final UI preservation, LIFF/staff interfaces, validation, role scope, errors and real-device integration |
| Test/documentation owner | Reproducible evidence, permission/report/retry tests, the owner's device checks, accessibility, guides and defect retesting |
| Municipal acceptance owner | Service/privacy/report input coordination, staff training and recorded release decision |

Schedule staff training for 9–11 December; the project owner tests the system on their own devices in the same window (no municipal user testing/UAT, owner decision 10 December 2026). Reserve 12–13 December for acceptance-blocking fixes and retests, 14 December for production cutover and 15 December for go-live and handover. Escalate missing municipal inputs or unstaffed critical work immediately; do not silently defer a Must requirement or fabricate acceptance evidence to meet the date.

### 9.3 Change control and delivery contents

Every scope or requirement change shall record the requester, reason, impacted FR/NFR/use case, design/data/API implications, test changes, effort/dependency impact and approving owner. The SRS version, affected diagrams and traceability evidence shall be updated together. Existing IDs shall remain stable; future requirements shall receive new identifiers rather than silently repurposing FR-001–FR-071 or the adopted NFR identifiers.

Final delivery shall include this SRS with its embedded architecture/state/sequence/ER diagrams, maintained use-case/actor references, the accepted UI and source/build, migration and API specifications, deployment and recovery instructions, Thai user guides/runbooks, test/traceability evidence, usability/accessibility results, report samples using synthetic/minimized data and actual approval/release records. Original source requirements and references shall remain available as provenance.
