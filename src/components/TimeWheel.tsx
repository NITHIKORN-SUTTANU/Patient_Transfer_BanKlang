import { useEffect, useId, useRef } from 'react'
import type { KeyboardEvent } from 'react'

const ROW_HEIGHT = 48
const pad = (value: number) => String(value).padStart(2, '0')

export function TimeWheel({ label, value, minimum = 0, maximum, full = [], onChange }: { label: string; value: number; minimum?: number; maximum: number; /** Values shown as เต็ม. */ full?: number[]; onChange: (value: number) => void }) {
  const id = useId()
  const wheel = useRef<HTMLDivElement>(null)
  const initial = useRef(value)
  const rowHeight = useRef(ROW_HEIGHT)
  const digits = useRef({ text: '', at: 0 })
  useEffect(() => {
    const element = wheel.current!
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.deltaY === 0 || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
      event.preventDefault()
      const direction = Math.sign(event.deltaY)
      const current = Math.round(element.scrollTop / rowHeight.current)
      const next = Math.max(minimum, Math.min(maximum - 1, minimum + current + direction))
      element.scrollTo({ top: (next - minimum) * rowHeight.current, behavior: 'instant' })
      onChange(next)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [minimum, maximum, onChange])
  // The containing dialog opens in its layout effect, before this effect runs.
  useEffect(() => { if (wheel.current) wheel.current.scrollTop = (initial.current - minimum) * ROW_HEIGHT }, [minimum])
  useEffect(() => {
    const element = wheel.current
    if (!element) return
    const current = minimum + Math.round(element.scrollTop / rowHeight.current)
    if (current !== value) {
      element.scrollTo({ top: (value - minimum) * rowHeight.current, behavior: 'instant' })
    }
  }, [minimum, value])
  useEffect(() => {
    const element = wheel.current!
    const text = element.querySelector<HTMLElement>('[aria-selected=true] span')!
    const measure = () => {
      if (text.parentElement?.getAttribute('aria-selected') !== 'true') return
      const next = Math.max(ROW_HEIGHT, Math.ceil(text.getBoundingClientRect().height) + 8)
      if (next === rowHeight.current) return
      rowHeight.current = next
      element.parentElement!.style.setProperty('--time-row-height', `${next}px`)
      element.scrollTop = (value - minimum) * next
    }
    const observer = new ResizeObserver(measure)
    observer.observe(text)
    measure()
    return () => observer.disconnect()
  }, [minimum, value])
  function select(next: number) {
    const bounded = Math.max(minimum, Math.min(maximum - 1, next))
    wheel.current?.focus({ preventScroll: true })
    wheel.current?.scrollTo({ top: (bounded - minimum) * rowHeight.current, behavior: 'instant' })
    onChange(bounded)
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const keys: Record<string, number> = { ArrowUp: value - 1, ArrowDown: value + 1, Home: minimum, End: maximum - 1, PageUp: value - 5, PageDown: value + 5 }
    const next = keys[event.key]
    if (next !== undefined) { event.preventDefault(); digits.current.text = ''; select(next); return }
    if (/^\d$/.test(event.key)) {
      event.preventDefault()
      const now = event.timeStamp
      const entered = now - digits.current.at < 750 ? digits.current.text + event.key : event.key
      const text = entered.length <= 2 && Number(entered) < maximum ? entered : event.key
      digits.current = { text, at: now }
      select(Number(text))
    }
  }
  return <div className="booking-time-field"><span id={`${id}-label`} className="booking-time-label">{label}</span><div className="booking-time-wheel-frame"><span className="booking-time-selection" aria-hidden="true" /><div ref={wheel} className="booking-time-wheel" role="listbox" tabIndex={0} aria-labelledby={`${id}-label`} aria-orientation="vertical" aria-activedescendant={`${id}-${value}`} onKeyDown={onKeyDown} onScroll={event => {
    const nearest = Math.max(minimum, Math.min(maximum - 1, minimum + Math.round(event.currentTarget.scrollTop / rowHeight.current)))
    if (nearest !== value) onChange(nearest)
  }}>{Array.from({ length: maximum - minimum }, (_, index) => {
    const option = minimum + index
    return <div id={`${id}-${option}`} key={option} role="option" aria-selected={option === value} className={`booking-time-option${full.includes(option) ? ' is-full' : ''}`} onClick={() => select(option)}><span>{pad(option)}</span>{full.includes(option) && <small>เต็ม</small>}</div>
  })}</div></div></div>
}
