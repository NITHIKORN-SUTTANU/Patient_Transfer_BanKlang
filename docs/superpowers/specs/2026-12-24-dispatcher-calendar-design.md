# Dispatcher calendar: design

Status: approved by the owner on 24 December 2026.

## Why

Citizens book at least 48 hours ahead, but the dashboard mostly shows today. Dispatchers need to see which coming day has work waiting, and open it, also on a phone.

## Approaches

| Approach | Trade-off |
| --- | --- |
| **A. Third view on the dashboard (chosen)** | Next to vehicles and timeline, reuses the existing calendar; a slightly longer page |
| B. Separate page | More room, but another menu away from the vehicles |
| C. Calendar only inside the date buttons | Smallest change, but waiting work is easy to miss |

## Design

- The dashboard switch gets a third view, **ปฏิทิน**. Vehicles, drivers and the timeline stay below in every view.
- Each day shows its number of trips, and **รอ N** for trips still waiting for approval or a vehicle. Cancelled and rejected bookings are not counted.
- A closed day shows **ปิด**, highlighted when it still has trips.
- Choosing a day lists its trips in time order with direction, status and the next step: ตรวจสอบ, จัดรถ or ดูสถานะ.
- One date is shared by the calendar, map and timeline. It starts on today when today has trips, otherwise the next day that has some. Vehicle and driver cards always show today.

## Not included

Drag and drop, a week view, driver days off (needs a server addition), and closed trips that have not been loaded yet. The screen says when more items can be loaded.

## Effects

No migration, API or booking rule changes. New requirement FR-059 with acceptance scenario TC-D07.
