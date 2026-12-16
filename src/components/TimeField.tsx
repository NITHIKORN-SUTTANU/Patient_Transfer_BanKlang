import { useId, useState } from 'react'
import { BookingButton, BookingModal } from './BookingUI'
import { TimeWheel } from './TimeWheel'

const pad = (value: number) => String(value).padStart(2, '0')

// A 24-hour time choice (HH:MM) using the same hour/minute wheels as the citizen booking,
// so staff never see the browser's AM/PM time input.
export function TimeField({ label, value, onChange, required = false }: { label: string; value: string; onChange: (value: string) => void; required?: boolean }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  return <div className="admin-field admin-time-field">
    <span id={`${id}-label`}>{label}</span>
    <span className="admin-time-control">
      <button type="button" className="admin-time-trigger" aria-labelledby={`${id}-label ${id}-value`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span id={`${id}-value`}>{value ? `${value} น.` : '◷ เลือกชั่วโมงและนาที'}</span><span aria-hidden="true">›</span>
      </button>
      {required && <input className="admin-time-required" tabIndex={-1} aria-hidden="true" required value={value} onChange={() => undefined} onFocus={() => setOpen(true)} />}
    </span>
    {open && <TimePicker title={label} value={value} onClose={() => setOpen(false)} onConfirm={next => { onChange(next); setOpen(false) }} />}
  </div>
}

function TimePicker({ title, value, onClose, onConfirm }: { title: string; value: string; onClose: () => void; onConfirm: (value: string) => void }) {
  const initial = /^\d{2}:\d{2}$/.test(value) ? value : '08:00'
  const [hour, setHour] = useState(Number(initial.slice(0, 2)))
  const [minute, setMinute] = useState(Number(initial.slice(3)))
  const selected = `${pad(hour)}:${pad(minute)}`
  return <BookingModal title={title} className="admin-time-modal" onClose={onClose} footer={<><p className="booking-picker-value" aria-live="polite">{selected} น.</p><div className="booking-modal-actions"><BookingButton secondary onClick={onClose}>ยกเลิก</BookingButton><BookingButton onClick={() => onConfirm(selected)}>ยืนยันเวลา</BookingButton></div></>}>
    <p className="booking-picker-hint">เวลาไทย แบบ 24 ชั่วโมง</p>
    <div className="booking-time-fields"><TimeWheel label="ชั่วโมง" value={hour} maximum={24} onChange={setHour} /><span aria-hidden="true">:</span><TimeWheel label="นาที" value={minute} maximum={60} onChange={setMinute} /></div>
  </BookingModal>
}
