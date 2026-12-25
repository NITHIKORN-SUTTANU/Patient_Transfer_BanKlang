import { Loading } from './Loading'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMunicipality } from '../services/municipality'
import type { Booking } from '../data/seed'
import {
  bangkokDateFromMs,
  computeBackwardBlockedWindow,
  isNonTerminalBooking,
  normalizeMobilityCode,
} from '../domain/capacity'
import { hasStartedTrip, tripStateLabel } from '../services/dispatcherApi'
import { TripCard, type TripCardActions } from './TripCard'
import { DirectionLabel } from './DirectionLabel'
import { DuplicateTag } from './SameDayBookings'
import { staffWording } from '../services/bookingWording'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import { DateFilterButton } from './DateFilterButton'
import { ServiceSymbol } from './ServiceSymbol'

type PinTone = 'pending' | 'approved' | 'active' | 'completed' | 'closed'

const PIN_HEX: Record<PinTone, string> = {
  pending: '#b45309',
  approved: '#1d4ed8',
  active: '#166534',
  completed: '#64748b',
  closed: '#94a3b8',
}

const LEGEND: { tone: PinTone; label: string }[] = [
  { tone: 'pending', label: 'รอตรวจสอบ' },
  { tone: 'approved', label: 'รอจัดรถ' },
  { tone: 'active', label: 'มอบหมาย / กำลังรับส่ง' },
  { tone: 'completed', label: 'เสร็จสิ้น' },
  { tone: 'closed', label: 'ยกเลิก / ปฏิเสธ' },
]

function pinStatus(b: Booking): { tone: PinTone; hex: string; statusText: string } {
  const tone: PinTone = b.status === 'pending'
    ? 'pending'
    : b.status === 'approved' && !b.schedule
    ? 'approved'
    : b.status === 'in_transit' || b.status === 'approved'
    ? 'active'
    : b.status === 'completed'
    ? 'completed'
    : 'closed'
  return { tone, hex: PIN_HEX[tone], statusText: tripStateLabel(b) }
}

const tripMs = (b: Booking) => Date.parse(b.schedule?.pickupAt || b.appointmentAt)
const mobilityText = (code: 'standard' | 'wheelchair' | 'stretcher') => code === 'stretcher' ? 'เปลนอน' : code === 'wheelchair' ? 'รถเข็น' : 'เดินได้'
const mobilityPin = (code: 'standard' | 'wheelchair' | 'stretcher') => code === 'stretcher' ? 'เปล' : code === 'wheelchair' ? 'เข็น' : 'ทั่วไป'
const mobilitySymbol = (code: 'standard' | 'wheelchair' | 'stretcher') => code === 'stretcher' ? 'bed' : code === 'wheelchair' ? 'wheel' : 'walk'
const shortDate = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`

export function DailyDispatchMapView({
  bookings,
  date,
  onDateChange,
  actions,
  depot = null,
}: {
  bookings: Booking[]
  /** The configured depot from the dispatcher catalog; no marker is drawn without one. */
  depot?: { name: string; latitude: number; longitude: number } | null
  /** The dashboard's shared date, or ALL. */
  date: 'ALL' | string
  onDateChange: (date: 'ALL' | string) => void
  actions: TripCardActions
}) {
  const [todayDate] = useState(() => bangkokDateFromMs(Date.now()))
  const municipality = useMunicipality()
  const initialCenter = useRef<[number, number]>(depot ? [depot.longitude, depot.latitude] : [municipality.mapCenter.longitude, municipality.mapCenter.latitude])

  const activeDates = useMemo(() => {
    const counts = new Map<string, number>()
    for (const b of bookings) {
      const ms = tripMs(b)
      if (!Number.isFinite(ms)) continue
      const d = bangkokDateFromMs(ms)
      counts.set(d, (counts.get(d) ?? 0) + 1)
    }
    return Array.from(counts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, count]) => ({ date, count }))
  }, [bookings])

  const [statusFilter, setStatusFilter] = useState<'all' | 'non_terminal'>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [mapReady, setMapReady] = useState(false)
  const [mapError, setMapError] = useState(false)
  const [mapLoading, setMapLoading] = useState(true)

  const isAllDays = date === 'ALL'
  const effectiveDate = isAllDays ? '' : date
  const isTodayView = effectiveDate === todayDate

  const dateScoped = useMemo(() => bookings.filter(b => {
    const ms = tripMs(b)
    return Number.isFinite(ms) && (isAllDays || bangkokDateFromMs(ms) === effectiveDate)
  }), [bookings, isAllDays, effectiveDate])
  const openCount = dateScoped.filter(isNonTerminalBooking).length

  const dayBookings = useMemo(() => dateScoped
    .filter(b => statusFilter === 'all' || isNonTerminalBooking(b))
    .sort((a, b) => Date.parse(a.appointmentAt) - Date.parse(b.appointmentAt) || a.id.localeCompare(b.id)), [dateScoped, statusFilter])

  const toneCounts = useMemo(() => {
    const counts: Record<PinTone, number> = { pending: 0, approved: 0, active: 0, completed: 0, closed: 0 }
    for (const b of dayBookings) counts[pinStatus(b).tone] += 1
    return counts
  }, [dayBookings])

  const mapMarkersSource = useMemo(() => dayBookings.slice(0, 60), [dayBookings])
  const fitKey = `${date}|${statusFilter}`

  const selectedBooking = dayBookings.find(b => b.id === selectedId) ?? dayBookings[0] ?? null
  const selectedWindow = selectedBooking
    ? computeBackwardBlockedWindow(selectedBooking.appointmentAt, {
        hospitalName: selectedBooking.details?.hospital,
        existingSchedule: selectedBooking.schedule,
        direction: selectedBooking.direction,
      })
    : null

  const mapContainerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<import('maplibre-gl').Map | null>(null)
  const markersRef = useRef<import('maplibre-gl').Marker[]>([])
  const fittedKeyRef = useRef('')

  const changeDate = (next: 'ALL' | string) => {
    onDateChange(next)
    setSelectedId(null)
  }

  useEffect(() => {
    const container = mapContainerRef.current
    if (!container) return
    let cancelled = false
    let timer = 0

    async function initMap() {
      try {
        const maplibregl = await import('maplibre-gl')
        await import('maplibre-gl/dist/maplibre-gl.css')
        if (cancelled || !container) return

        const map = new maplibregl.Map({
          container,
          center: initialCenter.current,
          zoom: 12.2,
          attributionControl: false,
          style: {
            version: 8,
            sources: {
              osm: {
                type: 'raster',
                tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
                tileSize: 256,
                attribution: '© OpenStreetMap contributors',
              },
            },
            layers: [{ id: 'osm-tiles', type: 'raster', source: 'osm' }],
          },
        })
        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
        map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right')
        mapRef.current = map
        setMapReady(true)
        // Tiles arrive after the map opens; a failed or slow tile must not keep the sign on the map.
        const shown = () => { window.clearTimeout(timer); if (!cancelled) setMapLoading(false) }
        timer = window.setTimeout(shown, 12000)
        map.once('load', shown)
        map.once('error', shown)
      } catch {
        if (!cancelled) { setMapError(true); setMapLoading(false) }
      }
    }

    void initMap()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      markersRef.current.forEach(m => m.remove())
      markersRef.current = []
      mapRef.current?.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    let active = true

    async function syncMarkers() {
      try {
        const maplibregl = await import('maplibre-gl')
        const currentMap = mapRef.current
        if (!active || !currentMap) return

        markersRef.current.forEach(m => m.remove())
        markersRef.current = []

        const bounds = new maplibregl.LngLatBounds()
        if (depot) {
          const depotEl = document.createElement('div')
          depotEl.className = 'dispatch-map-marker depot'
          depotEl.textContent = 'ศูนย์รถ'
          depotEl.title = depot.name
          markersRef.current.push(
            new maplibregl.Marker({ element: depotEl })
              .setLngLat([depot.longitude, depot.latitude])
              .addTo(currentMap),
          )
          bounds.extend([depot.longitude, depot.latitude])
        }

        // Capped at 60 pins in the all-days overview to keep the map responsive.
        for (const b of mapMarkersSource) {
          const lat = b.details?.pickup?.latitude
          const lng = b.details?.pickup?.longitude
          if (typeof lat !== 'number' || typeof lng !== 'number') continue
          const mob = normalizeMobilityCode(b.details?.assistance)
          const status = pinStatus(b)
          const selected = selectedBooking?.id === b.id
          const win = computeBackwardBlockedWindow(b.appointmentAt, { hospitalName: b.details?.hospital, existingSchedule: b.schedule, direction: b.direction })
          const btn = document.createElement('button')
          btn.type = 'button'
          btn.className = `dispatch-map-marker pin ${status.tone} ${selected ? 'selected' : ''} ${hasStartedTrip(b) ? 'is-working' : ''}`
          btn.style.setProperty('--pin', status.hex)
          btn.setAttribute('aria-label', `เลือกหมุด ${b.patientName} (${status.statusText})`)
          btn.setAttribute('aria-pressed', String(selected))
          btn.title = `${b.patientName} · ${status.statusText}${win ? ` · รับ ~${win.pickupClock} น.` : ''}`
          btn.textContent = mobilityPin(mob)
          btn.addEventListener('click', () => setSelectedId(b.id))

          // MapLibre positions the marker element with its own absolute position and transform.
          // Style only the inner button so pin effects never fight the map while zooming or panning.
          const anchorEl = document.createElement('div')
          anchorEl.className = 'dispatch-map-marker-anchor'
          anchorEl.appendChild(btn)
          const marker = new maplibregl.Marker({ element: anchorEl, anchor: 'bottom' }).setLngLat([lng, lat]).addTo(currentMap)
          if (selected) marker.getElement().style.zIndex = '2'
          markersRef.current.push(marker)
          bounds.extend([lng, lat])
        }

        if (fittedKeyRef.current !== fitKey) {
          fittedKeyRef.current = fitKey
          if (mapMarkersSource.length > 0) currentMap.fitBounds(bounds, { padding: 56, maxZoom: 14, duration: 400 })
        }
      } catch {
        // Map markers fall back cleanly to the list inspector.
      }
    }

    void syncMarkers()
    return () => { active = false }
  }, [mapMarkersSource, mapReady, selectedBooking?.id, fitKey, depot])

  useEffect(() => {
    const map = mapRef.current
    if (!selectedId || !map || !mapReady) return
    const lat = selectedBooking?.details?.pickup?.latitude
    const lng = selectedBooking?.details?.pickup?.longitude
    if (typeof lat === 'number' && typeof lng === 'number') {
      try {
        map.easeTo({ center: [lng, lat], duration: 350 })
      } catch {
        // Ignore transition errors if the map has not painted yet.
      }
    }
  }, [mapReady, selectedId, selectedBooking])

  const dateChips = useMemo(() => {
    const upcoming = activeDates.filter(item => item.date >= todayDate)
    const past = activeDates.filter(item => item.date < todayDate).reverse()
    const chips = [...upcoming, ...past].slice(0, 6)
    if (effectiveDate && !chips.some(item => item.date === effectiveDate)) {
      chips.splice(chips.length - 1, 1, { date: effectiveDate, count: activeDates.find(item => item.date === effectiveDate)?.count ?? 0 })
    }
    return chips.sort((a, b) => a.date.localeCompare(b.date))
  }, [activeDates, todayDate, effectiveDate])

  return (
    <section className="dispatch-panel dispatch-map-view" aria-labelledby="daily-map-view-title">
      <div className="dispatch-map-toolbar">
        <div className="dispatch-map-heading">
          <h2 id="daily-map-view-title">แผนที่จัดรถรับ–ส่งรายวัน</h2>
          <p className="dispatch-muted">
            <strong className="dispatch-map-summary">{isAllDays ? 'ภาพรวมทุกวัน' : `${dispatchDate(effectiveDate)}${isTodayView ? ' (วันนี้)' : ''}`} · {dayBookings.length} งาน</strong>
            {' '}บ้านผู้ป่วยแยกสีตามสถานะ แตะหมุดหรือรายการเพื่อดูรายละเอียด
          </p>
        </div>

        <div className="dispatch-map-controls-locked">
          <DateFilterButton value={effectiveDate} label="วันที่แสดงแผนที่รายวัน" placeholder="ทุกวัน · เลือกวัน" onChange={value => changeDate(value || 'ALL')} />
          <div className="dispatch-timeline-date-chips dispatch-map-status-chips" role="group" aria-label="กรองสถานะบนแผนที่">
            <button
              type="button"
              className={`dispatch-date-chip ${statusFilter === 'all' ? 'active' : ''}`}
              aria-pressed={statusFilter === 'all'}
              onClick={() => setStatusFilter('all')}
            >
              ทุกสถานะ ({dateScoped.length})
            </button>
            <button
              type="button"
              className={`dispatch-date-chip ${statusFilter === 'non_terminal' ? 'active' : ''}`}
              aria-pressed={statusFilter === 'non_terminal'}
              onClick={() => setStatusFilter('non_terminal')}
            >
              เฉพาะงานเปิดอยู่ ({openCount})
            </button>
          </div>
        </div>
      </div>

      <div className="dispatch-map-date-strip" role="group" aria-label="เลือกวันที่มีงานรับส่ง">
        <span className="dispatch-map-strip-label">วันที่มีงาน</span>
        <button
          type="button"
          className={`dispatch-date-chip dispatch-date-chip-all ${isAllDays ? 'active' : ''}`}
          aria-pressed={isAllDays}
          onClick={() => changeDate('ALL')}
        >
          ทุกวัน ({bookings.length})
        </button>
        {dateChips.map(item => {
          const active = !isAllDays && effectiveDate === item.date
          return (
            <button
              key={item.date}
              type="button"
              className={`dispatch-date-chip ${active ? 'active' : ''} ${item.date === todayDate ? 'is-today' : ''}`}
              aria-pressed={active}
              title={active ? 'แตะอีกครั้งเพื่อกลับไปดูทุกวัน' : `ดูงานวันที่ ${dispatchDate(item.date)}`}
              onClick={() => changeDate(active ? 'ALL' : item.date)}
            >
              {item.date === todayDate ? 'วันนี้' : shortDate(item.date)} <span className="dispatch-date-chip-count">{item.count}</span>
            </button>
          )
        })}
      </div>

      <div className="dispatch-map-layout">
        <div className="dispatch-map-canvas-wrap">
          <div className="dispatch-map-stage">
            <div
              ref={mapContainerRef}
              className="dispatch-map-canvas"
              role="region"
              aria-label={`แผนที่บ้านผู้ป่วยรายวัน${municipality.areaName}`}
            />
            {mapLoading && <div className="dispatch-map-loading"><Loading>กำลังโหลดแผนที่…</Loading></div>}
            <ul className="dispatch-map-legend" aria-label="คำอธิบายสีหมุด">
              {LEGEND.map(item => (
                <li key={item.tone} className={`dispatch-legend-item ${item.tone} ${toneCounts[item.tone] === 0 ? 'is-empty' : ''}`}>
                  {item.label} <strong>{toneCounts[item.tone]}</strong>
                </li>
              ))}
              {depot && <li className="dispatch-legend-item depot">ศูนย์รถ {municipality.shortName}</li>}
            </ul>
          </div>
          {mapError && (
            <p className="dispatch-small dispatch-map-fallback-note">
              ไม่สามารถโหลดแผนที่ได้ในขณะนี้ — เลือกงานจากรายการด้านข้างได้ตามปกติ
            </p>
          )}

          {selectedBooking && selectedWindow && (
            <article className="dispatch-map-popup-card" aria-live="polite" aria-label={`ข้อมูลงาน ${selectedBooking.patientName}`}>
              <TripCard booking={selectedBooking} actions={actions}>
              <dl className="dispatch-map-inspector-grid">
                <div>
                  <dt>เลขที่คำขอ</dt>
                  <dd>{selectedBooking.reference ?? selectedBooking.id}</dd>
                </div>
                {selectedBooking.direction !== 'TO_HOME' && <div>
                  <dt>เวลารับโดยประมาณ</dt>
                  <dd>{selectedWindow.pickupClock} น.</dd>
                </div>}
                <div>
                  <dt>ช่วงเวลาปิดรถ</dt>
                  <dd className="dispatch-window-tag">{selectedWindow.windowLabel}</dd>
                </div>
                <div>
                  <dt>{staffWording(selectedBooking.direction).place}</dt>
                  <dd>{selectedBooking.details?.pickup?.label || selectedBooking.details?.pickupAddress || municipality.areaName}</dd>
                </div>
                <div className="full-span">
                  <dt>ระยะเวลาเดินทางโดยประมาณ</dt>
                  <dd>
                    ศูนย์รถ → {selectedBooking.direction === 'TO_HOME' ? 'รพ.' : 'จุดรับ'} {selectedWindow.deadheadMinutes} นาที · {selectedBooking.direction === 'TO_HOME' ? 'รพ. → บ้าน' : 'จุดรับ → รพ.'} {selectedWindow.returnMinutes} นาที
                    (รวม {selectedWindow.deadheadMinutes + selectedWindow.returnMinutes} นาที)
                  </dd>
                </div>
              </dl>
              </TripCard>
            </article>
          )}
        </div>

        <aside className="dispatch-map-pin-list" aria-label="รายการหมุดงานประจำวัน">
          <h3>{isAllDays ? 'งานรับ–ส่งทั้งหมด' : `งานวันที่ ${dispatchDate(effectiveDate)}`} <span className="dispatch-map-list-count">{dayBookings.length} งาน</span></h3>
          {dayBookings.length === 0 ? (
            <p className="dispatch-empty">ไม่มีงานรับ–ส่งในวันที่เลือก กรุณาเลือกวันอื่นจากแถบด้านบน</p>
          ) : (
            <ul>
              {dayBookings.slice(0, 50).map(b => {
                const mob = normalizeMobilityCode(b.details?.assistance)
                const status = pinStatus(b)
                const tripDay = bangkokDateFromMs(tripMs(b))
                const selected = selectedBooking?.id === b.id
                return (
                  <li key={b.id}>
                    <button
                      type="button"
                      className={`dispatch-map-list-item ${selected ? 'selected' : ''} ${hasStartedTrip(b) ? 'is-working' : ''}`}
                      aria-pressed={selected}
                      onClick={() => setSelectedId(b.id)}
                    >
                      <div className="dispatch-map-list-head">
                        <span className="dispatch-map-dot" style={{ backgroundColor: status.hex }} aria-hidden="true" />
                        <strong className="dispatch-job-patient">{b.patientName}</strong>
                        <span className={`dispatch-mobility-badge ${mob}`}>
                          <ServiceSymbol kind={mobilitySymbol(mob)} />
                          {mobilityText(mob)}
                        </span>
                      </div>
                      <DirectionLabel direction={b.direction} />
                      <DuplicateTag booking={b} />
                      <span className="dispatch-map-list-time">
                        {isAllDays && <span className="dispatch-timeline-day-tag">{shortDate(tripDay)}</span>}
                        {staffWording(b.direction).when} {dispatchTime(b.appointmentAt)} น.
                        <span className="dispatch-map-list-hospital"> · {(b.details?.hospital || 'ไม่ระบุโรงพยาบาล').replace(/^โรงพยาบาล/, 'รพ.')}</span>
                      </span>
                      <span className={`dispatch-map-list-status ${status.tone}`}>
                        {hasStartedTrip(b) && <span className="dispatch-fleet-beacon" aria-hidden="true" />}
                        {status.statusText}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </aside>
      </div>
    </section>
  )
}
