import type { Catalog, ScheduleOverlap } from '../services/dispatcherApi'
import { vehicleLabel } from '../services/vehicleLabel'
import { dispatchTime } from '../services/dispatch'
import { staffWording } from '../services/bookingWording'

/** Planned times are estimates: show both trips and let the dispatcher decide. */
export function ScheduleOverlapNotice({ overlap, patientName, appointmentAt, direction, catalog }: { overlap: ScheduleOverlap; patientName: string; appointmentAt: string; direction?: ScheduleOverlap['trips'][number]['direction']; catalog: Catalog }) {
  const vehicle = overlap.trips.some(trip => trip.sharesVehicle), driver = overlap.trips.some(trip => trip.sharesDriver)
  const shared = vehicle && driver ? 'รถและคนขับ' : vehicle ? 'รถ' : 'คนขับ'
  const trips = [...overlap.trips.map(trip => ({ ...trip, current: false })), { ...overlap.schedule, id: 'current', patientName, appointmentAt, direction, current: true }]
    .sort((a, b) => Date.parse(a.appointmentAt) - Date.parse(b.appointmentAt))
  const vehicles = catalog.vehicles.filter(item => !item.deleted && overlap.freeVehicleIds.includes(item.id))
    .sort((a, b) => overlap.freeVehicleIds.indexOf(a.id) - overlap.freeVehicleIds.indexOf(b.id)).map(vehicleLabel)
  const drivers = catalog.drivers.filter(item => !item.deleted && overlap.freeDriverIds.includes(item.id)).map(item => item.name)
  // How long after the next departure each earlier trip is planned to end.
  const current = trips.findIndex(trip => trip.current)
  const clashes = trips.flatMap((trip, index) => {
    const next = index < current ? trips[current] : index === current ? trips[index + 1] : undefined
    const minutes = next ? Math.ceil((Date.parse(trip.arrivalAt) - Date.parse(next.departureAt)) / 60000) : 0
    return next && minutes > 0 ? [{ trip, next, minutes }] : []
  })
  // Best match first; a long list would bury the decision, and the picker shows the rest.
  const free = (names: string[], none: string, unit: string) => names.length
    ? <>{names.slice(0, 3).map((name, index) => {
      const [title, ...rest] = name.split(' · ')
      return <span className="dispatch-overlap-option" key={index}><strong>{title}</strong>{rest.length > 0 && <span>{rest.join(' · ')}</span>}</span>
    })}{names.length > 3 && <small>และอีก {names.length - 3} {unit}</small>}</>
    : <span className="is-none">{none}</span>
  return <div className="dispatch-overlap">
    <p role="alert">{overlap.trips.length === 1 && clashes.length === 1
      ? <>{shared}นี้มีงาน{staffWording(overlap.trips[0].direction).when} {dispatchTime(overlap.trips[0].appointmentAt)} น. อยู่แล้ว <strong>เวลาทับกัน {clashes[0].minutes} นาที</strong></>
      : <>{shared}นี้มีงานอื่นอยู่แล้ว <strong>เวลาทับกัน</strong></>}</p>
    <ol className="dispatch-overlap-trips">
      {trips.map(trip => <li key={trip.id}>
        <span><strong>{staffWording(trip.direction).when} {dispatchTime(trip.appointmentAt)} น.</strong>{trip.current && <em>งานนี้</em>}<small>{trip.patientName}</small></span>
        <span className="dispatch-overlap-time"><small>ออกรถ–{staffWording(trip.direction).arriveShort}</small>{dispatchTime(trip.departureAt)}–{dispatchTime(trip.arrivalAt)}</span>
      </li>)}
    </ol>
    <p><strong>ถ้ามอบหมาย</strong> ให้ออกรถงาน{clashes.map(({ trip }) => `${staffWording(trip.direction).when} ${dispatchTime(trip.appointmentAt)} น.`).join(' และ ')} เร็วขึ้น และโทรแจ้งผู้ป่วย</p>
    <div>
      <p><strong>ถ้าเลือกใหม่</strong></p>
      <dl className="dispatch-overlap-free">
        {vehicle && <div><dt>รถที่ว่าง</dt><dd>{free(vehicles, 'ไม่มีคันอื่นว่าง', 'คัน')}</dd></div>}
        {driver && <div><dt>คนขับที่ว่าง</dt><dd>{free(drivers, 'ไม่มีคนอื่นว่าง', 'คน')}</dd></div>}
      </dl>
    </div>
  </div>
}
