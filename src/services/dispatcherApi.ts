import { tripDirection, type TripDirection } from '../domain/direction'
import { relationshipLabels, TOO_FAR_MESSAGE } from './booking'
import { getServiceHours } from './municipality'
import { vehicleLabel } from './vehicleLabel'
import { useEffect, useState } from 'react'
import { createSeedState, type Booking, type DemoState } from '../data/seed'
import { ApiError } from './api'
import { staffRequest, useStaffSession } from './staffSession'
import { bookingPages } from './bookingPages'

export interface Schedule { departureAt: string; pickupAt: string; arrivalAt: string; readyAt: string; pickupWaitingMinutes: number; originLocationId: string; originKind: string; previousBookingId?: string }
export interface ApiBooking {
  destinationRevision?: DestinationRevision | null;
  destinationHistory?: {version: number; hospitalName: string; arrivalAt: string; readyAt: string; reason: string; recordedAt: string; routingSource: string}[];
  id: string; reference: string; status: string; revision: number; executionVersion: number;
  patientName: string; appointmentAt: string; hospitalId: string; contactPhone: string; pickupAddress: string;
  latitude: number | null; longitude: number | null; mobility: string; vehicleId: string | null; driverId: string | null;
  startedAt: string | null; incidentOpen: boolean; resourceHold: boolean; scheduleReviewRequired: boolean; expired?: boolean; noVehicle?: boolean;
  /** FR-062: why staff cancelled it. */
  cancellationReason?: string;
  originName?: string; vehicleName?: string;
  /** FR-058: missing means a trip to hospital. */
  direction?: TripDirection; hospitalLatitude?: number | null; hospitalLongitude?: number | null;
  hospitalName?: string; hospitalLocationId?: string; depotLocationId?: string;
  configurationChanges?: {id: string; type: string; proposed: {name?: string; date?: string; active?: boolean; latitude?: number; longitude?: number; radiusMetres?: number; opensAt?: string; closesAt?: string}}[];
  /** FR-068: a waiting request that looks like the patient's second booking that day. */
  possibleDuplicate?: boolean;
  assistance?: string[]; landmark?: string; requesterName?: string; bookingFor?: 'self' | 'other' | null; relationship?: string | null; villageId?: string | null;
  cancellationLocked?: boolean;
  schedule: Schedule | null; proposedSchedule: (Schedule & { vehicleId: string; driverId: string }) | null;
}
export interface DestinationRevision { version: number; arrivalAt: string; readyAt: string; latenessSeconds: number; appointmentLatenessSeconds: number; originalHospitalName: string; originalArrivalAt: string; recordedAt: string }
export interface DriverDaysOff { date: string; driverIds: string[] }
/** FR-059: active drivers working and off on one day, or null when nobody is off. */
export function driverDay(catalog: Pick<Catalog, 'drivers' | 'driverDaysOff'>, date: string) {
  const ids = catalog.driverDaysOff?.find(item => item.date === date)?.driverIds
  if (!ids) return null
  const active = catalog.drivers.filter(driver => driver.active && !driver.deleted)
  const off = active.filter(driver => ids.includes(driver.id)), working = active.filter(driver => !ids.includes(driver.id))
  return off.length ? { off: off.map(driver => driver.name), working: working.map(driver => driver.name) } : null
}
export interface Catalog {
  hospitals: { id: string; name: string; location_id?: string }[];
  villages?: { id: string; name: string; number: number }[];
  vehicles: { id: string; name: string; plate: string; active: boolean; held: boolean; deleted?: boolean; capabilities?: string[] }[];
  drivers: { id: string; name: string; active: boolean; held: boolean; deleted?: boolean; capabilities?: string[]; workingToday?: boolean; phone?: string | null }[];
  holds?: ResourceHold[];
  locations: { id: string; name: string; kind: string; latitude?: number; longitude?: number }[]; depotLocationId: string | null;
  configurationRevision?: number;
  closures?: { date: string; reason: string }[];
  driverDaysOff?: DriverDaysOff[];
}
export function precedingTrips(bookings: ApiBooking[], bookingId: string, vehicleId: string, driverId: string) {
  return bookings.filter(row => row.id !== bookingId && row.vehicleId === vehicleId && row.driverId === driverId &&
    // After a trip home the vehicle is at the patient's home, so nothing starts from "its" hospital (FR-058).
    row.direction !== 'TO_HOME' && row.schedule && row.hospitalLocationId && !['CANCELLED', 'REJECTED', 'ABORTED'].includes(row.status))
}
export const statusLabels: Record<string, string> = {
  REQUESTED: 'รอตรวจสอบ', APPROVED: 'อนุมัติแล้ว · รอจัดตาราง', SCHEDULED: 'ยืนยันตารางแล้ว · รอมอบหมาย',
  ASSIGNED: 'มอบหมายแล้ว', PICKING_UP: 'กำลังไปรับผู้ป่วย', PICKED_UP: 'รับผู้ป่วยขึ้นรถแล้ว',
  IN_TRANSIT: 'กำลังเดินทางไปโรงพยาบาล', COMPLETED: 'ส่งถึงโรงพยาบาลแล้ว', CANCELLED: 'ยกเลิกแล้ว', REJECTED: 'ปฏิเสธแล้ว', ABORTED: 'ยุติการเดินทางโดยไม่ส่งถึงโรงพยาบาล',
}
const homeStatusLabels: Record<string, string> = { IN_TRANSIT: 'กำลังเดินทางกลับบ้าน', COMPLETED: 'ส่งผู้ป่วยถึงบ้านแล้ว', ABORTED: 'ยุติการเดินทางโดยไม่ส่งถึงบ้าน' }
/** For filters, totals and logs that cover both directions at once. */
export const combinedStatusLabels: Record<string, string> = { ...statusLabels, IN_TRANSIT: 'กำลังนำส่งผู้ป่วย', COMPLETED: 'ส่งถึงปลายทางแล้ว', ABORTED: 'ยุติการเดินทางก่อนถึงปลายทาง' }
/** FR-058: the status in words that fit where the patient is going. */
export const tripStatusLabel = (status: string, direction?: TripDirection): string =>
  (tripDirection(direction) === 'TO_HOME' ? homeStatusLabels[status] : undefined) ?? statusLabels[status] ?? status
// FR-056: a booking closed because its appointment day passed shows เลยวันนัด instead of ยกเลิกแล้ว.
export const EXPIRED_REASON = 'เลยวันนัด'
/** A trip that never had a vehicle is named so, apart from an assigned trip that did not start. */
export const expiredLabel = (hadVehicle: boolean) => hadVehicle ? EXPIRED_REASON : 'ไม่ได้จัดรถ'
export const bookingStatusLabel = (booking: { apiStatus?: string; expired?: boolean; noVehicle?: boolean; direction?: TripDirection }) =>
  booking.expired ? expiredLabel(!booking.noVehicle) : tripStatusLabel(booking.apiStatus || '', booking.direction) || 'ไม่ทราบสถานะ'
/** Still needs the dispatcher before it can run: approval, or a vehicle and driver. */
export const isWaitingBooking = (booking: Pick<Booking, 'apiStatus'>) => ['REQUESTED', 'APPROVED', 'SCHEDULED'].includes(booking.apiStatus ?? '')
export const hasStartedTrip = (booking: Pick<Booking, 'status' | 'apiStatus' | 'startedAt'>) => booking.status === 'in_transit' || (booking.apiStatus === 'ASSIGNED' && Boolean(booking.startedAt))
/** The status on every dispatcher card: an assigned trip whose driver pressed Start reads as under way. */
export const tripStateLabel = (booking: Booking) => booking.apiStatus === 'ASSIGNED' && booking.startedAt ? 'กำลังวิ่งงาน' : bookingStatusLabel(booking)
const bangkokDay = (value: string | number) => new Date(new Date(value).getTime() + 7 * 3600000).toISOString().slice(0, 10)
/** FR-056: the appointment's Bangkok day is before today and the trip never started. */
export const isPastAppointment = (booking: { apiStatus?: string; appointmentAt: string; startedAt?: string | null }, now = Date.now()) =>
  ['REQUESTED', 'APPROVED', 'SCHEDULED', 'ASSIGNED'].includes(booking.apiStatus || '') && !booking.startedAt && bangkokDay(booking.appointmentAt) < bangkokDay(now)
/** Still waiting for a vehicle on its own day after its time: call, then a new time or cancellation (FR-060). */
export const isLateWaiting = (booking: { apiStatus?: string; appointmentAt: string }, now = Date.now()) =>
  isWaitingBooking(booking) && Date.parse(booking.appointmentAt) <= now && bangkokDay(booking.appointmentAt) === bangkokDay(now)
// A trip that still holds its vehicle/driver, with the last thing that happened (message as written).
export interface ResourceHold {
  bookingId: string | null; reference: string | null; status: string | null; since: string; vehicleIds: string[]; driverIds: string[]
  event: { command: string; reason: string | null; role: string; name: string; at: string } | null
}
export function readyError(error: unknown) {
  const code = error instanceof ApiError ? error.code : undefined
  if (code === 'RESOURCE_ACTIVE_TRIP') return 'รถหรือคนขับยังมีงานที่กำลังดำเนินอยู่ ยืนยันความพร้อมไม่ได้'
  if (code === 'RESOURCE_NOT_HELD') return 'รายการนี้ได้รับการยืนยันความพร้อมไปแล้ว'
  return dispatcherError(error)
}
// Thai wording for the server refusals a dispatcher can meet when scheduling or assigning.
const reasonText = new Map([
  ['Origin or hospital unavailable', 'โรงพยาบาลหรือศูนย์รถของงานนี้ถูกปิดหรือย้ายตำแหน่งแล้ว กรุณาตรวจสอบการเปลี่ยนแปลงในการตั้งค่าระบบ'],
  ['Origin is not the booking depot snapshot', 'ศูนย์รถเปลี่ยนตำแหน่งหลังจากรับคำขอนี้ กรุณาตรวจสอบและยอมรับการเปลี่ยนแปลงการตั้งค่าก่อนจัดตาราง'],
  ['Pickup village is no longer active', 'หมู่บ้านของจุดรับถูกปิดใช้งานแล้ว กรุณาติดต่อผู้จองหรือผู้ดูแลระบบ'],
  ['Chained origin must be a hospital', 'ต้นทางต่องานต้องเป็นโรงพยาบาลของงานก่อนหน้า'],
  ['Current verified handoff required', 'ต้องยืนยันจุดรับช่วงต่อภายใน 5 นาทีล่าสุด'],
  ['Changed destination or pickup is outside service scope', 'จุดรับหรือโรงพยาบาลที่เปลี่ยนอยู่นอกเขตบริการ'],
])
export function dispatcherError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.code === 'BOOKING_TOO_FAR') return TOO_FAR_MESSAGE
    if (error.code === 'APPOINTMENT_TOO_SOON') return 'เวลานัดใหม่ต้องยังไม่ผ่านไป และห่างจากเวลาที่ส่งคำขออย่างน้อย 48 ชั่วโมง'
    if (error.code === 'BOOKING_OUTSIDE_HOURS') return `เวลานัดใหม่ต้องอยู่ระหว่าง ${getServiceHours().opensAt}–${getServiceHours().closesAt} น.`
    if (error.status === 409) return 'ข้อมูลหรือความพร้อมเปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุดและตรวจสอบอีกครั้ง'
    if (error.status === 503) return 'บริการคำนวณเส้นทางยังไม่พร้อม ไม่มีการยืนยันตารางใหม่'
    if (error.status === 401) return 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง'
    if (error.status === 403) return 'ไม่มีสิทธิ์ดำเนินการนี้'
    if (error.status === 404) return 'ไม่พบรายการนี้ กรุณาตรวจสอบรายการล่าสุด'
    if (error.status === 422 || error.status === 400) {
      const known = error.reason ? reasonText.get(error.reason) : undefined
      if (known) return known
      // Name the server's rule so the dispatcher can act on it or report it, instead of a general message.
      return error.reason && error.reason !== 'Invalid operation'
        ? `ข้อมูลไม่ผ่านเงื่อนไข (${error.reason}) กรุณาตรวจสอบข้อมูล หรือแจ้งผู้ดูแลระบบพร้อมข้อความนี้`
        : 'ข้อมูลไม่ผ่านเงื่อนไข กรุณาตรวจสอบข้อมูลและความพร้อมของทรัพยากร'
    }
  }
  return 'เชื่อมต่อระบบไม่ได้ กรุณาลองใหม่และตรวจสอบสถานะล่าสุดก่อนทำรายการซ้ำ'
}
const scheduleIssueText = new Map([
  ['LEAD_TIME', 'คำขอนี้จองล่วงหน้าน้อยกว่า 48 ชั่วโมง'],
  ['CLOSED', 'วันนัดตรงกับวันปิดบริการ'],
  ['PAST', 'เลยเวลาถึงตามแผนเกิน 30 นาทีแล้ว กรุณาเปลี่ยนวันเวลานัดก่อนมอบหมาย'],
  ['HOURS', 'เวลานัดต้องอยู่ระหว่าง {hours} น. และการเดินทางต้องจบภายในวันเดียวกัน กรุณาตรวจสอบเวลานัด'],
  ['RESOURCE', 'รถหรือคนขับที่เลือกไม่พร้อมใช้งาน กรุณาเลือกใหม่'],
  ['CAPABILITY', 'รถหรือคนขับที่เลือกไม่รองรับความช่วยเหลือที่ผู้ป่วยต้องการ'],
  ['SHIFT', 'เวลานัดอยู่นอกเวลาทำงานของคนขับ หรือเป็นวันหยุดของคนขับ กรุณาเลือกคนขับใหม่'],
  ['HOLD', 'รถหรือคนขับยังไม่ผ่านการยืนยันความพร้อม กรุณาเลือกใหม่'],
  ['CONFLICT', 'รถหรือคนขับมีงานที่เวลานัดห่างกันไม่ถึง 1 ชั่วโมง กรุณาเลือกใหม่'],
  ['LOCATION', 'รถหรือคนขับไปยังต้นทางที่เลือกไม่ได้ตามแผน กรุณาตรวจสอบต้นทาง'],
  ['CHAIN', 'ต้นทางที่โรงพยาบาลต้องตรงกับงานก่อนหน้าของทั้งรถและคนขับ'],
  ['STALE', 'ตารางเดิมต้องคำนวณใหม่ กรุณาโหลดข้อมูลล่าสุด'],
])

interface PlannedTimes { departureAt: string; pickupAt: string; arrivalAt: string }
/** FR-019: what the server returns instead of assigning when planned times overlap another trip. */
export interface ScheduleOverlap {
  schedule: PlannedTimes
  trips: (PlannedTimes & { id: string; reference: string; direction?: TripDirection; patientName: string; appointmentAt: string; sharesVehicle: boolean; sharesDriver: boolean })[]
  freeVehicleIds: string[]
  freeDriverIds: string[]
}
export function scheduleOverlap(error: unknown): ScheduleOverlap | null {
  return error instanceof ApiError && error.code === 'SCHEDULE_OVERLAP' ? error.details as ScheduleOverlap : null
}

export function dispatcherScheduleError(error: unknown) {
  if (!(error instanceof ApiError) || ![409, 422].includes(error.status) || !Array.isArray(error.details)) return dispatcherError(error)
  const messages = new Set<string>()
  for (const issue of error.details) {
    const message = scheduleIssueText.get(issue?.code)?.replace('{hours}', `${getServiceHours().opensAt}–${getServiceHours().closesAt}`)
    if (message) messages.add(message)
  }
  if (messages.size) return [...messages].join(' · ')
  // A database rule without its own wording: name it so the dispatcher can report it.
  const rule = error.details.find(issue => issue?.code === 'DATABASE_RULE' && typeof issue.rule === 'string')?.rule
  return rule ? `ข้อมูลไม่ผ่านเงื่อนไขของระบบ (${rule}) กรุณาแจ้งผู้ดูแลระบบพร้อมข้อความนี้` : dispatcherError(error)
}

export function viewBooking(row: ApiBooking, catalog: Catalog): Booking {
  const status: Booking['status'] = row.status === 'REQUESTED' ? 'pending' : row.status === 'REJECTED' ? 'rejected' : row.status === 'COMPLETED' ? 'completed' : ['CANCELLED', 'ABORTED'].includes(row.status) ? 'cancelled' : ['PICKING_UP', 'PICKED_UP', 'IN_TRANSIT'].includes(row.status) ? 'in_transit' : 'approved'
  const village = catalog.villages?.find(item => item.id === row.villageId)?.name
  return {
    id: row.id, direction: tripDirection(row.direction), patientName: row.patientName, appointmentAt: row.appointmentAt, status, apiStatus: row.status,
    revision: row.revision, executionVersion: row.executionVersion, incidentOpen: row.incidentOpen, resourceHold: row.resourceHold, expired: row.expired === true, ...(row.noVehicle ? { noVehicle: true } : {}), ...(row.possibleDuplicate ? { possibleDuplicate: true } : {}), ...(village ? { villageName: village } : {}),
    ...(row.cancellationReason ? { cancellation: { at: '', by: 'dispatcher' as const, reason: row.cancellationReason } } : {}),
    startedAt: row.startedAt, originName: row.originName, vehicleName: row.vehicleName,
    destinationRevision: row.destinationRevision ?? undefined,
    ...(typeof row.hospitalLatitude === 'number' && typeof row.hospitalLongitude === 'number' ? { hospitalPoint: { latitude: row.hospitalLatitude, longitude: row.hospitalLongitude } } : {}),
    vehicleId: row.vehicleId ?? undefined, driverId: row.driverId ?? undefined,
    details: { bookingFor: row.bookingFor ?? 'unknown', patientName: row.patientName, contactName: row.requesterName ?? '', phone: row.contactPhone, relationship: relationshipLabels[row.relationship ?? ''] ?? '',
      hospital: row.hospitalName ?? catalog.hospitals.find(h => h.id === row.hospitalId)?.name ?? row.hospitalId, date: '', time: '',
      assistance: ({ standard: 'เดินได้', wheelchair: 'รถเข็น', stretcher: 'เปลนอน' } as Record<string, string>)[row.mobility] ?? row.mobility,
      extras: (row.assistance ?? []).map(code => ({ boarding_support: 'ต้องการผู้ช่วยพยุงขึ้น-ลงรถ', caregiver_accompanies: 'มีผู้ดูแลเดินทางไปด้วย' } as Record<string, string>)[code]).filter(Boolean),
      pickup: { x: 50, y: 50, label: [row.pickupAddress, row.landmark].filter(Boolean).join(' · '), latitude: row.latitude ?? undefined, longitude: row.longitude ?? undefined }, acknowledged: false },
    // The existing summary needs only these timestamps. Never recalculate production times in the browser.
    ...(row.schedule ? { schedule: { departureAt: row.schedule.departureAt, pickupAt: row.schedule.pickupAt, arrivalAt: row.schedule.arrivalAt, endsAt: row.schedule.readyAt,
      calculation: 'server-verified-v1' } as const } : {}),
  }
}
export function useDispatcherData(bookingId?: string) {
  const session = useStaffSession()
  const [data, setData] = useState<{ state: DemoState; catalog: Catalog; rows: ApiBooking[] } | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [version, setVersion] = useState(0)
  const [pages, setPages] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  useEffect(() => {
    let active = true
    Promise.all([bookingPages<ApiBooking>(staffRequest, '/bookings', pages), staffRequest<Catalog>('/catalog')]).then(async ([result, catalog]) => {
      if (bookingId && !result.bookings.some(row => row.id === bookingId)) {
        const focused = await staffRequest<ApiBooking>(`/bookings/${encodeURIComponent(bookingId)}`)
        if (focused.id !== bookingId) throw new ApiError(404)
        result.bookings.push(focused)
      }
      if (!active) return
      setError('')
      setUpdatedAt(Date.now())
      setHasMore(result.hasMore)
      setData({ catalog, rows: result.bookings, state: { ...createSeedState(), bookings: result.bookings.map(row => ({ ...viewBooking(row, catalog), reference: row.reference })),
        vehicles: catalog.vehicles.map(v => ({ id: v.id, label: vehicleLabel(v), active: v.active && !v.held })),
        drivers: catalog.drivers.map(d => ({ id: d.id, name: d.name, active: d.active && !d.held })) } })
    }).catch(error => {
      if (!active) return
      // A failed background refresh keeps the last good data on screen; only access errors clear it.
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) setData(null)
      setError(dispatcherError(error))
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [session.user?.id, version, bookingId, pages])
  return { data, error, loading, hasMore, updatedAt, silentReload: () => setVersion(v => v + 1), loadMore: () => { if (!loading) { setLoading(true); setError(''); setPages(p => p + 1) } }, reload: () => { setLoading(true); setError(''); setVersion(v => v + 1) } }
}
export function bookingCommand(row: Booking, command: Record<string, unknown>) {
  return staffRequest(`/bookings/${encodeURIComponent(row.id)}/commands`, { eventId: crypto.randomUUID(), expectedRevision: row.revision, expectedExecutionVersion: row.executionVersion, command })
}
