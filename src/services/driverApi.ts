import { ApiError } from './api'
import type { TripDirection } from '../domain/direction'
import { useEffect, useState } from 'react'
import type { Booking } from '../data/seed'
import { dispatcherError, viewBooking, type ApiBooking, type Catalog } from './dispatcherApi'
import { staffRequest, useStaffSession } from './staffSession'
import { bookingPages } from './bookingPages'

const bangkokDay = (value: string) => new Date(Date.parse(value) + 7 * 3600000).toISOString().slice(0, 10)

export interface DriverHistory {
  id: string; reference: string; direction?: TripDirection; status: string; appointmentAt: string
  villageNumber?: number | null; villageName?: string | null; hospitalName?: string; vehicleName?: string | null; originName?: string | null
  plannedDepartureAt?: string | null; plannedPickupAt?: string | null; plannedArrivalAt?: string | null
  startedAt?: string | null; departedAt?: string | null; pickedUpAt?: string | null; handoverAt?: string | null; endedAt?: string | null
  endReason?: 'requester_cancelled' | 'staff_cancelled' | 'pickup_failed' | 'incident' | 'expired' | null
}
// Only these fields are kept for finished work: no patient name, contact or address.
const historyFields = ['id', 'reference', 'direction', 'status', 'appointmentAt', 'villageNumber', 'villageName', 'hospitalName', 'vehicleName', 'originName',
  'plannedDepartureAt', 'plannedPickupAt', 'plannedArrivalAt', 'startedAt', 'departedAt', 'pickedUpAt', 'handoverAt', 'endedAt', 'endReason'] as const
export type DriverPhase = 'assigned' | 'started' | 'going_to_pickup' | 'patient_onboard' | 'going_to_hospital' | 'delivered'
export const driverStages: DriverPhase[] = ['assigned', 'started', 'going_to_pickup', 'patient_onboard', 'going_to_hospital', 'delivered']
export const driverLabels: Record<DriverPhase, string> = { assigned: 'ได้รับมอบหมาย', started: 'เริ่มงานแล้ว · ยังไม่ออกจากต้นทาง', going_to_pickup: 'กำลังไปรับผู้ป่วย', patient_onboard: 'รับผู้ป่วยขึ้นรถแล้ว', going_to_hospital: 'กำลังเดินทางไปโรงพยาบาล', delivered: 'ส่งถึงโรงพยาบาล' }
/** FR-058: the same steps in words that fit where the patient is going. */
export const driverLabel = (phase: DriverPhase, direction?: TripDirection) => direction === 'TO_HOME'
  ? ({ going_to_hospital: 'กำลังเดินทางกลับบ้าน', delivered: 'ส่งผู้ป่วยถึงบ้านแล้ว' } as Partial<Record<DriverPhase, string>>)[phase] ?? driverLabels[phase] : driverLabels[phase]
export function driverStage(booking: Booking): DriverPhase {
  return booking.apiStatus === 'ASSIGNED' ? booking.startedAt ? 'started' : 'assigned' : booking.apiStatus === 'PICKING_UP' ? 'going_to_pickup' : booking.apiStatus === 'PICKED_UP' ? 'patient_onboard' : booking.apiStatus === 'IN_TRANSIT' ? 'going_to_hospital' : 'delivered'
}
export function nextDriverCommand(phase: DriverPhase) {
  return { assigned: 'START_TRIP', started: 'DEPART_ORIGIN', going_to_pickup: 'CONFIRM_PICKUP', patient_onboard: 'DEPART_FOR_HOSPITAL', going_to_hospital: 'CONFIRM_HANDOVER', delivered: '' }[phase]
}
/** FR-021: the driver's very next trip that day and when to leave for it, only when that is before this trip
 *  ends. Worked back from the last trip, so an early later trip also moves the ones before it. */
export function closeNextTrip(booking: Booking, trips: Booking[]) {
  if (!booking.schedule || ['completed', 'cancelled'].includes(booking.status)) return undefined
  const day = bangkokDay(booking.schedule.departureAt)
  const later = trips.filter(trip => trip.id !== booking.id && trip.schedule && !['completed', 'cancelled'].includes(trip.status) &&
    bangkokDay(trip.schedule.departureAt) === day && Date.parse(trip.appointmentAt) > Date.parse(booking.appointmentAt))
    .sort((a, b) => Date.parse(a.appointmentAt) - Date.parse(b.appointmentAt))
  if (!later.length || later[0].startedAt) return undefined
  const leaveBy = later.reduceRight((limit, trip) => {
    const departure = Date.parse(trip.schedule!.departureAt)
    return Math.min(departure, limit - (Date.parse(trip.schedule!.arrivalAt) - departure))
  }, Infinity)
  return leaveBy < Date.parse(booking.schedule.arrivalAt) ? { trip: later[0], leaveBy: new Date(leaveBy).toISOString() } : undefined
}
export function driverCommand(booking: Booking, type: string, reason?: string) {
  return staffRequest(`/bookings/${encodeURIComponent(booking.id)}/commands`, { eventId: crypto.randomUUID(), expectedRevision: booking.revision, expectedExecutionVersion: booking.executionVersion, command: { type, ...(reason ? { reason } : {}) } })
}
// Thai wording for the server's refusals of a driver's trip step, so the driver sees the real
// reason instead of the general "data changed" message. Unknown reasons keep the general text.
const driverReasonText = new Map([
  ['Trip cannot start outside its planned service day', 'เลยช่วงเวลาที่เริ่มงานนี้ได้แล้ว งานเริ่มได้เฉพาะในวันเดินทางและก่อนเวลาพร้อมรับงานถัดไปตามแผน กรุณาติดต่อเจ้าหน้าที่จัดรถ'],
  ['Resource readiness hold blocks trip start', 'รถหรือคนขับยังรอเจ้าหน้าที่จัดรถยืนยันความพร้อมจากงานก่อนหน้า กรุณาติดต่อเจ้าหน้าที่จัดรถ'],
  ['Resource already executing another trip', 'รถหรือคนขับยังมีงานอื่นที่กำลังดำเนินอยู่ กรุณาจบงานนั้นก่อนเริ่มงานใหม่'],
  ['Chained origin requires the preceding handover and both resources at the hospital', 'งานนี้ต่อจากงานก่อนหน้า ต้องส่งผู้ป่วยงานก่อนหน้าถึงโรงพยาบาลและรถกับคนขับอยู่ที่โรงพยาบาลนั้นก่อน กรุณาติดต่อเจ้าหน้าที่จัดรถ'],
  ['Driver is outside an active shift', 'เวลานัดอยู่นอกเวลาทำงานของคนขับ กรุณาติดต่อเจ้าหน้าที่จัดรถ'],
  ['Trip already started or resources held', 'งานนี้เริ่มแล้ว หรือรถและคนขับยังรอการยืนยันความพร้อม กรุณาโหลดข้อมูลล่าสุด'],
])
export function driverError(error: unknown) {
  const known = error instanceof ApiError && error.reason ? driverReasonText.get(error.reason) : undefined
  return known ?? dispatcherError(error)
}
/** FR-056: own assigned trip whose appointment day passed before Start Trip, until the dispatcher closes it. */
export interface DriverMissedTrip { id: string; reference: string; direction?: TripDirection; appointmentAt: string; departureAt: string; pickupAt: string; villageNumber: number | null; villageName: string | null; hospitalName: string }
export function useDriverData(showFuture: boolean) {
  const session = useStaffSession()
  const [data, setData] = useState<{ jobs: Booking[]; history: DriverHistory[]; future: Booking[]; missed: DriverMissedTrip[] } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const [pages, setPages] = useState(1)
  const [historyPages, setHistoryPages] = useState(1)
  const [futurePages, setFuturePages] = useState(1)
  const [more, setMore] = useState({ jobs: false, history: false, future: false })
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  useEffect(() => {
    let active = true
    Promise.all([
      bookingPages<ApiBooking>(staffRequest, '/bookings', pages),
      bookingPages<DriverHistory>(staffRequest, '/driver/history', historyPages),
      staffRequest<Pick<Catalog, 'hospitals' | 'villages'>>('/catalog'),
      showFuture ? bookingPages<ApiBooking>(staffRequest, '/driver/future', futurePages) : { bookings: [], hasMore: false },
      // A reminder only: if it cannot load, today's work still shows.
      showFuture ? staffRequest<{ trips: DriverMissedTrip[] }>('/driver/missed').catch(() => ({ trips: [] })) : { trips: [] },
    ]).then(([jobs, history, catalog, future, missed]) => {
      if (!active) return
      setError('')
      setUpdatedAt(Date.now())
      setMore({ jobs: jobs.hasMore, history: history.hasMore, future: future.hasMore })
      const view = { ...catalog, vehicles: [], drivers: [], locations: [], depotLocationId: null }
      const village = (row: ApiBooking) => catalog.villages?.find(item => item.id === row.villageId)
      const toView = (row: ApiBooking) => { const v = village(row); return { ...viewBooking(row, view), ...(v ? { villageName: `หมู่ ${v.number} ${v.name}` } : {}) } }
      setData({ jobs: jobs.bookings.filter(row => row.driverId === session.user?.driverId && row.schedule && ['ASSIGNED', 'PICKING_UP', 'PICKED_UP', 'IN_TRANSIT'].includes(row.status)).map(toView),
        // Whitelist history fields: never retain patient/contact/location data in history state.
        history: history.bookings.map(row => Object.fromEntries(historyFields.filter(key => key in row).map(key => [key, row[key]])) as unknown as DriverHistory),
        // Later-day trips: same card and details as today's work, but they cannot be started yet.
        future: future.bookings.filter(row => row.driverId === session.user?.driverId && row.schedule && row.status === 'ASSIGNED' && !row.startedAt).map(toView),
        missed: missed.trips ?? [] })
    }).catch(error => {
      if (!active) return
      // A failed background refresh keeps the last good jobs on screen; only access errors clear them.
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) setData(null)
      setError(dispatcherError(error))
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [session.user?.driverId, version, pages, historyPages, showFuture, futurePages])
  return { data, loading, error, more, updatedAt, silentReload: () => setVersion(v => v + 1), loadMore: (list: keyof typeof more) => {
    if (!loading) {
      setLoading(true); setError('')
      const increment = { jobs: setPages, history: setHistoryPages, future: setFuturePages }[list]
      increment(p => p + 1)
    }
  }, reload: () => { setLoading(true); setError(''); setVersion(v => v + 1) } }
}
