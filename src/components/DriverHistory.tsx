import { Link } from 'react-router'
import type { DriverHistory } from '../services/driverApi'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import { ServiceSymbol } from './ServiceSymbol'
import { DirectionLabel } from './DirectionLabel'

type Tone = 'done' | 'stopped' | 'problem'
// How a finished trip ended, in the driver's words, and the colour of its marker.
function outcome(trip: DriverHistory): { label: string; tone: Tone } {
  if (trip.status === 'COMPLETED') return { label: trip.direction === 'TO_HOME' ? 'ส่งผู้ป่วยถึงบ้านแล้ว' : 'ส่งถึงโรงพยาบาลแล้ว', tone: 'done' }
  if (trip.endReason === 'pickup_failed') return { label: 'รับผู้ป่วยไม่สำเร็จ', tone: 'problem' }
  if (trip.endReason === 'incident' || trip.status === 'ABORTED') return { label: 'ยุติเพราะเหตุขัดข้อง', tone: 'problem' }
  if (trip.endReason === 'expired') return { label: 'เลยวันนัด', tone: 'stopped' }
  if (trip.endReason === 'requester_cancelled') return { label: 'ผู้จองยกเลิก', tone: 'stopped' }
  if (trip.endReason === 'staff_cancelled') return { label: 'เจ้าหน้าที่ยกเลิก', tone: 'stopped' }
  return { label: trip.status === 'REJECTED' ? 'ปฏิเสธแล้ว' : 'ยกเลิกแล้ว', tone: 'stopped' }
}
const time = (at?: string | null) => at ? `${dispatchTime(at)} น.` : null
const village = (trip: DriverHistory) => trip.villageName ? `หมู่ ${trip.villageNumber} ${trip.villageName}` : 'ไม่ระบุหมู่บ้าน'
const hospital = (trip: DriverHistory) => trip.hospitalName ?? 'ไม่ระบุโรงพยาบาล'
// Where the patient was collected and delivered (FR-058).
const ends = (trip: DriverHistory) => trip.direction === 'TO_HOME' ? [hospital(trip), village(trip)] : [village(trip), hospital(trip)]
const dayOf = (trip: DriverHistory) => dispatchDate(trip.plannedPickupAt ?? trip.appointmentAt)

/** Finished work as compact cards, newest first, grouped by day. Each card opens what happened on that trip. */
export function DriverHistoryList({ trips }: { trips: DriverHistory[] }) {
  if (!trips.length) return <section className="driver-card driver-empty"><h2>ยังไม่มีประวัติงาน</h2><p>งานที่จบแล้วจะแสดงที่นี่</p></section>
  const days: [string, DriverHistory[]][] = []
  for (const trip of trips) {
    const day = dayOf(trip)
    if (days.at(-1)?.[0] === day) days.at(-1)![1].push(trip)
    else days.push([day, [trip]])
  }
  return <div className="driver-history">{days.map(([day, list]) => <section key={day} className="driver-history-day" aria-label={day}>
    <h2>{day}</h2>
    <ul>{list.map(trip => {
      const { label, tone } = outcome(trip)
      const [from, to] = ends(trip)
      // Completed: pickup to handover. Ended after starting: when it ended. Never started: the planned pickup.
      const span = trip.pickedUpAt && trip.handoverAt ? `${dispatchTime(trip.pickedUpAt)}–${dispatchTime(trip.handoverAt)} น.`
        : trip.startedAt ? time(trip.endedAt) : trip.plannedPickupAt ? `นัดรับ ${time(trip.plannedPickupAt)}` : null
      // The link's name is its visible text (voice control users say what they see); hidden words replace the arrows.
      return <li key={trip.id}><Link className={`driver-history-item is-${tone}`} to={`/driver/history?trip=${encodeURIComponent(trip.id)}`}>
        <span className="driver-history-line"><i aria-hidden="true" /><strong>{label}</strong>{span && <time> {span}</time>}</span>
        <span className="driver-history-place"> {from} <span aria-hidden="true">→</span><span className="sr-only">ไป</span> {to}</span>
        <span className="driver-history-open" aria-hidden="true">›</span><span className="sr-only"> ดูรายละเอียด</span>
      </Link></li>
    })}</ul>
  </section>)}</div>
}

/** What happened on one finished trip: outcome, then planned and actual times along the route. */
export function DriverHistoryDetails({ trip }: { trip: DriverHistory }) {
  const { label, tone } = outcome(trip)
  const [from, to] = ends(trip), toHome = trip.direction === 'TO_HOME'
  const stops: { kind: string; place: string; planned?: string | null; actual?: string | null; className: string }[] = [
    { kind: 'ออกจากต้นทาง', place: trip.originName || 'ต้นทาง', planned: trip.plannedDepartureAt, actual: trip.departedAt, className: 'is-origin' },
    { kind: 'รับผู้ป่วย', place: from, planned: trip.plannedPickupAt, actual: trip.pickedUpAt, className: 'is-pickup' },
    { kind: toHome ? 'ถึงบ้าน' : 'ถึงโรงพยาบาล', place: to, planned: trip.plannedArrivalAt, actual: trip.handoverAt, className: toHome ? 'is-home' : 'is-hospital' },
  ]
  return <div className="driver-sheet driver-history-sheet">
    <section className="driver-sheet-summary" aria-labelledby="driver-history-outcome">
      <p className="driver-sheet-when"><span><ServiceSymbol kind="calendar" />{dayOf(trip)}</span>{trip.vehicleName && <span><ServiceSymbol kind="vehicle" />{trip.vehicleName}</span>}</p>
      <p className={`driver-history-badge is-${tone}`}><i aria-hidden="true" />ผลการเดินทาง</p>
      <h2 id="driver-history-outcome">{label}</h2>
      <DirectionLabel direction={trip.direction} />
      <p className="driver-history-note">{toHome ? 'ให้ไปรับ' : 'นัดหมาย'} {dispatchDate(trip.appointmentAt)} เวลา {dispatchTime(trip.appointmentAt)} น.{trip.startedAt && ` · เริ่มงาน ${time(trip.startedAt)}`}{tone !== 'done' && trip.endedAt && ` · จบงาน ${time(trip.endedAt)}`}</p>
    </section>
    <section className="driver-sheet-route" aria-labelledby="driver-history-route">
      <h2 id="driver-history-route">เส้นทางที่เกิดขึ้นจริง</h2>
      <ol className="driver-route">{stops.map(stop => <li key={stop.kind} className={`driver-stop ${stop.className} ${stop.actual ? '' : 'is-skipped'}`}>
        <time dateTime={stop.actual ?? stop.planned ?? undefined}>{stop.actual ? dispatchTime(stop.actual) : '–'}</time>
        <div>
          <span className="driver-stop-kind">{stop.kind}</span>
          <strong>{stop.place}</strong>
          <p className="driver-stop-note">{stop.actual ? `ตามแผน ${time(stop.planned) ?? '–'}` : `ไม่ได้บันทึก · ตามแผน ${time(stop.planned) ?? '–'}`}</p>
        </div>
      </li>)}</ol>
    </section>
    <p className="driver-helper driver-history-privacy">ข้อมูลผู้ป่วยและเบอร์ติดต่อไม่แสดงหลังงานจบ</p>
  </div>
}
