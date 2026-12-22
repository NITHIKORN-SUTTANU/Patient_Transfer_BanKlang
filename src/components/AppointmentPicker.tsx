import { clockMinutes, isAppointmentClock } from '../domain/appointmentHours'
import { useServiceHours } from '../services/municipality'
import { TimeWheel } from './TimeWheel'
import { useEffect, useRef, useState } from 'react'
import { appointmentTimestamp, bangkokDate, LEAD_TIME_MS, meetsLeadTime, thaiDate } from '../services/booking'
import { BookingButton, BookingModal } from './BookingUI'

const pad = (n: number) => String(n).padStart(2, '0')
const weekdays = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.']
export function AppointmentPicker({ kind, date, time, fullHours = [], onConfirm, onClose }: { kind: 'date' | 'time'; date: string; time: string; /** FR-057: hours of `date` with no place left. */ fullHours?: number[]; onConfirm: (value: string) => void; onClose: () => void }) {
  const hours = useServiceHours()
  const open = clockMinutes(hours.opensAt), close = clockMinutes(hours.closesAt)
  const openingHour = Math.floor(open / 60), closingHour = Math.floor(close / 60)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer) }, [])
  const minimum = firstAppointmentDate(now)
  const [selectedDate, setSelectedDate] = useState(date || minimum)
  const [month, setMonth] = useState((date || minimum).slice(0, 7))
  const calendar = useRef<HTMLDivElement>(null)
  useEffect(() => { calendar.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' }) }, [month, selectedDate])
  const initialTime = isAppointmentClock(time, hours) ? time : isAppointmentClock('10:30', hours) ? '10:30' : hours.opensAt
  const [pickedHour, setHour] = useState<number | null>(time ? Number(initialTime.slice(0, 2)) : null)
  const allHours = Array.from({ length: closingHour - openingHour + 1 }, (_, index) => openingHour + index)
  const initialHour = Number(initialTime.slice(0, 2))
  const freeHours = allHours.filter(value => !fullHours.includes(value) && (!date || meetsLeadTime(date, `${pad(value)}:${pad(value === closingHour ? close % 60 : 59)}`, now)))
  const nearest = (from: number) => [...freeHours].sort((a, b) => Math.abs(a - from) - Math.abs(b - from) || a - b)
  // Until the citizen turns the wheel, start on the nearest hour that still has a place.
  const hour = pickedHour ?? (fullHours.includes(initialHour) ? nearest(initialHour)[0] ?? initialHour : initialHour)
  const hourFull = kind === 'time' && fullHours.includes(hour)
  const [minute, setMinute] = useState(Number(initialTime.slice(3)))
  // Minutes allowed in the selected hour: from the opening minute in the first hour, up to the closing minute in the last.
  const minuteMin = hour === openingHour ? open % 60 : 0
  const minuteMax = hour === closingHour ? close % 60 + 1 : 60
  const selectedTime = `${pad(hour)}:${pad(Math.min(Math.max(minute, minuteMin), minuteMax - 1))}`
  const invalid = kind === 'date'
    ? selectedDate < minimum || (!!time && !meetsLeadTime(selectedDate, time, now))
    : hourFull || !!date && !meetsLeadTime(date, selectedTime, now)
  const [year, monthNumber] = month.split('-').map(Number)
  const dayCount = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  const firstDay = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay()
  function firstAppointmentDate(timestamp: number) {
    const cutoff = timestamp + LEAD_TIME_MS
    const day = bangkokDate(cutoff)
    return appointmentTimestamp(day, hours.closesAt) >= cutoff ? day : bangkokDate(cutoff + 24 * 60 * 60 * 1000)
  }
  function moveMonth(delta: number) {
    const d = new Date(Date.UTC(year, monthNumber - 1 + delta, 1))
    setMonth(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`)
  }
  function confirm() {
    const currentTime = Date.now()
    const valid = kind === 'date' ? selectedDate >= firstAppointmentDate(currentTime) && (!time || meetsLeadTime(selectedDate, time, currentTime)) : !date || meetsLeadTime(date, selectedTime, currentTime)
    if (!valid || hourFull) { setNow(currentTime); return }
    onConfirm(kind === 'date' ? selectedDate : selectedTime)
  }
  return <BookingModal title={kind === 'date' ? 'เลือกวันนัดหมาย' : 'เลือกเวลานัดหมาย'} className="booking-appointment-picker" onClose={onClose} footer={<><p className="booking-picker-value" aria-live="polite">{kind === 'date' ? thaiDate(selectedDate, true) : `${selectedTime} น.`}</p><div className="booking-modal-actions"><BookingButton secondary onClick={onClose}>ยกเลิก</BookingButton><BookingButton disabled={invalid} onClick={confirm}>{kind === 'date' ? 'ยืนยันวันที่' : 'ยืนยันเวลา'}</BookingButton></div></>}>
    <p className="booking-picker-hint">{kind === 'date' ? 'เลือกวันและเวลาให้ห่างอย่างน้อย 48 ชม.' : `เลือกเวลานัดระหว่าง ${hours.opensAt}–${hours.closesAt} น.`}</p>
    {kind === 'date' ? <><div className="booking-calendar-month"><button type="button" aria-label="เดือนก่อนหน้า" onClick={() => moveMonth(-1)}>‹</button><h3 aria-live="polite">{new Intl.DateTimeFormat('th-TH', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T12:00:00Z`))}</h3><button type="button" aria-label="เดือนถัดไป" onClick={() => moveMonth(1)}>›</button></div><div ref={calendar} className="booking-calendar" role="group" aria-label="วันที่นัดหมาย">{['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'].map((d, i) => <span className="weekday" key={i}>{d}</span>)}{Array.from({ length: firstDay }, (_, n) => <span key={`blank-${n}`} />)}{Array.from({ length: dayCount }, (_, n) => { const value = `${month}-${pad(n + 1)}`; const disabled = appointmentTimestamp(value, hours.closesAt) < now + LEAD_TIME_MS; return <button type="button" key={value} disabled={disabled} aria-label={`${weekdays[(firstDay + n) % 7]} ${thaiDate(value, true)}`} aria-pressed={selectedDate === value} className={selectedDate === value ? 'selected' : ''} onClick={() => setSelectedDate(value)}><span className="booking-calendar-day" aria-hidden="true">{weekdays[(firstDay + n) % 7]}</span>{' '}{n + 1}</button> })}</div></> : <div className="booking-time-fields"><TimeWheel label="ชั่วโมง" value={hour} minimum={openingHour} maximum={closingHour + 1} onChange={value => { setHour(value); if (value === closingHour) setMinute(0) }} full={fullHours} /><span aria-hidden="true">:</span><TimeWheel key={hour === closingHour ? "closing" : hour === openingHour ? "opening" : "minutes"} label="นาที" value={Number(selectedTime.slice(3))} minimum={minuteMin} maximum={minuteMax} onChange={setMinute} /></div>}
    {hourFull && <div role="alert" className="booking-error-box booking-hour-full"><p>{freeHours.length ? `ช่วง ${pad(hour)}:00 น. มีผู้จองเต็มแล้ว เวลาใกล้เคียงที่ยังว่าง` : 'วันนี้มีผู้จองเต็มทุกช่วงเวลาแล้ว กรุณาเลือกวันอื่น'}</p>
      {freeHours.length > 0 && <div className="booking-picker-jump-actions">{nearest(hour).slice(0, 3).sort((a, b) => a - b).map(value => <button type="button" key={value} className="booking-picker-jump-btn" onClick={() => { setHour(value); setMinute(0) }}>{pad(value)}:00 น.</button>)}</div>}</div>}
    {invalid && !hourFull && <p role="alert" className="booking-error-box">{kind === 'date' ? 'วัน/เวลานัดต้องห่างอย่างน้อย 48 ชั่วโมง' : 'เวลานี้ไม่ผ่านเงื่อนไขจองล่วงหน้า 48 ชม.'}</p>}
  </BookingModal>
}

