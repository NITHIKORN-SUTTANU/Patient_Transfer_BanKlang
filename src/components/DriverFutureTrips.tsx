import { useState, type ReactNode } from 'react'
import type { Booking } from '../data/seed'
import { bangkokDate } from '../services/booking'
import { dispatchDay } from '../services/dispatch'

const thai = (at: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', ...options }).format(new Date(at))

/** งานวันอื่น grouped by travel day, each day in appointment order like today's list, with a filter of the days that have trips. */
export function DriverFutureTrips({ trips, now, hasMore, card }: { trips: Booking[]; now: number; hasMore: boolean; card: (trip: Booking) => ReactNode }) {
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
  return <>
    {days.length > 1 && <div className="driver-day-filter" role="group" aria-label="เลือกวันที่ต้องการดู">
      <button type="button" className="driver-day-chip" aria-pressed={!active} onClick={() => setChosen(null)}>ทุกวัน {!hasMore && badge(trips.length)}</button>
      {days.map(({ day, away, at, trips: list, counted }) => <button key={day} type="button" className="driver-day-chip" aria-pressed={active === day} onClick={() => setChosen(day)}>
        {away === 1 ? 'พรุ่งนี้' : thai(at, { weekday: 'short', day: 'numeric', month: 'short' })} {counted && badge(list.length)}
      </button>)}
    </div>}
    {days.filter(({ day }) => !active || day === active).map(({ day, away, at, trips: list, counted }) => {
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
  </>
}
