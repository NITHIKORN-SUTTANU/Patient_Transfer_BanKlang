import { Busy } from './Loading'
import { useState } from 'react'
import { AdminField } from './AdminForms'
import { Calendar } from './DatePicker'
import { BookingButton, BookingModal } from './BookingUI'
import { dayOffLabel } from '../services/booking'

// FR-055 days off: the citizen booking calendar, but several dates can be tapped (tap again to
// unselect). Only today to the end of the 60-day horizon can be chosen; existing days off are shown.
export function DayOffPicker({ today, last, existing, busy, error, onClose, onConfirm }: {
  today: string; last: string; existing: string[]; busy: boolean; error: string; onClose: () => void; onConfirm: (dates: string[], reason: string) => void;
}) {
  const [selected, setSelected] = useState<string[]>([])
  const [reason, setReason] = useState('')
  const toggle = (day: string) => setSelected(current => current.includes(day) ? current.filter(value => value !== day) : [...current, day].sort())
  const ready = selected.length > 0 && !!reason.trim() && !busy
  return <BookingModal title="เลือกวันหยุด" className="booking-appointment-picker admin-day-off-modal" onClose={() => { if (!busy) onClose() }} footer={<>
    <p className="booking-picker-value" aria-live="polite">{selected.length ? `เลือกแล้ว ${selected.length} วัน` : 'ยังไม่ได้เลือกวัน'}</p>
    <div className="booking-modal-actions"><BookingButton secondary disabled={busy} onClick={onClose}>ยกเลิก</BookingButton><BookingButton disabled={!ready} onClick={() => onConfirm(selected, reason.trim())}>{busy ? <Busy>กำลังบันทึก…</Busy> : 'บันทึกวันหยุด'}</BookingButton></div>
  </>}>
    <p className="booking-picker-hint">แตะได้หลายวัน แตะซ้ำเพื่อยกเลิก เลือกได้ถึง {dayOffLabel(last)}</p>
    <Calendar initial={today} min={today} max={last} label="วันหยุด" onPick={toggle} dayLabel={value => `${dayOffLabel(value)}${existing.includes(value) ? ' (เป็นวันหยุดแล้ว)' : ''}`}
      day={value => ({ selected: selected.includes(value), disabled: existing.includes(value), className: existing.includes(value) ? 'is-off' : '' })} />
    <AdminField label="เหตุผล" need="required"><input maxLength={1000} placeholder="เช่น ลาพักร้อน / ลาป่วย" value={reason} onChange={event => setReason(event.target.value)} /></AdminField>
    {error && <p role="alert" className="admin-error">{error}</p>}
  </BookingModal>
}
