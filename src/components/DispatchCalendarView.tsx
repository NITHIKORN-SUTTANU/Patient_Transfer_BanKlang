import { useMemo } from 'react'
import type { Booking } from '../data/seed'
import { bangkokDateFromMs } from '../domain/capacity'
import { bangkokDate } from '../services/booking'
import { dispatchDate } from '../services/dispatch'
import { driverDay, isWaitingBooking, type Catalog } from '../services/dispatcherApi'
import { Calendar } from './DatePicker'
import { DispatchButton } from './DispatcherUI'
import { TripCard, type TripCardActions } from './TripCard'

const tripDay = (booking: Booking) => bangkokDateFromMs(Date.parse(booking.schedule?.pickupAt || booking.appointmentAt))
/** FR-059: which days have trips and which still have work waiting; the chosen day's trips with their next step. */
export function DispatchCalendarView({ bookings, catalog, day, onDayChange, actions, hasMore }: {
  bookings: Booking[]; catalog: Catalog; /** The dashboard's shared date; empty for every day. */ day: string; onDayChange: (day: string) => void
  actions: TripCardActions; hasMore: boolean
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
  const today = bangkokDate(actions.now)
  const closures = catalog.closures ?? []
  const closure = closures.find(item => item.date === day)
  const trips = byDay.get(day) ?? []
  const crew = closure ? null : driverDay(catalog, day)
  return <section className="dispatch-panel dispatch-calendar-view" aria-label="ปฏิทินงาน">
    <div className="dispatch-calendar-month">
      <Calendar initial={day || today} label="ปฏิทินงานรับส่ง" onPick={onDayChange} day={value => {
        const list = byDay.get(value) ?? [], waiting = list.filter(isWaitingBooking).length, closed = closures.some(item => item.date === value)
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
      {trips.length ? <ul>{trips.map(booking => <li key={booking.id}><TripCard booking={booking} actions={actions} /></li>)}</ul> : day && <p className="dispatch-empty">ไม่มีงานในวันที่เลือก</p>}
    </section>
  </section>
}
