import { useState } from 'react'
import { bangkokDateFromMs } from '../domain/capacity'
import { dispatchDate } from '../services/dispatch'
import { ServiceSymbol } from './ServiceSymbol'

function openPicker(input: HTMLInputElement) {
  try {
    input.showPicker()
  } catch {
    // Browsers without showPicker still let the focused field accept typed dates.
  }
}

/**
 * Shared dispatcher date filter: a calendar button that opens the native picker,
 * shows the chosen Thai date as a chip and clears back to the caller's "no date" state.
 */
export function DateFilterButton({
  value,
  onChange,
  label,
  placeholder,
  className = '',
}: {
  value: string
  onChange: (value: string) => void
  label: string
  placeholder: string
  className?: string
}) {
  const [today] = useState(() => bangkokDateFromMs(Date.now()))
  return (
    <div className={`dispatch-date-picker ${value ? 'has-value' : ''} ${className}`.trim()}>
      <label className="dispatch-date-filter" title={value ? 'เปลี่ยนวันที่' : placeholder}>
        <ServiceSymbol kind="calendar" />
        <span className="dispatch-date-filter-text">{value ? `${dispatchDate(value)}${value === today ? ' (วันนี้)' : ''}` : placeholder}</span>
        {!value && <span className="dispatch-date-caret" aria-hidden="true">▾</span>}
        <input
          type="date"
          aria-label={label}
          value={value}
          onClick={e => openPicker(e.currentTarget)}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              openPicker(e.currentTarget)
            }
          }}
          onChange={e => onChange(e.target.value)}
        />
      </label>
      {value && (
        <button type="button" className="dispatch-date-clear" aria-label="ล้างวันที่ที่เลือก" title="ล้างวันที่" onClick={() => onChange('')}>
          ×
        </button>
      )}
    </div>
  )
}
