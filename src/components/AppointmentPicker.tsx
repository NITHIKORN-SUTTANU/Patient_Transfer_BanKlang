import { Loading } from './Loading'
import type { TripDirection } from '../domain/direction'
import { hourlySlots, MAX_ADVANCE_DAYS } from '../domain/appointmentHours'
import { useServiceHours } from '../services/municipality'
import { useEffect, useState } from 'react'
import { appointmentTimestamp, bangkokDate, dayOffLabel, lastBookingDate, LEAD_TIME_MS, meetsLeadTime, thaiDate, TOO_FAR_MESSAGE } from '../services/booking'
import { Calendar } from './DatePicker'
import { BookingButton, BookingModal } from './BookingUI'
import { bookingWording } from '../services/bookingWording'

export function AppointmentPicker({ kind, date, time, direction, fullHours = [], checkingHours = false, onConfirm, onClose }: { kind: 'date' | 'time'; /** FR-058: a trip home picks the collection time, not an appointment. */ direction?: TripDirection; date: string; time: string; /** FR-057: hours of `date` with no place left. */ fullHours?: number[]; /** The full hours of `date` are still on their way. */ checkingHours?: boolean; onConfirm: (value: string) => void; onClose: () => void }) {
  const words = bookingWording(direction)
  const hours = useServiceHours()
  const slots = hourlySlots(hours), lastSlot = slots[slots.length - 1]
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer) }, [])
  const minimum = firstAppointmentDate(now), maximum = lastBookingDate(now)
  const [selectedDate, setSelectedDate] = useState(date || minimum)
  const isFull = (slot: string) => fullHours.includes(Number(slot.slice(0, 2)))
  const tooSoon = (slot: string) => !!date && !meetsLeadTime(date, slot, now)
  const isFree = (slot: string) => !isFull(slot) && !tooSoon(slot)
  const [pickedTime, setPickedTime] = useState(time)
  const selectedTime = slots.includes(pickedTime) && isFree(pickedTime) ? pickedTime : ''
  const invalid = kind === 'date'
    ? selectedDate < minimum || selectedDate > maximum || (!!time && !meetsLeadTime(selectedDate, time, now))
    : !selectedTime
  function firstAppointmentDate(timestamp: number) {
    const cutoff = timestamp + LEAD_TIME_MS
    const day = bangkokDate(cutoff)
    return appointmentTimestamp(day, lastSlot) >= cutoff ? day : bangkokDate(cutoff + 24 * 60 * 60 * 1000)
  }
  function confirm() {
    if (invalid) return
    onConfirm(kind === 'date' ? selectedDate : selectedTime)
  }
  return <BookingModal title={kind === 'date' ? words.pickDate : words.pickTime} className="booking-appointment-picker" onClose={onClose} footer={<><p className="booking-picker-value" aria-live="polite">{kind === 'date' ? thaiDate(selectedDate, true) : selectedTime ? `${selectedTime} น.` : 'ยังไม่ได้เลือกเวลา'}</p><div className="booking-modal-actions"><BookingButton secondary onClick={onClose}>ยกเลิก</BookingButton><BookingButton disabled={invalid} onClick={confirm}>{kind === 'date' ? 'ยืนยันวันที่' : 'ยืนยันเวลา'}</BookingButton></div></>}>
    <p className="booking-picker-hint">{kind === 'date' ? `จองล่วงหน้าอย่างน้อย 48 ชม. และไม่เกิน ${MAX_ADVANCE_DAYS} วัน` : `${words.timeRange} ${slots[0]}–${lastSlot} น.`}</p>
    {kind === 'date' ? <Calendar initial={date || minimum} min={minimum} max={maximum} label={direction === 'TO_HOME' ? words.date : 'วันที่นัดหมาย'} dayLabel={value => dayOffLabel(value, true)} day={value => ({ selected: selectedDate === value })} onPick={setSelectedDate} /> : <>
      {checkingHours && <Loading>กำลังตรวจสอบเวลาที่ว่าง…</Loading>}
      <div className="booking-time-slots" role="group" aria-label={words.time}>{slots.map(slot => <button type="button" key={slot} disabled={!isFree(slot)} aria-pressed={selectedTime === slot} onClick={() => setPickedTime(slot)}><span>{slot}</span>{isFull(slot) ? <small className="is-full">เต็ม</small> : tooSoon(slot) && <small>ไม่ถึง 48 ชม.</small>}</button>)}</div>
      {slots.some(isFree) ? direction !== 'TO_HOME' && <p className="booking-slot-note">ถ้านัดไม่ตรงชั่วโมง ให้เลือกเวลาก่อนนัด เช่น นัด 09:30 เลือก 09:00</p> : <p role="alert" className="booking-error-box booking-slot-note">วันนี้ไม่มีเวลาว่างแล้ว กรุณาเลือกวันอื่น</p>}
    </>}
    {invalid && kind === 'date' && <p role="alert" className="booking-error-box">{selectedDate > maximum ? TOO_FAR_MESSAGE : words.leadTime}</p>}
  </BookingModal>
}

