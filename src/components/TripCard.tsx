import type { ReactNode } from 'react'
import type { Booking } from '../data/seed'
import { bangkokDate } from '../services/booking'
import { staffWording } from '../services/bookingWording'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import { hasStartedTrip, isLateWaiting, isPastAppointment, isWaitingBooking, tripStateLabel } from '../services/dispatcherApi'
import { AssistanceBadges } from './AssistanceBadges'
import { DirectionLabel } from './DirectionLabel'
import { DispatchButton } from './DispatcherUI'
import { DuplicateTag } from './SameDayBookings'
import { ServiceSymbol } from './ServiceSymbol'

// One trip's details and buttons, shared by the dashboard's table, map and calendar so they always say the same.

/** What each view needs from the dashboard to show a trip and act on it. */
export interface TripCardActions {
  now: number
  busy: boolean
  /** อนุมัติทันที: its blocked state, and the error for the trip that failed. */
  approval: { onApprove: (booking: Booking) => void; disabled: boolean; error: { bookingId: string; message: string } | null }
  /** Schedule notes for a waiting trip, or null. */
  readiness: (booking: Booking) => ReactNode
  onOpen: (booking: Booking) => void
  onAssign: (booking: Booking) => void
  onExpire: (booking: Booking) => void
}

// Same colour families as the daily map pins: waiting review, waiting assignment, assigned/active, completed.
function statusTone(booking: Booking) {
  if (booking.status === 'pending') return 'tone-pending'
  if (booking.status === 'approved' && !booking.schedule) return 'tone-approved'
  if (booking.status === 'approved' || booking.status === 'in_transit') return 'tone-active'
  if (booking.status === 'completed') return 'tone-completed'
  return ''
}
export function StatusBadge({ booking, glyph = false }: { booking: Booking; glyph?: boolean }) {
  return <span className={`dispatch-status-badge ${booking.status} ${statusTone(booking)}`.trim()}>
    {hasStartedTrip(booking) ? <span className="dispatch-fleet-beacon" aria-hidden="true" /> : glyph && <span aria-hidden="true">{booking.status === 'completed' ? '✓ ' : booking.status === 'cancelled' ? '× ' : '◷ '}</span>}
    {tripStateLabel(booking)}
  </span>
}
/** โทรผู้จอง, where the next step starts with a call. */
export function CallContact({ booking }: { booking: Booking }) {
  const phone = booking.details?.phone
  return phone ? <a className="dispatch-urgent-call" href={`tel:${phone.replace(/[^0-9+]/g, '')}`}><ServiceSymbol kind="phone" />โทรผู้จอง</a> : null
}
export function ExpireButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return <DispatchButton danger disabled={disabled} onClick={onClick}>ปิดงาน · เลยวันนัด</DispatchButton>
}
function UrgencyChip({ booking, now }: { booking: Booking; now: number }) {
  const words = staffWording(booking.direction)
  const days = Math.round((Date.parse(bangkokDate(Date.parse(booking.appointmentAt))) - Date.parse(bangkokDate(now))) / 86_400_000)
  const [label, tone] = days < 0 ? ['เลยวันนัดแล้ว', 'overdue']
    : isLateWaiting(booking, now) ? [words.late, 'overdue']
    : days === 0 ? [words.today, 'urgent']
    : days === 1 ? [words.tomorrow, 'urgent']
    : days === 2 ? ['อีก 2 วัน', 'soon']
    : [`อีก ${days} วัน`, 'later']
  return <span className={`dispatch-urgency ${tone}`}>{label}</span>
}

/** Who, from which village, which way, and whether it may be a duplicate. */
export function TripPerson({ booking }: { booking: Booking }) {
  const point = booking.details?.pickup
  return <>
    <strong className="dispatch-dashboard-patient">{booking.patientName}</strong>
    <span className="dispatch-dashboard-secondary">{booking.villageName ?? (point?.latitude == null || point.longitude == null ? 'ไม่ระบุหมู่บ้าน' : staffWording(booking.direction).placePoint)}</span>
    <DirectionLabel direction={booking.direction} />
    <DuplicateTag booking={booking} />
  </>
}
/** Appointment, days left while the trip has not started, and hospital. */
export function TripWhen({ booking, now }: { booking: Booking; now: number }) {
  return <>
    <time className="dispatch-dashboard-appointment" dateTime={booking.appointmentAt}>{staffWording(booking.direction).when} {dispatchDate(booking.appointmentAt)} · <span className="dispatch-dashboard-appointment-clock">{dispatchTime(booking.appointmentAt)} น.</span></time>
    {(isWaitingBooking(booking) || (booking.apiStatus === 'ASSIGNED' && !booking.startedAt)) && <UrgencyChip booking={booking} now={now} />}
    <span className="dispatch-dashboard-secondary">{booking.details?.hospital || 'ไม่มีข้อมูลโรงพยาบาล'}</span>
  </>
}
/** The next step: the same buttons and words for the same trip in every view. */
export function TripActions({ booking, actions, primaryClass }: { booking: Booking; actions: TripCardActions; primaryClass?: string }) {
  const { now, busy, approval, onOpen, onAssign, onExpire } = actions
  const waiting = isWaitingBooking(booking)
  return <>
    <div className={`dispatch-dashboard-action-buttons${waiting ? '' : ' is-single'}`}>
      <DispatchButton secondary disabled={busy} onClick={() => onOpen(booking)}>{waiting ? 'ตรวจสอบ →' : 'ดูสถานะ →'}</DispatchButton>
      {waiting && (isPastAppointment(booking, now) ? <ExpireButton disabled={busy} onClick={() => onExpire(booking)} />
        : booking.apiStatus === 'REQUESTED' ? <DispatchButton className={primaryClass} disabled={approval.disabled} onClick={() => approval.onApprove(booking)}>อนุมัติทันที</DispatchButton>
        : <DispatchButton className={primaryClass} onClick={() => onAssign(booking)}>จัดรถ →</DispatchButton>)}
    </div>
    {booking.apiStatus === 'REQUESTED' && approval.error?.bookingId === booking.id && <p className="dispatch-dashboard-blocker" role="alert">{approval.error.message}</p>}
  </>
}
/** The whole card for the map and calendar; `children` holds what only that view adds. */
export function TripCard({ booking, actions, children }: { booking: Booking; actions: TripCardActions; children?: ReactNode }) {
  return <div className="dispatch-trip-card">
    <div className="dispatch-trip-card-facts">
      <div><TripPerson booking={booking} /></div>
      <div><TripWhen booking={booking} now={actions.now} /></div>
    </div>
    <div className="dispatch-trip-card-tags"><StatusBadge booking={booking} /><AssistanceBadges booking={booking} /></div>
    {isWaitingBooking(booking) && actions.readiness(booking)}
    {children}
    <TripActions booking={booking} actions={actions} />
  </div>
}
