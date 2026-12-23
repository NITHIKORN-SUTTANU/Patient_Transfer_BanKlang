import { useState, type ReactNode } from 'react'
import type { Booking } from '../data/seed'
import { bangkokDate } from '../services/booking'
import { BookingButton } from './BookingUI'
import { DatePickerModal } from './DatePicker'
import { ServiceSymbol } from './ServiceSymbol'
import { dispatchDay } from '../services/dispatch'

const thai = (at: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', ...options }).format(new Date(at))

const chipDays = 3, pageDays = 7

/** งานวันอื่น grouped by travel day, each day in appointment order like today's list, with a filter of the days that
 * have trips: buttons for the nearest days, a calendar when there are more. ทุกวัน shows a week of trip days at a time. */
export function DriverFutureTrips({ trips, now, more, card }: { trips: Booking[]; now: number; /** Set while the server has trips that are not loaded yet. */ more: { busy: boolean; load: () => void } | null; card: (trip: Booking) => ReactNode }) {
  const hasMore = !!more
  const [picking, setPicking] = useState(false)
  const [shown, setShown] = useState(pageDays)
  const [chosen, setChosen] = useState<string | null>(null)
  const byDay = new Map<string, Booking[]>()
  for (const trip of trips) {
    const day = bangkokDate(Date.parse(trip.schedule!.departureAt))
    byDay.set(day, [...byDay.get(day) ?? [], trip])
  }
  const today = Date.parse(bangkokDate(now))
  const days = [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([day, list], index, all) => {
    const away = Math.round((Date.parse(day) - today) / 86400000)
    return { day, away, at: list[0].schedule!.departureAt, trips: list.sort((a, b) => Date.parse(a.appointmentAt) - Date.parse(b.appointmentAt)),
      // The last loaded day may continue on the next page, so its count waits until everything is loaded.
      counted: !hasMore || index < all.length - 1 }
  })
  // A chosen day whose trips are gone (reassigned or cancelled) falls back to every day.
  const active = days.some(({ day }) => day === chosen) ? chosen : null
  const badge = (count: number) => <span className="driver-day-chip-count">{count}<span className="sr-only"> งาน</span></span>
  const dayName = (away: number, at: string) => away === 1 ? 'พรุ่งนี้' : thai(at, { weekday: 'short', day: 'numeric', month: 'short' })
  const chip = (item: typeof days[number]) => <>{dayName(item.away, item.at)} {item.counted && badge(item.trips.length)}</>
  const later = days.slice(chipDays).find(({ day }) => day === active)
  const visible = active ? days.filter(({ day }) => day === active) : days.slice(0, shown)
  const load = () => { setShown(days.length + pageDays); more?.load() }
  if (!days.length) return <><p>ไม่มีงานที่ได้รับมอบหมายในวันถัดไป</p>{more && <BookingButton secondary disabled={more.busy} onClick={load}>โหลดงานวันอื่นเพิ่มเติม</BookingButton>}</>
  return <>
    {days.length > 1 && <div className="driver-day-filter" role="group" aria-label="เลือกวันที่ต้องการดู">
      <button type="button" className="driver-day-chip" aria-pressed={!active} onClick={() => setChosen(null)}>ทุกวัน {!hasMore && badge(trips.length)}</button>
      {days.slice(0, chipDays).map(item => <button key={item.day} type="button" className="driver-day-chip" aria-pressed={active === item.day} onClick={() => setChosen(item.day)}>{chip(item)}</button>)}
      {days.length > chipDays && <button type="button" className="driver-day-chip" aria-haspopup="dialog" aria-pressed={!!later} onClick={() => setPicking(true)}><ServiceSymbol kind="calendar" />{later ? chip(later) : 'เลือกวันที่'}</button>}
    </div>}
    {picking && <DatePickerModal title="เลือกวันที่มีงาน" value={active ?? ''} initial={days[0].day} min={days[0].day} max={days[days.length - 1].day} onClose={() => setPicking(false)} onPick={day => { setChosen(day); setPicking(false) }}
      day={value => { const item = days.find(({ day }) => day === value); return item ? { note: item.counted ? `${item.trips.length} งาน` : 'มีงาน' } : { disabled: true } }}>
      {more && <><p className="booking-picker-hint">แสดงเฉพาะวันที่โหลดแล้ว</p><BookingButton secondary disabled={more.busy} onClick={load}>โหลดงานวันอื่นเพิ่มเติม</BookingButton></>}
    </DatePickerModal>}
    {visible.map(({ day, away, at, trips: list, counted }) => {
      const [weekday, date] = dispatchDay(at).split('ที่ ')
      return <section key={day} className="driver-day" aria-labelledby={`driver-day-${day}`}>
        <div className="driver-day-heading">
          <span className="driver-day-tile" aria-hidden="true"><strong>{thai(at, { day: 'numeric' })}</strong>{thai(at, { month: 'short' })}</span>
          <div><h3 id={`driver-day-${day}`}>{weekday}<span className="sr-only">ที่ {date}</span></h3>
            <p>{away === 1 ? <strong>พรุ่งนี้</strong> : `อีก ${away} วัน`}{counted && ` · ${list.length} งาน`}</p></div>
        </div>
        <div className="driver-grid">{list.map(card)}</div>
      </section>
    })}
    {!active && days.length > shown ? <BookingButton secondary className="driver-day-more" onClick={() => setShown(shown + pageDays)}>ดูวันถัดไปเพิ่มเติม (อีก {days.length - shown}{hasMore && '+'} วัน)</BookingButton>
      : more && <BookingButton secondary className="driver-day-more" disabled={more.busy} onClick={load}>โหลดงานวันอื่นเพิ่มเติม</BookingButton>}
  </>
}
