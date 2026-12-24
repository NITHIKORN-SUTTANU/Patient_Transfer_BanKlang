import { useMemo } from 'react'
import type { Booking } from '../data/seed'
import { bangkokDateFromMs } from '../domain/capacity'
import { bangkokDate } from '../services/booking'
import { staffWording } from '../services/bookingWording'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import { bookingStatusLabel, driverDay, isPastAppointment, type Catalog } from '../services/dispatcherApi'
import { Calendar } from './DatePicker'
import { DirectionLabel } from './DirectionLabel'
import { DuplicateTag } from './SameDayBookings'
import { DispatchButton } from './DispatcherUI'

const tripDay = (booking: Booking) => bangkokDateFromMs(Date.parse(booking.schedule?.pickupAt || booking.appointmentAt))
/** Still needs the dispatcher before it can run: approval, or a vehicle and driver. */
const isWaiting = (booking: Booking) => ['REQUESTED', 'APPROVED', 'SCHEDULED'].includes(booking.apiStatus ?? '')

/** อนุมัติทันที outside the table: the same action, blocked state and per-trip error as the table's button. */
export interface QuickApproval { onApprove: (booking: Booking) => void; disabled: boolean; error: { bookingId: string; message: string } | null }

/** FR-059: which days have trips and which still have work waiting; the chosen day's trips with their next step. */
export function DispatchCalendarView({ bookings, catalog, day, onDayChange, onOpenDetails, onGoAssign, approval, hasMore, now }: {
  bookings: Booking[]; catalog: Catalog; /** The dashboard's shared date; empty for every day. */ day: string; onDayChange: (day: string) => void
  onOpenDetails: (booking: Booking) => void; onGoAssign: (booking: Booking) => void; approval: QuickApproval; hasMore: boolean; now: number
}) {
  const byDay = useMemo(() => {
    const days = new Map<string, Booking[]>()
    for (const booking of bookings) {
      if (['CANCELLED', 'REJECTED'].includes(booking.apiStatus ?? '')) continue
      days.set(tripDay(booking), [...days.get(tripDay(booking)) ?? [], booking])
    }
    for (const list of days.values()) list.sort((a, b) => Date.parse(a.appointmentAt) - Date.parse(b.appointmentAt))
    return days
  }, [bookings])
  const today = bangkokDate(now)
  const closures = catalog.closures ?? []
  const closure = closures.find(item => item.date === day)
  const trips = byDay.get(day) ?? []
  const crew = closure ? null : driverDay(catalog, day)
  return <section className="dispatch-panel dispatch-calendar-view" aria-label="ปฏิทินงาน">
    <div className="dispatch-calendar-month">
      <Calendar initial={day || today} label="ปฏิทินงานรับส่ง" onPick={onDayChange} day={value => {
        const list = byDay.get(value) ?? [], waiting = list.filter(isWaiting).length, closed = closures.some(item => item.date === value)
        const drivers = closed ? null : driverDay(catalog, value), nobody = drivers?.working.length === 0
        return { selected: value === day, className: `${closed ? 'is-closed' : list.length ? '' : 'no-trips'} ${(closed || nobody) && list.length ? 'needs-attention' : ''}`.trim(),
          note: list.length ? `${list.length} งาน` : undefined, marks: [...(closed ? [{ text: 'ปิด', tone: 'closed' }] : []), ...(waiting ? [{ text: `ค้าง ${waiting}`, tone: 'waiting' }] : []), ...(drivers ? [{ text: `ขับได้ ${drivers.working.length}/${drivers.working.length + drivers.off.length}`, tone: nobody && list.length ? 'nobody' : 'drivers' }] : [])] }
      }} />
      <div className="dispatch-calendar-foot">
        <p className="dispatch-small">ค้าง = รออนุมัติหรือรอจัดรถ · ขับได้ = คนขับที่ทำงาน / ทั้งหมด (แสดงเมื่อมีคนหยุด){hasMore && ' · นับเฉพาะรายการที่โหลดแล้ว'}</p>
        <DispatchButton secondary onClick={() => onDayChange(today)}>วันนี้</DispatchButton>
      </div>
    </div>
    <section className="dispatch-calendar-day" aria-labelledby="dispatch-calendar-day-title">
      <h3 id="dispatch-calendar-day-title" aria-live="polite">{day ? `${dispatchDate(day)}${day === today ? ' (วันนี้)' : ''} · ${trips.length} งาน` : 'เลือกวันเพื่อดูงาน'}</h3>
      {closure && <p className="dispatch-alert">วันปิดบริการ: {closure.reason}{trips.length > 0 && ' · ยังมีงานในวันปิดนี้ กรุณาตรวจสอบ'}</p>}
      {crew && <p className={crew.working.length ? 'dispatch-calendar-crew' : 'dispatch-alert'}>{crew.working.length ? <><span><strong>คนขับหยุด:</strong> {crew.off.join(', ')}</span><span><strong>ทำงาน:</strong> {crew.working.join(', ')}</span></> : 'คนขับหยุดทุกคนในวันนี้ จัดรถไม่ได้จนกว่าจะเปลี่ยนวันหยุดหรือวันเดินทาง'}</p>}
      {trips.length ? <ul>{trips.map(booking => <li key={booking.id}>
        <div className="dispatch-calendar-trip">
          <strong>{staffWording(booking.direction).when} {dispatchTime(booking.appointmentAt)} น.</strong>
          <span className="dispatch-dashboard-patient">{booking.patientName}</span>
          <DirectionLabel direction={booking.direction} />
          <DuplicateTag booking={booking} />
          <span className="dispatch-dashboard-secondary">{booking.details?.hospital || 'ไม่มีข้อมูลโรงพยาบาล'} · {bookingStatusLabel(booking)}</span>
        </div>
        {isWaiting(booking) && isPastAppointment(booking, now) ? <DispatchButton secondary onClick={() => onOpenDetails(booking)}>ดูรายละเอียด →</DispatchButton>
          : booking.apiStatus === 'REQUESTED' ? <div className="dispatch-calendar-actions">
            <DispatchButton secondary onClick={() => onOpenDetails(booking)}>ตรวจสอบ →</DispatchButton>
            <DispatchButton disabled={approval.disabled} onClick={() => approval.onApprove(booking)}>อนุมัติทันที</DispatchButton>
          </div>
          : isWaiting(booking) ? <DispatchButton onClick={() => onGoAssign(booking)}>จัดรถ →</DispatchButton>
          : <DispatchButton secondary onClick={() => onOpenDetails(booking)}>ดูสถานะ →</DispatchButton>}
        {approval.error?.bookingId === booking.id && <p className="dispatch-dashboard-blocker" role="alert">{approval.error.message}</p>}
      </li>)}</ul> : day && <p className="dispatch-empty">ไม่มีงานในวันที่เลือก</p>}
    </section>
  </section>
}
