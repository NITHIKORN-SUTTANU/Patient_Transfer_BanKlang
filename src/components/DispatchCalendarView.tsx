import { useMemo } from 'react'
import type { Booking } from '../data/seed'
import { bangkokDateFromMs } from '../domain/capacity'
import { bangkokDate } from '../services/booking'
import { staffWording } from '../services/bookingWording'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import { bookingStatusLabel, isPastAppointment } from '../services/dispatcherApi'
import { Calendar } from './DatePicker'
import { DirectionLabel } from './DirectionLabel'
import { DispatchButton } from './DispatcherUI'

const tripDay = (booking: Booking) => bangkokDateFromMs(Date.parse(booking.schedule?.pickupAt || booking.appointmentAt))
/** Still needs the dispatcher before it can run: approval, or a vehicle and driver. */
const isWaiting = (booking: Booking) => ['REQUESTED', 'APPROVED', 'SCHEDULED'].includes(booking.apiStatus ?? '')

/** FR-059: which days have trips and which still have work waiting; the chosen day's trips with their next step. */
export function DispatchCalendarView({ bookings, closures = [], day, onDayChange, onOpenDetails, onGoAssign, hasMore, now }: {
  bookings: Booking[]; closures?: { date: string; reason: string }[]; /** The dashboard's shared date; empty for every day. */ day: string; onDayChange: (day: string) => void
  onOpenDetails: (booking: Booking) => void; onGoAssign: (booking: Booking) => void; hasMore: boolean; now: number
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
  const closure = closures.find(item => item.date === day)
  const trips = byDay.get(day) ?? []
  return <section className="dispatch-panel dispatch-calendar-view" aria-label="ปฏิทินงาน">
    <div className="dispatch-calendar-month">
      <Calendar initial={day || today} label="ปฏิทินงานรับส่ง" onPick={onDayChange} day={value => {
        const list = byDay.get(value) ?? [], waiting = list.filter(isWaiting).length, closed = closures.some(item => item.date === value)
        return { selected: value === day, className: closed ? list.length ? 'is-closed needs-attention' : 'is-closed' : '',
          note: list.length ? `${list.length} งาน` : undefined, marks: [...(closed ? [{ text: 'ปิด', tone: 'closed' }] : []), ...(waiting ? [{ text: `รอ ${waiting}`, tone: 'waiting' }] : [])] }
      }} />
      <div className="dispatch-calendar-foot">
        <p className="dispatch-small">รอ = ยังไม่อนุมัติหรือยังไม่จัดรถ{hasMore && ' · นับเฉพาะรายการที่โหลดแล้ว'}</p>
        <DispatchButton secondary onClick={() => onDayChange(today)}>วันนี้</DispatchButton>
      </div>
    </div>
    <section className="dispatch-calendar-day" aria-labelledby="dispatch-calendar-day-title">
      <h3 id="dispatch-calendar-day-title" aria-live="polite">{day ? `${dispatchDate(day)}${day === today ? ' (วันนี้)' : ''} · ${trips.length} งาน` : 'เลือกวันเพื่อดูงาน'}</h3>
      {closure && <p className="dispatch-alert">วันปิดบริการ: {closure.reason}{trips.length > 0 && ' · ยังมีงานในวันปิดนี้ กรุณาตรวจสอบ'}</p>}
      {trips.length ? <ul>{trips.map(booking => <li key={booking.id}>
        <div className="dispatch-calendar-trip">
          <strong>{staffWording(booking.direction).when} {dispatchTime(booking.appointmentAt)} น.</strong>
          <span className="dispatch-dashboard-patient">{booking.patientName}</span>
          <DirectionLabel direction={booking.direction} />
          <span className="dispatch-dashboard-secondary">{booking.details?.hospital || 'ไม่มีข้อมูลโรงพยาบาล'} · {bookingStatusLabel(booking)}</span>
        </div>
        {isWaiting(booking) && isPastAppointment(booking, now) ? <DispatchButton secondary onClick={() => onOpenDetails(booking)}>ดูรายละเอียด →</DispatchButton>
          : booking.apiStatus === 'REQUESTED' ? <DispatchButton onClick={() => onOpenDetails(booking)}>ตรวจสอบ →</DispatchButton>
          : isWaiting(booking) ? <DispatchButton onClick={() => onGoAssign(booking)}>จัดรถ →</DispatchButton>
          : <DispatchButton secondary onClick={() => onOpenDetails(booking)}>ดูสถานะ →</DispatchButton>}
      </li>)}</ul> : day && <p className="dispatch-empty">ไม่มีงานในวันที่เลือก</p>}
    </section>
  </section>
}
