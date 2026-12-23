import { useState } from 'react'
import type { BookingDetails } from '../services/booking'
import { PickupMap } from './LocationMap'
import { staffWording } from '../services/bookingWording'

export function DispatcherPickupMap({ pickup, direction }: { pickup: BookingDetails['pickup'] | undefined; direction?: unknown }) {
  const words = staffWording(direction)
  const [open, setOpen] = useState(false)
  const latitude = pickup?.latitude
  const longitude = pickup?.longitude
  if (latitude === undefined || longitude === undefined || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    return <p className="dispatch-small">ไม่มีหมุดแผนที่ · เวลาเดินทางโดยประมาณจากหมู่บ้านที่เลือก</p>
  }
  const params = new URLSearchParams({ api: '1', query: `${latitude},${longitude}` })
  return <details className="dispatch-pickup-map" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{words.placeMap}</summary>
    {open && <>
      <PickupMap value={pickup ?? null} locationName={words.place} />
      <a className="dispatch-details-link" href={`https://www.google.com/maps/search/?${params}`} target="_blank" rel="noopener noreferrer">{words.placeOpen}</a>
      <p className="dispatch-small">{words.placeNote}</p>
    </>}
  </details>
}
