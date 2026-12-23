import type { Catalog, ScheduleOverlap } from '../services/dispatcherApi'
import { vehicleLabel } from '../services/vehicleLabel'
import { dispatchTime } from '../services/dispatch'

/** Planned times are estimates: show both trips and let the dispatcher decide. */
export function ScheduleOverlapNotice({ overlap, patientName, appointmentAt, catalog }: { overlap: ScheduleOverlap; patientName: string; appointmentAt: string; catalog: Catalog }) {
  const vehicle = overlap.trips.some(trip => trip.sharesVehicle), driver = overlap.trips.some(trip => trip.sharesDriver)
  const shared = vehicle && driver ? 'รถและคนขับ' : vehicle ? 'รถ' : 'คนขับ'
  const trips = [...overlap.trips.map(trip => ({ ...trip, current: false })), { ...overlap.schedule, id: 'current', patientName, appointmentAt, current: true }]
    .sort((a, b) => Date.parse(a.appointmentAt) - Date.parse(b.appointmentAt))
  const vehicles = catalog.vehicles.filter(item => !item.deleted && overlap.freeVehicleIds.includes(item.id))
    .sort((a, b) => overlap.freeVehicleIds.indexOf(a.id) - overlap.freeVehicleIds.indexOf(b.id)).map(vehicleLabel)
  const drivers = catalog.drivers.filter(item => !item.deleted && overlap.freeDriverIds.includes(item.id)).map(item => item.name)
  // How long after the next departure each earlier trip is planned to reach the hospital.
  const current = trips.findIndex(trip => trip.current)
  const clashes = trips.flatMap((trip, index) => {
    const next = index < current ? trips[current] : index === current ? trips[index + 1] : undefined
    const minutes = next ? Math.ceil((Date.parse(trip.arrivalAt) - Date.parse(next.departureAt)) / 60000) : 0
    return next && minutes > 0 ? [{ trip, next, minutes }] : []
  })
  const free = [...(vehicle ? vehicles : []), ...(driver ? drivers.map(name => `คนขับ ${name}`) : [])]
  // Changing only one of the two does not remove the clash, so say which one has no replacement.
  const missing = [...(vehicle && !vehicles.length ? ['รถ'] : []), ...(driver && !drivers.length ? ['คนขับ'] : [])]
  return <div className="dispatch-overlap">
    <p role="alert">{overlap.trips.length === 1 && clashes.length === 1
      ? <>{shared}นี้มีงานนัด {dispatchTime(overlap.trips[0].appointmentAt)} น. อยู่แล้ว <strong>เวลาทับกัน {clashes[0].minutes} นาที</strong></>
      : <>{shared}นี้มีงานอื่นอยู่แล้ว <strong>เวลาทับกัน</strong></>}</p>
    <ol className="dispatch-overlap-trips">
      {trips.map(trip => <li key={trip.id}>
        <span><strong>นัด {dispatchTime(trip.appointmentAt)} น.</strong>{trip.current && <em>งานนี้</em>}<small>{trip.patientName}</small></span>
        <span className="dispatch-overlap-time"><small>ออกรถ–ถึง รพ.</small>{dispatchTime(trip.departureAt)}–{dispatchTime(trip.arrivalAt)}</span>
      </li>)}
    </ol>
    <p><strong>ถ้ามอบหมาย</strong> ให้ออกรถงานนัด {clashes.map(({ trip }) => `${dispatchTime(trip.appointmentAt)} น.`).join(' และ ')} เร็วขึ้น และโทรแจ้งผู้ป่วย</p>
    <p>{free.length > 0 && <><strong>ที่ว่างอยู่</strong> {free.join(', ')}{missing.length > 0 && ' · '}</>}{missing.length > 0 && `ไม่มี${missing.join('และ')}อื่นว่าง`}</p>
  </div>
}
