import { hourlySlots } from '../domain/appointmentHours'
import { useServiceHours } from '../services/municipality'
import { useEffect, useRef, useState } from 'react'
import { appointmentTimestamp, bangkokDate, LEAD_TIME_MS, meetsLeadTime, thaiDate } from '../services/booking'
import { BookingButton, BookingModal } from './BookingUI'

const pad = (n: number) => String(n).padStart(2, '0')
const weekdays = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.']
export function AppointmentPicker({ kind, date, time, fullHours = [], onConfirm, onClose }: { kind: 'date' | 'time'; date: string; time: string; /** FR-057: hours of `date` with no place left. */ fullHours?: number[]; onConfirm: (value: string) => void; onClose: () => void }) {
  const hours = useServiceHours()
  const slots = hourlySlots(hours), lastSlot = slots[slots.length - 1]
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer) }, [])
  const minimum = firstAppointmentDate(now)
  const [selectedDate, setSelectedDate] = useState(date || minimum)
  const [month, setMonth] = useState((date || minimum).slice(0, 7))
  const calendar = useRef<HTMLDivElement>(null)
  useEffect(() => { calendar.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' }) }, [month, selectedDate])
  const isFull = (slot: string) => fullHours.includes(Number(slot.slice(0, 2)))
  const tooSoon = (slot: string) => !!date && !meetsLeadTime(date, slot, now)
  const isFree = (slot: string) => !isFull(slot) && !tooSoon(slot)
  const [pickedTime, setPickedTime] = useState(time)
  const selectedTime = slots.includes(pickedTime) && isFree(pickedTime) ? pickedTime : ''
  const invalid = kind === 'date'
    ? selectedDate < minimum || (!!time && !meetsLeadTime(selectedDate, time, now))
    : !selectedTime
  const [year, monthNumber] = month.split('-').map(Number)
  const dayCount = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  const firstDay = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay()
  function firstAppointmentDate(timestamp: number) {
    const cutoff = timestamp + LEAD_TIME_MS
    const day = bangkokDate(cutoff)
    return appointmentTimestamp(day, lastSlot) >= cutoff ? day : bangkokDate(cutoff + 24 * 60 * 60 * 1000)
  }
  function moveMonth(delta: number) {
    const d = new Date(Date.UTC(year, monthNumber - 1 + delta, 1))
    setMonth(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`)
  }
  function confirm() {
    if (invalid) return
    onConfirm(kind === 'date' ? selectedDate : selectedTime)
  }
  return <BookingModal title={kind === 'date' ? 'เลือกวันนัดหมาย' : 'เลือกเวลานัดหมาย'} className="booking-appointment-picker" onClose={onClose} footer={<><p className="booking-picker-value" aria-live="polite">{kind === 'date' ? thaiDate(selectedDate, true) : selectedTime ? `${selectedTime} น.` : 'ยังไม่ได้เลือกเวลา'}</p><div className="booking-modal-actions"><BookingButton secondary onClick={onClose}>ยกเลิก</BookingButton><BookingButton disabled={invalid} onClick={confirm}>{kind === 'date' ? 'ยืนยันวันที่' : 'ยืนยันเวลา'}</BookingButton></div></>}>
    <p className="booking-picker-hint">{kind === 'date' ? 'เลือกวันและเวลาให้ห่างอย่างน้อย 48 ชม.' : `เลือกเวลานัดระหว่าง ${slots[0]}–${lastSlot} น.`}</p>
    {kind === 'date' ? <><div className="booking-calendar-month"><button type="button" aria-label="เดือนก่อนหน้า" onClick={() => moveMonth(-1)}>‹</button><h3 aria-live="polite">{new Intl.DateTimeFormat('th-TH', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T12:00:00Z`))}</h3><button type="button" aria-label="เดือนถัดไป" onClick={() => moveMonth(1)}>›</button></div><div ref={calendar} className="booking-calendar" role="group" aria-label="วันที่นัดหมาย">{['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'].map((d, i) => <span className="weekday" key={i}>{d}</span>)}{Array.from({ length: firstDay }, (_, n) => <span key={`blank-${n}`} />)}{Array.from({ length: dayCount }, (_, n) => { const value = `${month}-${pad(n + 1)}`; const disabled = appointmentTimestamp(value, lastSlot) < now + LEAD_TIME_MS; return <button type="button" key={value} disabled={disabled} aria-label={`${weekdays[(firstDay + n) % 7]} ${thaiDate(value, true)}`} aria-pressed={selectedDate === value} className={selectedDate === value ? 'selected' : ''} onClick={() => setSelectedDate(value)}><span className="booking-calendar-day" aria-hidden="true">{weekdays[(firstDay + n) % 7]}</span>{' '}{n + 1}</button> })}</div></> : <>
      <div className="booking-time-slots" role="group" aria-label="เวลานัดหมาย">{slots.map(slot => <button type="button" key={slot} disabled={!isFree(slot)} aria-pressed={selectedTime === slot} onClick={() => setPickedTime(slot)}><span>{slot}</span>{isFull(slot) ? <small className="is-full">เต็ม</small> : tooSoon(slot) && <small>ไม่ถึง 48 ชม.</small>}</button>)}</div>
      {slots.some(isFree) ? <p className="booking-slot-note">ถ้านัดไม่ตรงชั่วโมง ให้เลือกเวลาก่อนนัด เช่น นัด 09:30 เลือก 09:00</p> : <p role="alert" className="booking-error-box booking-slot-note">วันนี้ไม่มีเวลาว่างแล้ว กรุณาเลือกวันอื่น</p>}
    </>}
    {invalid && kind === 'date' && <p role="alert" className="booking-error-box">วัน/เวลานัดต้องห่างอย่างน้อย 48 ชั่วโมง</p>}
  </BookingModal>
}

