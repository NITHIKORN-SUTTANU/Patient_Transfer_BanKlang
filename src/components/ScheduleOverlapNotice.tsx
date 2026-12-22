import { Fragment } from 'react'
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
  return <div className="dispatch-overlap">
    <p className="dispatch-overlap-lead" role="alert">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3.5 22 20.5H2Z" /><path d="M12 10v4.5M12 17.5v.01" /></svg>
      <span>{shared}นี้ต้องออกรถงานถัดไป ก่อนงานแรกถึงโรงพยาบาล</span>
    </p>
    <ol className="dispatch-overlap-trips">
      {trips.map(trip => {
        const late = clashes.find(clash => clash.trip.id === trip.id)
        const early = clashes.some(clash => clash.next.id === trip.id)
        return <li key={trip.id}>
          <div className="dispatch-overlap-trip">
            <p><strong>นัด {dispatchTime(trip.appointmentAt)} น.</strong><span>{trip.patientName}</span>{trip.current && <em>งานนี้</em>}</p>
            <dl>
              <div className={early ? 'is-clash' : undefined}><dt>ออกรถ</dt><dd>{dispatchTime(trip.departureAt)}</dd></div>
              <div><dt>ไปรับ</dt><dd>{dispatchTime(trip.pickupAt)}</dd></div>
              <div className={late ? 'is-clash' : undefined}><dt>ถึง รพ.</dt><dd>{dispatchTime(trip.arrivalAt)}</dd></div>
            </dl>
          </div>
          {late && <p className="dispatch-overlap-gap">ทับซ้อนกัน {late.minutes} นาที</p>}
        </li>
      })}
    </ol>
    <section>
      <h3>ถ้ามอบหมายต่อ</h3>
      <ul>
        {clashes.map(({ trip, minutes }) => <Fragment key={trip.id}>
          <li>ออกรถงานนัด {dispatchTime(trip.appointmentAt)} น. เร็วขึ้นมากกว่า {minutes} นาที <span className="dispatch-overlap-note">(ยังไม่รวมเวลาขับไปเริ่มงานถัดไป)</span></li>
          <li>โทรแจ้ง {trip.patientName} ว่าจะไปรับเร็วขึ้น</li>
        </Fragment>)}
      </ul>
    </section>
    <section>
      <h3>ถ้าเลือกใหม่ มีที่ว่าง</h3>
      <dl className="dispatch-overlap-free">
        {vehicle && <div><dt>รถ</dt><dd>{vehicles.length ? vehicles.join(', ') : 'ไม่มีคันอื่นว่าง'}</dd></div>}
        {driver && <div><dt>คนขับ</dt><dd>{drivers.length ? drivers.join(', ') : 'ไม่มีคนอื่นว่าง'}</dd></div>}
      </dl>
    </section>
  </div>
}
