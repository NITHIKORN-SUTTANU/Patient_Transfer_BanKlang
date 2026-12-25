import { useState } from 'react'
import type { Booking } from '../data/seed'
import { bangkokDateFromMs } from '../domain/capacity'
import { urgentWork, type UrgentKind } from '../domain/urgentWork'
import { staffWording } from '../services/bookingWording'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import { driverDay, type Catalog, type ResourceHold } from '../services/dispatcherApi'
import { DispatchButton } from './DispatcherUI'
import { ServiceSymbol } from './ServiceSymbol'

const SHOWN = 5
const dial = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, '')}`

/** A trip close to or past its time without a vehicle: how long is left, and what is missing. */
function noVehicleReason(booking: Booking, minutes: number, noDriver: boolean) {
  const time = booking.direction === 'TO_HOME' ? 'เวลารับ' : 'เวลานัด'
  const span = (value: number) => [value >= 60 && `${Math.floor(value / 60)} ชม.`, (value % 60 > 0 || value < 60) && `${value % 60} นาที`].filter(Boolean).join(' ')
  const requested = booking.apiStatus === 'REQUESTED'
  if (minutes > 0) return `อีก ${span(minutes)} ถึง${time} · ${noDriver ? 'คนขับหยุดทุกคน' : requested ? 'ยังไม่ได้อนุมัติ' : 'ยังไม่มีรถ'}`
  return `${minutes === 0 ? `ถึง${time}แล้ว` : `เลย${time} ${span(-minutes)}`} · ${requested ? 'ยังไม่ได้อนุมัติ' : 'ไม่มีรถไปรับ'}`
}

/** FR-060: the work that needs the dispatcher now, most urgent first, each with its next step. */
export function UrgentWork({ bookings, catalog, reviewIds, now, disabled, onOpen, onAssign, onChangeTime, onReady, onExpire }: {
  bookings: Booking[]; catalog: Catalog; reviewIds: ReadonlySet<string>; now: number; disabled: boolean
  onOpen: (booking: Booking) => void; onAssign: (booking: Booking) => void; onChangeTime: (booking: Booking) => void; onReady: (hold: ResourceHold) => void; onExpire: (booking: Booking) => void
}) {
  const [all, setAll] = useState(false)
  const items = urgentWork({ bookings, holds: catalog.holds ?? [], reviewIds, now, noDriverDays: new Set((catalog.driverDaysOff ?? []).map(item => item.date).filter(date => driverDay(catalog, date)?.working.length === 0)) })
  const driver = (id?: string) => catalog.drivers.find(item => item.id === id)
  const vehicle = (id?: string) => catalog.vehicles.find(item => item.id === id)?.name
  const today = bangkokDateFromMs(now)
  if (!items.length) return <section className="dispatch-urgent is-clear" aria-label="ต้องทำตอนนี้"><p><ServiceSymbol kind="check" />ไม่มีงานเร่งด่วน</p></section>
  const reason = (kind: Exclude<UrgentKind, 'ready'>, booking?: Booking, minutesLate = 0, noDriver = false, minutesToGo = 0) => kind === 'incident' ? 'มีเหตุขัดข้อง'
    : kind === 'unassigned' ? noVehicleReason(booking!, minutesToGo, noDriver)
    : kind === 'departure' ? `คนขับยังไม่กดออกรถ · เลยเวลาออก ${minutesLate} นาที`
    : kind === 'waiting' ? `${booking!.apiStatus === 'REQUESTED' ? 'คำขอสำหรับ' : 'งาน'}${bangkokDateFromMs(Date.parse(booking!.appointmentAt)) === today ? 'วันนี้' : 'พรุ่งนี้'} · ${noDriver ? 'คนขับหยุดทุกคน' : booking!.apiStatus === 'REQUESTED' ? 'รออนุมัติ' : 'ยังไม่ได้จัดรถและคนขับ'}`
    : kind === 'review' ? 'การตั้งค่าเปลี่ยน · ต้องตรวจเวลาเดินทางใหม่' : 'เลยวันนัดแล้ว · ยังไม่ได้ปิดงาน'
  return <section className="dispatch-urgent" aria-labelledby="dispatch-urgent-title">
    <header><h2 id="dispatch-urgent-title">ต้องทำตอนนี้</h2><span className="dispatch-queue-count">{items.length} เรื่อง</span></header>
    <ul>{(all ? items : items.slice(0, SHOWN)).map(item => {
      if (item.kind === 'ready') {
        const { hold } = item
        const held = [...hold.vehicleIds.map(vehicle), ...hold.driverIds.map(id => driver(id)?.name)].filter(Boolean).join(' · ')
        return <li key={`hold-${hold.bookingId}-${hold.since}`} className="is-ready">
          <div><strong>{[hold.vehicleIds.length > 0 && 'รถ', hold.driverIds.length > 0 && 'คนขับ'].filter(Boolean).join('และ')}รอเจ้าหน้าที่ยืนยันว่าพร้อม</strong><span>{[held, hold.reference && `งาน ${hold.reference}`].filter(Boolean).join(' · ')}</span></div>
          <div className="dispatch-urgent-actions"><DispatchButton secondary disabled={disabled} onClick={() => onReady(hold)}>ยืนยันพร้อม →</DispatchButton></div>
        </li>
      }
      const { kind, booking, minutesLate, noDriver, minutesToGo } = item
      const passed = kind === 'unassigned' && minutesToGo! <= 0
      const day = bangkokDateFromMs(Date.parse(booking.appointmentAt))
      const when = `${staffWording(booking.direction).when} ${kind === 'review' || kind === 'past' ? `${dispatchDate(day)} ` : ''}${dispatchTime(booking.appointmentAt)} น.`
      const crew = [vehicle(booking.vehicleId), driver(booking.driverId)?.name].filter(Boolean).join(' · ')
      const driverPhone = driver(booking.driverId)?.phone, phone = booking.details?.phone
      return <li key={booking.id} className={`is-${kind}`}>
        <div><strong>{reason(kind, booking, minutesLate, noDriver, minutesToGo)}</strong><span>{[booking.patientName, when, crew].filter(Boolean).join(' · ')}</span></div>
        <div className="dispatch-urgent-actions">
          {kind === 'departure' && driverPhone && <a className="dispatch-urgent-call" href={dial(driverPhone)}><ServiceSymbol kind="phone" />โทรคนขับ</a>}
          {(kind === 'departure' || kind === 'unassigned') && phone && <a className="dispatch-urgent-call" href={dial(phone)}><ServiceSymbol kind="phone" />โทรผู้จอง</a>}
          {kind === 'past' ? <DispatchButton secondary disabled={disabled} onClick={() => onExpire(booking)}>ปิดงาน →</DispatchButton>
            : passed && booking.apiStatus !== 'REQUESTED' ? <><DispatchButton secondary onClick={() => onChangeTime(booking)}>เปลี่ยนวันเวลา →</DispatchButton><DispatchButton secondary disabled={disabled} onClick={() => onOpen(booking)}>ยกเลิกงาน →</DispatchButton></>
            : (kind === 'waiting' || kind === 'unassigned') && booking.apiStatus !== 'REQUESTED' ? <DispatchButton secondary onClick={() => onAssign(booking)}>จัดรถ →</DispatchButton>
            : <DispatchButton secondary disabled={disabled} onClick={() => onOpen(booking)}>{kind === 'waiting' || kind === 'unassigned' || kind === 'review' ? 'ตรวจสอบ →' : 'ดูงาน →'}</DispatchButton>}
        </div>
      </li>
    })}</ul>
    {items.length > SHOWN && <button type="button" className="dispatch-details-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'แสดงน้อยลง' : `ดูทั้งหมด (อีก ${items.length - SHOWN})`}</button>}
  </section>
}
