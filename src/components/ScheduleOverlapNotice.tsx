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
  return <div className="dispatch-overlap" role="alert">
    <p><strong>เวลาโดยประมาณทับซ้อนกับงานอื่นของ{shared}นี้</strong></p>
    <ul className="dispatch-overlap-trips">
      {trips.map(trip => <li key={trip.id}>
        <strong>นัด {dispatchTime(trip.appointmentAt)} น. · {trip.patientName}{trip.current ? ' (งานนี้)' : ''}</strong>
        <span>ออกรถ {dispatchTime(trip.departureAt)} · รับ {dispatchTime(trip.pickupAt)} · ถึงโรงพยาบาล {dispatchTime(trip.arrivalAt)}</span>
      </li>)}
    </ul>
    <p>มอบหมายต่อได้ถ้าคนขับออกรถงานนัด {dispatchTime(trips[0].appointmentAt)} น. เร็วขึ้น และโทรแจ้งผู้ป่วยหากจะไปรับก่อนเวลาที่แจ้งไว้</p>
    {vehicle && <p>รถอื่นที่ว่างและรองรับผู้ป่วยนี้: {vehicles.length ? vehicles.join(', ') : 'ไม่มี'}</p>}
    {driver && <p>คนขับอื่นที่ว่าง: {drivers.length ? drivers.join(', ') : 'ไม่มี'}</p>}
  </div>
}
