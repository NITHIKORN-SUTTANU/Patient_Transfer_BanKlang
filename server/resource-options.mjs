import { calculateSchedule, SchedulingError } from '../src/domain/scheduling.ts'
import { resourceOptions } from '../src/domain/resourceOptions.ts'
import { ApiError, check } from './errors.mjs'
import { buildScheduleInput, loadScheduling } from './repository.mjs'

/** FR-061: suitable vehicles and drivers for one trip, best first. Advice only: nothing is reserved, and the
 * schedule and assignment requests still check everything. */
export async function bookingResourceOptions(client,row,user,route,now) {
  check(user.role==='dispatcher',403,'Dispatcher authority required')
  check(['APPROVED','SCHEDULED','ASSIGNED','PICKING_UP'].includes(row.status),409,'Booking is not waiting for a vehicle and driver')
  const context=await loadScheduling(client,now)
  // Planned times from the depot, for overlap notes. Without a route the rest is still useful.
  let planned=null
  try {
    const {rows:[settings]}=await client.query('SELECT depot_location_id FROM patient_transfer.service_settings')
    // The booking's own id stands in for the vehicle and driver, which do not change the times.
    const {input}=await buildScheduleInput(client,row,{vehicleId:row.id,driverId:row.id,originLocationId:row.depot_location_snapshot??settings?.depot_location_id},(from,to)=>route(from,to,{optional:true}),now)
    planned=calculateSchedule(input,context.calendar)
  } catch(error) {if(!(error instanceof ApiError||error instanceof SchedulingError)) throw error}
  // A normal handover needs no dispatcher step (FR-019), so only other open holds are noted.
  const {rows:holds}=await client.query(`SELECT h.vehicle_id,h.driver_id FROM patient_transfer.resource_holds h LEFT JOIN patient_transfer.bookings b ON b.id=h.booking_id
    WHERE h.ends_at IS NULL AND (b.status IS DISTINCT FROM 'COMPLETED' OR b.incident_open)`)
  const held=new Set(holds.flatMap(hold=>[hold.vehicle_id,hold.driver_id]).filter(Boolean))
  const {rows:hidden}=await client.query('SELECT id FROM patient_transfer.vehicles WHERE deleted_at IS NOT NULL UNION SELECT id FROM patient_transfer.drivers WHERE deleted_at IS NOT NULL')
  const deleted=new Set(hidden.map(item=>item.id))
  const request={tripId:row.id,appointmentAt:row.appointment_at.toISOString(),mobility:row.mobility}
  const list=kind=>resourceOptions(context,kind,request,planned,held).filter(option=>!deleted.has(option.id))
  return {timesKnown:planned!==null,vehicles:list('vehicles'),drivers:list('drivers')}
}
