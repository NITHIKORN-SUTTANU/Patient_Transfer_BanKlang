import { useState } from 'react'
import { AdminField } from './AdminForms'
import { BookingButton, BookingModal } from './BookingUI'
import { dayOffLabel } from '../services/booking'

const pad = (n: number) => String(n).padStart(2, '0')

// FR-055 days off: the citizen booking calendar, but several dates can be tapped (tap again to
// unselect). Only today to the end of the 60-day horizon can be chosen; existing days off are shown.
export function DayOffPicker({ today, last, existing, busy, error, onClose, onConfirm }: {
  today: string; last: string; existing: string[]; busy: boolean; error: string; onClose: () => void; onConfirm: (dates: string[], reason: string) => void;
}) {
  const [month, setMonth] = useState(today.slice(0, 7))
  const [selected, setSelected] = useState<string[]>([])
  const [reason, setReason] = useState('')
  const [year, monthNumber] = month.split('-').map(Number)
  const dayCount = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  const firstDay = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay()
  function moveMonth(delta: number) {
    const d = new Date(Date.UTC(year, monthNumber - 1 + delta, 1))
    setMonth(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`)
  }
  const toggle = (day: string) => setSelected(current => current.includes(day) ? current.filter(value => value !== day) : [...current, day].sort())
  const ready = selected.length > 0 && !!reason.trim() && !busy
  return <BookingModal title="เลือกวันหยุด" className="admin-day-off-modal" onClose={() => { if (!busy) onClose() }} footer={<>
    <p className="booking-picker-value" aria-live="polite">{selected.length ? `เลือกแล้ว ${selected.length} วัน` : 'ยังไม่ได้เลือกวัน'}</p>
    <div className="booking-modal-actions"><BookingButton secondary disabled={busy} onClick={onClose}>ยกเลิก</BookingButton><BookingButton disabled={!ready} onClick={() => onConfirm(selected, reason.trim())}>{busy ? 'กำลังบันทึก…' : 'บันทึกวันหยุด'}</BookingButton></div>
  </>}>
    <p className="booking-picker-hint">แตะได้หลายวัน แตะซ้ำเพื่อยกเลิก เลือกได้ถึง {dayOffLabel(last)}</p>
    <div className="booking-calendar-month">
      <button type="button" aria-label="เดือนก่อนหน้า" disabled={month <= today.slice(0, 7)} onClick={() => moveMonth(-1)}>‹</button>
      <h3 aria-live="polite">{new Intl.DateTimeFormat('th-TH', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T12:00:00Z`))}</h3>
      <button type="button" aria-label="เดือนถัดไป" disabled={month >= last.slice(0, 7)} onClick={() => moveMonth(1)}>›</button>
    </div>
    <div className="booking-calendar admin-day-off-calendar" role="group" aria-label="วันหยุด">
      {['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'].map((d, i) => <span className="weekday" key={i}>{d}</span>)}
      {Array.from({ length: firstDay }, (_, n) => <span key={`blank-${n}`} />)}
      {Array.from({ length: dayCount }, (_, n) => {
        const value = `${month}-${pad(n + 1)}`
        const off = existing.includes(value), chosen = selected.includes(value)
        return <button type="button" key={value} disabled={off || value < today || value > last} aria-pressed={chosen} className={chosen ? 'selected' : off ? 'is-off' : ''}
          aria-label={`${dayOffLabel(value)}${off ? ' (เป็นวันหยุดแล้ว)' : ''}`} onClick={() => toggle(value)}>{n + 1}</button>
      })}
    </div>
    <AdminField label="เหตุผล" need="required"><input maxLength={1000} placeholder="เช่น ลาพักร้อน / ลาป่วย" value={reason} onChange={event => setReason(event.target.value)} /></AdminField>
    {error && <p role="alert" className="admin-error">{error}</p>}
  </BookingModal>
}
