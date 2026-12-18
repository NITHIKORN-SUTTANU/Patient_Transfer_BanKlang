import { useEffect, useMemo, useState } from 'react'
import type { Booking, Vehicle } from '../data/seed'
import {
  bangkokClockFromMs,
  bangkokDateFromMs,
  computeBackwardBlockedWindow,
  isNonTerminalBooking,
  normalizeMobilityCode,
  parseVehicleCapabilities,
  type BackwardBlockedWindow,
} from '../domain/capacity'
import type { Catalog } from '../services/dispatcherApi'
import { useServiceHours } from '../services/municipality'
import type { ServiceHours } from '../domain/appointmentHours'
import { dispatchDate } from '../services/dispatch'
import { DateFilterButton } from './DateFilterButton'
import { ServiceSymbol } from './ServiceSymbol'

interface TimelineAxis { start: number; end: number; scale: number[] }
const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** Axis from the configured service hours (FR-053): the axis starts no later than 06:00 and spans at least 12 hours. */
function timelineAxis(hours: ServiceHours): TimelineAxis {
  const startHour = Math.min(6, Math.floor(clockToMinutes(hours.opensAt) / 60))
  const endHour = Math.max(startHour + 12, Math.ceil(clockToMinutes(hours.closesAt) / 60) + 2)
  const scale: number[] = []
  for (let hour = startHour; hour < endHour; hour += 3) scale.push(hour)
  scale.push(endHour)
  return { start: startHour * 60, end: endHour * 60, scale }
}

function clockToMinutes(clock: string): number {
  const [h, m] = clock.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

function pctFromClock(clock: string, axis: TimelineAxis): number {
  const mins = clockToMinutes(clock)
  return Math.max(0, Math.min(100, ((mins - axis.start) / (axis.end - axis.start)) * 100))
}

function pctFromMs(ms: number, axis: TimelineAxis): number {
  return pctFromClock(bangkokClockFromMs(ms), axis)
}

function isTripUnderway(booking: Booking): boolean {
  return booking.status === 'in_transit' || (booking.apiStatus === 'ASSIGNED' && Boolean(booking.startedAt))
}

function capabilityBadgeText(code: 'standard' | 'wheelchair' | 'stretcher') {
  if (code === 'stretcher') return 'เปลนอน'
  if (code === 'wheelchair') return 'รถเข็น'
  return 'เดินได้'
}

interface TimelineTrip {
  booking: Booking
  window: BackwardBlockedWindow
  mobility: 'standard' | 'wheelchair' | 'stretcher'
}

function assignTimelineLanes(trips: TimelineTrip[]): { items: (TimelineTrip & { lane: number })[]; laneCount: number } {
  const laneEnds: number[] = []
  const items = trips.map(trip => {
    let lane = laneEnds.findIndex(endMs => endMs <= trip.window.startMs)
    if (lane === -1) {
      lane = laneEnds.length
      laneEnds.push(trip.window.endMs)
    } else {
      laneEnds[lane] = trip.window.endMs
    }
    return { ...trip, lane }
  })
  return { items, laneCount: Math.max(1, laneEnds.length) }
}

export function VehicleTimelineView({
  bookings,
  vehicles,
  catalogVehicles,
  defaultDate,
  onSelectBooking,
}: {
  bookings: Booking[]
  vehicles: Vehicle[]
  catalogVehicles?: Catalog['vehicles']
  defaultDate: string
  onSelectBooking?: (booking: Booking) => void
}) {
  const [todayDate] = useState(() => bangkokDateFromMs(Date.now()))
  const [nowMs, setNowMs] = useState(() => Date.now())
  const serviceHours = useServiceHours()
  const axis = useMemo(() => timelineAxis(serviceHours), [serviceHours])
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  // Collect dates with scheduled/assigned trips first, falling back to any non-terminal dates.
  const { scheduledDates, activeDates } = useMemo(() => {
    const scheduled = new Set<string>()
    const all = new Set<string>()
    for (const b of bookings) {
      if (!isNonTerminalBooking(b)) continue
      const ms = Date.parse(b.schedule?.pickupAt || b.appointmentAt)
      if (!Number.isFinite(ms)) continue
      const day = bangkokDateFromMs(ms)
      all.add(day)
      if (b.vehicleId) scheduled.add(day)
    }
    return {
      scheduledDates: Array.from(scheduled).sort(),
      activeDates: Array.from(all).sort(),
    }
  }, [bookings])

  // Default to today's date when it has scheduled trips, otherwise defaultDate (if active) or nearest active date.
  const resolvedDefaultDate = useMemo(() => {
    if (scheduledDates.includes(todayDate)) return todayDate
    if (defaultDate && scheduledDates.includes(defaultDate)) return defaultDate
    if (scheduledDates.length > 0) {
      return scheduledDates.find(d => d >= todayDate) ?? scheduledDates[scheduledDates.length - 1]
    }
    if (activeDates.includes(todayDate)) return todayDate
    if (defaultDate && activeDates.includes(defaultDate)) return defaultDate
    return activeDates.find(d => d >= todayDate) ?? activeDates[0] ?? defaultDate ?? todayDate
  }, [scheduledDates, activeDates, todayDate, defaultDate])

  const [dateSelection, setDateSelection] = useState<'AUTO' | 'ALL' | string>('AUTO')
  const isAllDays = dateSelection === 'ALL'
  const selectedDate = isAllDays ? '' : dateSelection === 'AUTO' ? resolvedDefaultDate : dateSelection

  const chipDates = useMemo(() => {
    const source = scheduledDates.length > 0 ? scheduledDates : activeDates
    // Prioritize today and upcoming dates first so older historical dates never crowd out today's schedule.
    const upcoming = source.filter(d => d >= todayDate)
    const pastRecent = source.filter(d => d < todayDate).reverse()
    const prioritized = [...upcoming, ...pastRecent]
    const ordered: string[] = []
    if (selectedDate && !prioritized.includes(selectedDate)) ordered.push(selectedDate)
    for (const d of prioritized) {
      if (!ordered.includes(d)) ordered.push(d)
      if (ordered.length >= 4) break
    }
    if (selectedDate && !ordered.includes(selectedDate)) {
      ordered.splice(ordered.length - 1, 1, selectedDate)
    }
    return ordered
  }, [scheduledDates, activeDates, todayDate, selectedDate])

  const fleetList = useMemo(() => {
    if (catalogVehicles && catalogVehicles.length > 0) {
      const catIds = new Set(catalogVehicles.map(v => v.id))
      const extra = vehicles.filter(v => !catIds.has(v.id)).map(v => ({
        id: v.id,
        label: v.label,
        active: v.active,
        held: false,
        capabilities: parseVehicleCapabilities(v),
      }))
      return [
        ...catalogVehicles.map(v => ({
          id: v.id,
          label: `${v.name} · ${v.plate}`,
          active: v.active,
          held: v.held,
          capabilities: parseVehicleCapabilities({ capabilities: v.capabilities }),
        })),
        ...extra,
      ]
    }
    return vehicles.map(v => ({
      id: v.id,
      label: v.label,
      active: v.active,
      held: false,
      capabilities: parseVehicleCapabilities(v),
    }))
  }, [catalogVehicles, vehicles])

  const tripsByVehicle = useMemo(() => {
    const map = new Map<string, TimelineTrip[]>()
    for (const v of fleetList) map.set(v.id, [])

    for (const b of bookings) {
      if (!isNonTerminalBooking(b) || !b.vehicleId) continue
      const day = bangkokDateFromMs(Date.parse(b.schedule?.pickupAt || b.appointmentAt))
      if (!isAllDays && day !== selectedDate) continue
      const win = computeBackwardBlockedWindow(b.appointmentAt, {
        hospitalName: b.details?.hospital,
        existingSchedule: b.schedule,
      })
      if (!win) continue
      const bucket = map.get(b.vehicleId)
      if (bucket) {
        bucket.push({
          booking: b,
          window: win,
          mobility: normalizeMobilityCode(b.details?.assistance),
        })
      }
    }

    for (const bucket of map.values()) {
      bucket.sort((a, b) => a.window.startMs - b.window.startMs)
    }
    return map
  }, [bookings, fleetList, isAllDays, selectedDate])

  const totalTimelineTrips = useMemo(() => {
    let total = 0
    for (const bucket of tripsByVehicle.values()) total += bucket.length
    return total
  }, [tripsByVehicle])

  if (fleetList.length === 0) return null

  const isTodayView = !isAllDays && selectedDate === todayDate
  const nowMinutes = clockToMinutes(bangkokClockFromMs(nowMs))
  const showNow = isTodayView && nowMinutes >= axis.start && nowMinutes <= axis.end
  const nowPct = pctFromClock(bangkokClockFromMs(nowMs), axis)
  const offHoursPct = pctFromClock(serviceHours.closesAt, axis)

  return (
    <section className="dispatch-panel dispatch-timeline-panel" aria-labelledby="vehicle-timeline-title">
      <div className="dispatch-timeline-header">
        <div className="dispatch-timeline-heading">
          <h2 id="vehicle-timeline-title">ไทม์ไลน์รถและช่วงเวลาว่าง</h2>
          <p className="dispatch-muted">
            <strong className="dispatch-timeline-summary">{isAllDays ? `ภาพรวมทุกวัน · ${totalTimelineTrips} งาน` : `${dispatchDate(selectedDate)}${isTodayView ? ' (วันนี้)' : ''} · ${totalTimelineTrips} งาน`}</strong>
            {' '}ช่วงที่รถและคนขับไม่ว่าง ตั้งแต่ออกรถจนพร้อมรับงานต่อ รวมพักเตรียมรถ 30 นาทีหลังถึงโรงพยาบาล
          </p>
        </div>
        <div className="dispatch-timeline-controls">
          <DateFilterButton value={selectedDate} label="วันที่ดูไทม์ไลน์รถ" placeholder="ทุกวัน · เลือกวัน" onChange={value => setDateSelection(value || 'ALL')} />
          <div className="dispatch-timeline-date-chips" role="group" aria-label="วันที่มีงาน">
            <button
              type="button"
              className={`dispatch-date-chip dispatch-date-chip-all ${isAllDays ? 'active' : ''}`}
              aria-pressed={isAllDays}
              onClick={() => setDateSelection('ALL')}
            >
              ทุกวัน
            </button>
            {chipDates.map(d => {
              const active = !isAllDays && selectedDate === d
              return (
                <button
                  key={d}
                  type="button"
                  className={`dispatch-date-chip ${active ? 'active' : ''}`}
                  aria-pressed={active}
                  title={active ? 'แตะอีกครั้งเพื่อสลับไปดูภาพรวมทุกวัน' : `ดูไทม์ไลน์วันที่ ${dispatchDate(d)}`}
                  onClick={() => setDateSelection(active ? 'ALL' : d)}
                >
                  {d === todayDate ? 'วันนี้' : `${d.slice(8, 10)}/${d.slice(5, 7)}`}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {isAllDays ? (
        <p className="dispatch-timeline-all-days-note" role="status">
          เลือกวันที่ด้านบนเพื่อดูแถบช่วงเวลารายวัน ({hhmm(axis.start)}–{hhmm(axis.end)} น.) — ด้านล่างแสดงสรุปรายการงานแยกตามรถและวันที่โดยไม่ซ้อนแถบเวลาต่างวันกัน
        </p>
      ) : (
        <>
          <ul className="dispatch-timeline-legend" aria-label="คำอธิบายสีในไทม์ไลน์">
            <li><i className="dispatch-timeline-swatch deadhead" aria-hidden="true" />ออกรถไปรับผู้ป่วย</li>
            <li><i className="dispatch-timeline-swatch transport" aria-hidden="true" />นำส่งโรงพยาบาล</li>
            <li><i className="dispatch-timeline-swatch turnaround" aria-hidden="true" />พักเตรียมรถ 30 นาที</li>
            <li><i className="dispatch-timeline-swatch off-hours" aria-hidden="true" />นอกเวลาบริการ (หลัง {serviceHours.closesAt} น.)</li>
            {isTodayView && <li><i className="dispatch-timeline-swatch now" aria-hidden="true" />เวลาปัจจุบัน</li>}
          </ul>
          <div className="dispatch-timeline-scale" aria-hidden="true">
            {axis.scale.map(hour => (
              <span key={hour} style={{ left: `${((hour * 60 - axis.start) / (axis.end - axis.start)) * 100}%` }}>
                {String(hour).padStart(2, '0')}:00{hour * 60 === axis.end ? ' น.' : ''}
              </span>
            ))}
          </div>
        </>
      )}

      <div className="dispatch-timeline-rows">
        {fleetList.map(v => {
          const dayTrips = tripsByVehicle.get(v.id) ?? []
          const latestFree = dayTrips.length > 0 ? dayTrips[dayTrips.length - 1].window.freeClock : ''
          const working = v.active && !v.held && dayTrips.some(trip => isTripUnderway(trip.booking))
          const statusLabel = !v.active
            ? 'ปิดใช้งาน'
            : v.held
            ? 'รอยืนยันความพร้อม'
            : dayTrips.length > 0
            ? isAllDays
              ? `มี ${dayTrips.length} งานตามแผน`
              : working
              ? `กำลังวิ่งงาน · ว่าง ${latestFree} น.`
              : `ว่างอีกครั้ง ${latestFree} น.`
            : isAllDays
            ? 'ไม่มีงานค้าง'
            : 'ว่างทั้งวัน'

          return (
            <article key={v.id} className={`dispatch-timeline-row ${!v.active || v.held ? 'inactive' : ''} ${dayTrips.length === 0 ? 'is-idle' : ''} ${working ? 'is-working' : ''}`}>
              <div className="dispatch-timeline-vehicle-info">
                <div className="dispatch-timeline-vehicle-head">
                  <strong>{v.label}</strong>
                  <span className={`dispatch-free-badge ${dayTrips.length > 0 ? 'busy' : !v.active || v.held ? 'off' : 'free'}`}>
                    {working && <span className="dispatch-fleet-beacon" aria-hidden="true" />}
                    {statusLabel}
                  </span>
                </div>
                <div className="dispatch-mobility-chips">
                  {v.capabilities.map(cap => (
                    <span key={cap} className={`dispatch-mobility-badge ${cap}`}>
                      <ServiceSymbol kind={cap === 'stretcher' ? 'bed' : cap === 'wheelchair' ? 'wheel' : 'walk'} />
                      {capabilityBadgeText(cap)}
                    </span>
                  ))}
                </div>
              </div>

              <div className="dispatch-timeline-track-area">
                {!isAllDays && (() => {
                  const { items: lanedTrips, laneCount } = assignTimelineLanes(dayTrips.slice(0, 12))
                  const trackHeight = laneCount > 1 ? laneCount * 32 + 6 : 38
                  return (
                    <div className="dispatch-timeline-track" style={{ height: `${trackHeight}px` }} aria-hidden="true">
                      <div className="dispatch-timeline-off-hours" style={{ left: `${offHoursPct}%` }} />
                      {dayTrips.length === 0 && <span className="dispatch-timeline-track-empty">{!v.active ? 'ปิดใช้งาน' : v.held ? 'รอยืนยันความพร้อม' : 'ว่างทั้งวัน'}</span>}
                      {lanedTrips.map(({ booking, window, lane }) => {
                        const leftPct = pctFromMs(window.startMs, axis)
                        const rightPct = pctFromMs(window.endMs, axis)
                        const widthPct = Math.max(8, rightPct - leftPct)
                        const arrivalMs = Date.parse(window.arrivalAt)
                        const total = Math.max(1, window.endMs - window.startMs)
                        const deadhead = Math.max(0, window.pickupMs - window.startMs)
                        const transport = Math.max(0, arrivalMs - window.pickupMs)
                        const turnaround = Math.max(0, window.endMs - arrivalMs)
                        const started = isTripUnderway(booking)
                        return (
                          <div
                            key={booking.id}
                            className={`dispatch-timeline-block ${started ? 'is-started' : ''} ${onSelectBooking ? 'is-clickable' : ''}`}
                            style={{ left: `${leftPct}%`, width: `${widthPct}%`, top: `${4 + lane * 32}px`, height: '28px' }}
                            title={`${booking.patientName} · ${window.windowLabel} · รับ ${window.pickupClock} น. · ถึงโรงพยาบาล ${bangkokClockFromMs(arrivalMs)} น.`}
                            onClick={onSelectBooking ? () => onSelectBooking(booking) : undefined}
                          >
                            <i className="dispatch-timeline-seg deadhead" style={{ flexGrow: deadhead / total }} />
                            <i className="dispatch-timeline-seg transport" style={{ flexGrow: transport / total }} />
                            <i className="dispatch-timeline-seg turnaround" style={{ flexGrow: turnaround / total }} />
                            {started && <i className="dispatch-timeline-block-motion" />}
                            <span className="dispatch-timeline-block-label">{window.departureClock}–{window.freeClock}</span>
                          </div>
                        )
                      })}
                      {showNow && <div className="dispatch-timeline-now" style={{ left: `${nowPct}%` }} />}
                    </div>
                  )
                })()}

                {dayTrips.length > 0 ? (
                  <ul className="dispatch-timeline-trip-list">
                    {dayTrips.slice(0, 10).map(({ booking, window, mobility }) => {
                      const tripDay = bangkokDateFromMs(Date.parse(booking.schedule?.pickupAt || booking.appointmentAt))
                      return (
                        <li key={booking.id} className={`dispatch-timeline-trip-pill ${isTripUnderway(booking) ? 'is-working' : ''}`}>
                          <span className="dispatch-timeline-trip-copy">
                            {isTripUnderway(booking) && <span className="dispatch-timeline-working-tag"><span className="dispatch-fleet-beacon" aria-hidden="true" />กำลังวิ่งงาน</span>}{' '}
                            {isAllDays && <span className="dispatch-timeline-day-tag">{tripDay.slice(8, 10)}/{tripDay.slice(5, 7)}</span>}{' '}
                            <strong>{booking.patientName}</strong> · {booking.details?.hospital || 'ไม่ระบุโรงพยาบาล'} ·{' '}
                            <span className="dispatch-window-tag">{window.windowLabel}</span> · รับ {window.pickupClock} น.
                          </span>
                          <div className="dispatch-timeline-trip-actions">
                            <span className={`dispatch-mobility-badge ${mobility}`}>
                              <ServiceSymbol kind={mobility === 'stretcher' ? 'bed' : mobility === 'wheelchair' ? 'wheel' : 'walk'} />
                              {capabilityBadgeText(mobility)}
                            </span>
                            {onSelectBooking && (
                              <button type="button" className="dispatch-mini-link" onClick={() => onSelectBooking(booking)}>
                                รายละเอียด →
                              </button>
                            )}
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                ) : isAllDays ? (
                  <p className="dispatch-timeline-empty-note">ไม่มีงานมอบหมายค้างอยู่ — รถว่างพร้อมใช้งาน</p>
                ) : null}
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}
