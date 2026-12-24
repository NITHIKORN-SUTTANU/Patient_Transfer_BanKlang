import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { TripDirection } from '../domain/direction'
import { citizenRequest } from '../services/citizenSession'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import { bookingStatusLabel } from '../services/dispatcherApi'
import { staffRequest } from '../services/staffSession'
import { Busy } from './Loading'

// FR-068: warnings only. Neither screen blocks the booking or its approval.
interface SameDayBooking { id: string; reference: string; status: string; direction: TripDirection; appointmentAt: string; hospitalName: string }
const status = (row: SameDayBooking) => bookingStatusLabel({ apiStatus: row.status, direction: row.direction })

/** The citizen's own other bookings for the same patient, shown before sending. */
export function OwnSameDayBookings({ patientName, date, direction }: { patientName: string; date: string; direction: TripDirection }) {
  const [rows, setRows] = useState<SameDayBooking[]>([])
  useEffect(() => {
    let active = true
    // Only a reminder: if it cannot load, the citizen can still send the request and the dispatcher still sees the warning.
    citizenRequest<{ bookings: SameDayBooking[] }>('/bookings/same-day', { patientName, date, direction })
      .then(result => { if (active && Array.isArray(result.bookings)) setRows(result.bookings) }).catch(() => undefined)
    return () => { active = false }
  }, [patientName, date, direction])
  if (!rows.length) return null
  return <section className="booking-same-day" role="status">
    <strong>ผู้ป่วยมีการจองในวันนี้แล้ว</strong>
    <ul>{rows.map(row => <li key={row.id}>
      <span>{dispatchDate(row.appointmentAt)} · {dispatchTime(row.appointmentAt)} น.</span>
      <span>{row.hospitalName} · {status(row)}</span>
      <Link to={`/booking/status/${row.id}`}>ดูการจองเดิม →</Link>
    </li>)}</ul>
    <p>หากต้องการจองเพิ่ม ส่งคำขอต่อได้</p>
  </section>
}

/** Marks a request that อนุมัติทันที could approve without opening it. */
export function DuplicateTag({ booking }: { booking: { apiStatus?: string; possibleDuplicate?: boolean } }) {
  return booking.apiStatus === 'REQUESTED' && booking.possibleDuplicate ? <span className="dispatch-duplicate-tag">อาจจองซ้ำ</span> : null
}

/** Every account's bookings that look like the same patient that day, shown while the dispatcher decides. */
export function PossibleDuplicates({ bookingId }: { bookingId: string }) {
  const [result, setResult] = useState<{ rows: SameDayBooking[] } | 'failed' | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    staffRequest<{ duplicates: SameDayBooking[] }>(`/bookings/${encodeURIComponent(bookingId)}/review`)
      // An API that is still being updated answers without the date: say the check failed rather than "none found".
      .then(({ duplicates }) => { if (active) setResult(Array.isArray(duplicates) && duplicates.every(row => row.appointmentAt) ? { rows: duplicates } : 'failed') }).catch(() => { if (active) setResult('failed') })
    return () => { active = false }
  }, [bookingId, attempt])
  if (!result) return <p className="dispatch-same-day-note"><Busy>กำลังตรวจการจองซ้ำ…</Busy></p>
  if (result === 'failed') return <p className="dispatch-same-day-note" role="status">ตรวจการจองซ้ำไม่ได้ <button type="button" onClick={() => { setResult(null); setAttempt(value => value + 1) }}>ลองใหม่</button></p>
  if (!result.rows.length) return <p className="dispatch-same-day-note">ไม่พบการจองอื่นของผู้ป่วยในวันเดียวกัน</p>
  return <section className="dispatch-same-day" role="status">
    <strong>อาจจองซ้ำ: ผู้ป่วยมีการจองอื่นในวันเดียวกัน {result.rows.length} รายการ</strong>
    <ul>{result.rows.map(row => <li key={row.id}>
      <span>{dispatchDate(row.appointmentAt)} · {dispatchTime(row.appointmentAt)} น. · {row.hospitalName} · {status(row)}</span>
      <Link to={`/dispatcher?booking=${encodeURIComponent(row.id)}&dialog=details`}>เปิดการจอง →</Link>
    </li>)}</ul>
    <p>กรุณาโทรสอบถามผู้จองก่อนอนุมัติ</p>
  </section>
}
