import { useState } from 'react'
import { bangkokDate } from '../services/booking'
import { dispatchDate } from '../services/dispatch'
import { DatePickerModal } from './DatePicker'
import { ServiceSymbol } from './ServiceSymbol'

/**
 * Shared dispatcher date filter: a button that opens the calendar, shows the chosen
 * Thai date and clears back to the caller's "no date" state.
 */
export function DateFilterButton({ value, onChange, label, placeholder, className = '' }: { value: string; onChange: (value: string) => void; label: string; placeholder: string; className?: string }) {
  const [open, setOpen] = useState(false)
  const text = value ? `${dispatchDate(value)}${value === bangkokDate() ? ' (วันนี้)' : ''}` : placeholder
  return <div className={`dispatch-date-picker ${value ? 'has-value' : ''} ${className}`.trim()}>
    <button type="button" className="dispatch-date-filter" aria-haspopup="dialog" aria-label={`${label} ${text}`} title={value ? 'เปลี่ยนวันที่' : placeholder} onClick={() => setOpen(true)}>
      <ServiceSymbol kind="calendar" />
      <span className="dispatch-date-filter-text">{text}</span>
      {!value && <span className="dispatch-date-caret" aria-hidden="true">▾</span>}
    </button>
    {value && <button type="button" className="dispatch-date-clear" aria-label="ล้างวันที่ที่เลือก" title="ล้างวันที่" onClick={() => onChange('')}>×</button>}
    {open && <DatePickerModal title={label} value={value} onPick={next => { onChange(next); setOpen(false) }} onClose={() => setOpen(false)} />}
  </div>
}
