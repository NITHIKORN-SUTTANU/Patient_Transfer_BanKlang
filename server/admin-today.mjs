import {check} from './errors.mjs'
import {resourceStatus} from '../src/domain/resourceStatus.ts'
import {clock} from './report-format.mjs'

/** FR-071: today's vehicle and driver status for administrators, in the dispatcher's words. Only names and a
 * finished status leave the server: no booking, patient, contact, place or reason. */
export async function adminToday(client,user,now=new Date()) {
 check(user.role==='admin',403,'Administrator authority required')
 const at=new Date(now),day="($1::timestamptz AT TIME ZONE 'Asia/Bangkok')::date"
 const {rows:vehicles}=await client.query('SELECT id,name,plate,active FROM patient_transfer.vehicles WHERE deleted_at IS NULL ORDER BY name,id')
 const {rows:drivers}=await client.query(`SELECT d.id,u.display_name AS name,d.active AND u.active AND u.role='driver' AS active,
   EXISTS(SELECT 1 FROM patient_transfer.availability_windows w WHERE w.driver_id=d.id AND w.retired_at IS NULL
     AND w.starts_at<((${day}+1)::timestamp AT TIME ZONE 'Asia/Bangkok') AND w.ends_at>(${day}::timestamp AT TIME ZONE 'Asia/Bangkok')) AS working_today
  FROM patient_transfer.drivers d JOIN patient_transfer.users u ON u.id=d.user_id WHERE d.deleted_at IS NULL ORDER BY u.display_name,d.id`,[at])
 // Unfinished trips under way or due today, and trips completed today, each with its latest committed crew.
 const {rows:trips}=await client.query(`SELECT * FROM (SELECT b.status='COMPLETED' AS finished,s.vehicle_id,s.driver_id,s.departure_at,s.pickup_at,
    coalesce((SELECT r.arrival_at FROM patient_transfer.trip_route_legs r WHERE r.booking_id=b.id ORDER BY r.version DESC LIMIT 1),s.arrival_at) AS arrival_at,
    b.status IN ('PICKING_UP','PICKED_UP','IN_TRANSIT') OR (b.status='ASSIGNED' AND b.started_at IS NOT NULL) AS started,
    b.status<>'COMPLETED' AND (b.incident_open OR EXISTS(SELECT 1 FROM patient_transfer.resource_holds h WHERE h.booking_id=b.id AND h.ends_at IS NULL)) AS incident
   FROM patient_transfer.bookings b JOIN LATERAL (SELECT * FROM patient_transfer.schedules x WHERE x.booking_id=b.id AND x.committed
     AND (b.status='COMPLETED' OR x.released_at IS NULL) ORDER BY x.routed_at DESC,x.created_at DESC,x.id DESC LIMIT 1) s ON true
   WHERE b.status NOT IN ('CANCELLED','REJECTED','ABORTED')) t
  WHERE incident OR (started AND NOT finished) OR (pickup_at AT TIME ZONE 'Asia/Bangkok')::date=${day} ORDER BY departure_at`,[at])
 const {rows:holds}=await client.query(`SELECT h.vehicle_id,h.driver_id,h.booking_id,(SELECT e.command FROM patient_transfer.trip_events e WHERE e.booking_id=h.booking_id
    AND e.command IN ('REPORT_INCIDENT','FAILED_PICKUP','CANCEL','ABORT','CONFIRM_HANDOVER') ORDER BY (b.status='ABORTED' AND e.command='REPORT_INCIDENT') DESC,e.sequence DESC LIMIT 1) AS command
  FROM patient_transfer.resource_holds h LEFT JOIN patient_transfer.bookings b ON b.id=h.booking_id WHERE h.ends_at IS NULL ORDER BY h.starts_at`)
 const plateOf=new Map(vehicles.map(v=>[v.id,`${v.name} · ${v.plate}`])),nameOf=new Map(drivers.map(d=>[d.id,d.name]))
 function describe(resource,column,other,dayOff) {
  const mine=trips.filter(t=>t[column]===resource.id),open=mine.filter(t=>!t.finished),held=holds.filter(h=>h[column]===resource.id)
  const problem=open.find(t=>t.incident),hold=held[0]
  const attention=problem?'incident':!hold?undefined:hold.command&&hold.command!=='CONFIRM_HANDOVER'?'incident':'check'
  // An incident on an older or later day marks the vehicle, but only today's trips give its times.
  const status=resourceStatus({active:resource.active,attention,finished:mine.some(t=>t.finished),dayOff,nowMs:at.getTime(),clock,
   trips:open.map(t=>({startMs:t.departure_at.getTime(),endMs:t.arrival_at.getTime(),started:t.started}))})
  const paired=status.kind==='check'||status.kind==='incident'&&!problem?holds.find(h=>h.booking_id===hold.booking_id&&h[other])?.[other]:(problem??open.find(t=>t.started)??open[0])?.[other]
  return {status,paired:paired??null}
 }
 return {asOf:at.toISOString(),
  vehicles:vehicles.map(v=>{const {status,paired}=describe(v,'vehicle_id','driver_id',false);return {id:v.id,name:plateOf.get(v.id),status,driverId:paired,driverName:nameOf.get(paired)??null}}),
  drivers:drivers.map(d=>{const {status,paired}=describe(d,'driver_id','vehicle_id',!d.working_today);return {id:d.id,name:d.name,status,vehicleName:plateOf.get(paired)??null}})}
}
