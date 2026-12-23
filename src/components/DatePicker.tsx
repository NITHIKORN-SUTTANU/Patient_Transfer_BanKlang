import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { bangkokDate, dayOffLabel } from '../services/booking'
import { BookingButton, BookingModal } from './BookingUI'
import { ServiceSymbol } from './ServiceSymbol'

// The one calendar used by every role. Dates are YYYY-MM-DD and months YYYY-MM, both Thai time.
const pad = (value: number) => String(value).padStart(2, '0')
const weekdays = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.']
const monthName = (month: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('th-TH', { timeZone: 'UTC', ...options }).format(new Date(`${month}-01T12:00:00Z`))
const monthLabel = (month: string) => monthName(month, { month: 'long', year: 'numeric' })
const shiftMonth = (month: string, by: number) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + by, 1)).toISOString().slice(0, 7)

export type CalendarDay = { selected?: boolean; disabled?: boolean; className?: string; /** Small text under the number, such as 2 งาน. */ note?: string; /** Short coloured marks under the note. */ marks?: { text: string; tone: string }[] }

/** The month on show with its days; the heading opens the month and year choice for far dates. */
export function Calendar({ initial, min = '', max = '9999-12-31', label, dayLabel = value => dayOffLabel(value), day, onPick }: { initial: string; min?: string; max?: string; label: string; dayLabel?: (value: string) => string; day: (value: string) => CalendarDay; onPick: (value: string) => void }) {
  const [month, setMonth] = useState(initial.slice(0, 7))
  // Follow a day chosen elsewhere; browsing months in between is kept.
  const [shown, setShown] = useState(initial)
  if (shown !== initial) { setShown(initial); setMonth(initial.slice(0, 7)) }
  const [choosing, setChoosing] = useState(false)
  const grid = useRef<HTMLDivElement>(null)
  const today = bangkokDate()
  const [year, number] = month.split('-').map(Number)
  const firstDay = new Date(Date.UTC(year, number - 1, 1)).getUTCDay()
  const dayCount = new Date(Date.UTC(year, number, 0)).getUTCDate()
  useEffect(() => { grid.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' }) }, [month, choosing])
  function moveFocus(event: KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]
    const from = Number((event.target as HTMLElement).dataset.day)
    if (!step || !from) return
    event.preventDefault()
    for (let next = from + step; next >= 1 && next <= dayCount; next += step) {
      const button = grid.current?.querySelector<HTMLButtonElement>(`[data-day="${next}"]:not(:disabled)`)
      if (button) { button.focus(); return }
    }
  }
  return <>
    <div className="booking-calendar-month">
      {!choosing && <button type="button" aria-label="เดือนก่อนหน้า" disabled={month <= min.slice(0, 7)} onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>}
      <h3 aria-live="polite"><button type="button" className="date-picker-heading" title="เลือกเดือนและปี" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>{monthLabel(month)}<span aria-hidden="true">{choosing ? '▴' : '▾'}</span></button></h3>
      {!choosing && <button type="button" aria-label="เดือนถัดไป" disabled={month >= max.slice(0, 7)} onClick={() => setMonth(shiftMonth(month, 1))}>›</button>}
    </div>
    {choosing ? <MonthGrid value={month} min={min} max={max} onPick={next => { setMonth(next); setChoosing(false) }} /> :
      <div ref={grid} className="booking-calendar" role="group" aria-label={label} onKeyDown={moveFocus}>
        {weekdays.map(name => <span className="weekday" key={name}>{name.replace('.', '')}</span>)}
        {Array.from({ length: firstDay }, (_, n) => <span key={`blank-${n}`} />)}
        {Array.from({ length: dayCount }, (_, n) => {
          const value = `${month}-${pad(n + 1)}`, { selected = false, disabled, className = '', note, marks } = day(value)
          // The full date is the button's own text, partly for screen readers only, so what is seen and heard cannot differ.
          const [before, ...after] = dayLabel(value).split(` ${n + 1} `)
          return <button type="button" key={value} data-day={n + 1} disabled={disabled || value < min || value > max} aria-pressed={selected} aria-current={value === today ? 'date' : undefined}
            className={`${selected ? 'selected' : ''} ${className}`.trim()} onClick={() => onPick(value)}>
            <span className="booking-calendar-day" aria-hidden="true">{weekdays[(firstDay + n) % 7]}</span><span className="sr-only">{before} </span>{n + 1}<span className="sr-only"> {after.join(` ${n + 1} `)} </span>{note && <small>{note}</small>}{marks?.map(mark => <small key={mark.tone} className={`is-${mark.tone}`}> {mark.text}</small>)}</button>
        })}
      </div>}
  </>
}

function MonthGrid({ value, min = '', max = '9999-12', onPick }: { value: string; min?: string; max?: string; onPick: (month: string) => void }) {
  const [year, setYear] = useState(Number(value.slice(0, 4)))
  const thisMonth = bangkokDate().slice(0, 7)
  return <>
    <div className="booking-calendar-month">
      <button type="button" aria-label="ปีก่อนหน้า" disabled={String(year) <= min.slice(0, 4)} onClick={() => setYear(year - 1)}>‹</button>
      <p className="date-picker-year" aria-live="polite">พ.ศ. {year + 543}</p>
      <button type="button" aria-label="ปีถัดไป" disabled={String(year) >= max.slice(0, 4)} onClick={() => setYear(year + 1)}>›</button>
    </div>
    <div className="date-picker-months" role="group" aria-label="เดือน">{Array.from({ length: 12 }, (_, n) => {
      const month = `${year}-${pad(n + 1)}`
      return <button type="button" key={month} disabled={month < min.slice(0, 7) || month > max.slice(0, 7)} aria-pressed={month === value} aria-current={month === thisMonth ? 'date' : undefined} onClick={() => onPick(month)}>{monthName(month, { month: 'short' })}<span className="sr-only"> {year + 543}</span></button>
    })}</div>
  </>
}

/** One date in a pop-up. A tap chooses it and closes. */
export function DatePickerModal({ title, value, initial, min, max, day, children, onPick, onClose }: { title: string; value: string; initial?: string; min?: string; max?: string; day?: (value: string) => CalendarDay; children?: ReactNode; onPick: (value: string) => void; onClose: () => void }) {
  const today = bangkokDate()
  return <BookingModal title={title} className="booking-appointment-picker" onClose={onClose} footer={<div className="booking-modal-actions"><BookingButton secondary onClick={onClose}>ยกเลิก</BookingButton>{!day && <BookingButton secondary onClick={() => onPick(today)}>วันนี้</BookingButton>}</div>}>
    <Calendar initial={value || initial || today} min={min} max={max} label={title} day={date => ({ ...day?.(date), selected: date === value })} onPick={onPick} />
    {children}
  </BookingModal>
}

/** A form field that opens the calendar, or the month choice with `kind="month"`. Styled like TimeField. */
export function DateField({ kind = 'date', label, value, min, max, onChange, required = false, disabled = false, variant = 'booking' }: { kind?: 'date' | 'month'; label: string; value: string; min?: string; max?: string; onChange: (value: string) => void; required?: boolean; disabled?: boolean; variant?: 'admin' | 'booking' }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  const pick = (next: string) => { onChange(next); close() }
  return <div className={variant === 'admin' ? 'admin-field admin-time-field' : 'booking-field'}>
    <span id={`${id}-label`}>{label}</span>
    <span className="time-field-control">
      <button type="button" className={`date-field-trigger ${variant === 'admin' ? 'admin-time-trigger' : 'booking-input-trigger'}`} disabled={disabled} aria-labelledby={`${id}-label ${id}-value`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <ServiceSymbol kind="calendar" /><span id={`${id}-value`}>{!value ? kind === 'date' ? 'เลือกวันที่' : 'เลือกเดือน' : kind === 'date' ? dayOffLabel(value) : monthLabel(value)}</span><span aria-hidden="true">›</span>
      </button>
      {required && <input className="time-field-required" tabIndex={-1} aria-hidden="true" required value={value} onChange={() => undefined} onFocus={() => setOpen(true)} />}
    </span>
    {open && (kind === 'date' ? <DatePickerModal title={label} value={value} min={min} max={max} onPick={pick} onClose={close} /> :
      <BookingModal title={label} className="booking-appointment-picker" onClose={close} footer={<div className="booking-modal-actions"><BookingButton secondary onClick={close}>ยกเลิก</BookingButton></div>}><MonthGrid value={value || bangkokDate().slice(0, 7)} min={min} max={max} onPick={pick} /></BookingModal>)}
  </div>
}
