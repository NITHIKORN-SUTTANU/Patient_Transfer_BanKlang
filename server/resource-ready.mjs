import { check, uuid } from './errors.mjs'
import { requireHandoverTurnaround } from './readiness.mjs'

// FR-019/FR-020 (revised 17 December 2026): a dispatcher confirms that a held vehicle or driver is
// back at the depot and ready. No position or typed reason is needed: the position is the current
// depot and the history records the fixed text below with who and when. The message written when
// the incident was reported stays on the trip and is shown to the dispatcher before confirming.
export const READY_REASON='ยืนยันความพร้อม'
// Fixed history text when the driver's own Start Trip confirms readiness after a normally completed trip.
export const DRIVER_READY_REASON='คนขับยืนยันความพร้อมเมื่อเริ่มงานถัดไป'

export async function confirmResourceReady(client,user,table,id,now,{locationId,reason,skipTurnaround=false}) {
  const key=table==='vehicles'?'vehicle_id':'driver_id'
  const {rows:[resource]}=await client.query(`SELECT id FROM patient_transfer.${table} WHERE id=$1 FOR UPDATE`,[id])
  check(resource,404,'Resource not found')
  const {rows:busy}=await client.query(`SELECT 1 FROM patient_transfer.schedules s JOIN patient_transfer.bookings b ON b.id=s.booking_id
    WHERE s.${key}=$1 AND s.committed AND s.released_at IS NULL AND b.started_at IS NOT NULL
    AND b.status NOT IN ('COMPLETED','CANCELLED','REJECTED','ABORTED') LIMIT 1`,[id])
  check(!busy.length,409,'Resource still executing an active trip',{code:'RESOURCE_ACTIVE_TRIP'})
  if(!skipTurnaround) await requireHandoverTurnaround(client,now,{[key==='vehicle_id'?'vehicleId':'driverId']:id})
  const {rows:equal}=await client.query(`SELECT 1 FROM patient_transfer.resource_holds WHERE ${key}=$1 AND ends_at IS NULL AND starts_at >= $2 LIMIT 1`,[id,now])
  check(!equal.length,409,'Readiness must follow hold event')
  // Serialize finalization across independently confirmed resources.
  // Active trips and their incidents must never be closed by resource readiness.
  const {rows:ended}=await client.query(`SELECT b.id FROM patient_transfer.bookings b
    WHERE b.status IN ('COMPLETED','CANCELLED','REJECTED','ABORTED') AND EXISTS(
      SELECT 1 FROM patient_transfer.resource_holds h WHERE h.booking_id=b.id AND h.${key}=$1 AND h.ends_at IS NULL)
    ORDER BY b.id FOR UPDATE OF b`,[id])
  await client.query(`UPDATE patient_transfer.resource_holds SET ends_at=$2 WHERE ${key}=$1 AND ends_at IS NULL`,[id,now])
  for(const booking of ended) {
    const {rowCount:finalized}=await client.query(`UPDATE patient_transfer.bookings b SET incident_open=false,revision=revision+1
      WHERE b.id=$1 AND b.incident_open AND NOT EXISTS(
        SELECT 1 FROM patient_transfer.resource_holds h WHERE h.booking_id=b.id AND h.ends_at IS NULL)`,[booking.id])
    if(finalized) {
      await client.query(`UPDATE patient_transfer.trip_incidents SET resolved_by=$2,resolved_at=$3,resolution=$4
        WHERE booking_id=$1 AND resolved_at IS NULL`,[booking.id,user.id,now,reason])
      await client.query(`INSERT INTO patient_transfer.audit_logs(actor_id,action,entity_type,entity_id,reason,recorded_at)
        VALUES($1,'CONFIRM_TERMINAL_READY','booking',$2,$3,$4)`,[user.id,booking.id,reason,now])
    }
  }
  await client.query(`INSERT INTO patient_transfer.resource_position_updates(${key},location_id,confirmed_by,confirmed_at,reason) VALUES($1,$2,$3,$4,$5)`,[id,locationId,user.id,now,reason])
  await client.query(`INSERT INTO patient_transfer.audit_logs(actor_id,action,entity_type,entity_id,reason,recorded_at) VALUES($1,'CONFIRM_RESOURCE_READY',$2,$3,$4,$5)`,[user.id,table,id,reason,now])
  return {kind:table,id,ready:true,locationId}
}

async function depot(client) {
  const {rows:[settings]}=await client.query('SELECT depot_location_id FROM patient_transfer.service_settings')
  check(settings?.depot_location_id,422,'Depot is not configured',{code:'DEPOT_REQUIRED'})
  return settings.depot_location_id
}

// POST /api/resources/ready {resources:[{kind:'vehicles'|'drivers',id}]}: one press releases the
// vehicle and the driver of a held trip together, in one transaction (all or nothing).
export async function confirmReady(client,user,body,now) {
  check(user.role==='dispatcher',403,'Dispatcher authority required')
  check(body&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).every(key=>key==='resources'),400,'Only resources is accepted')
  check(Array.isArray(body.resources)&&body.resources.length>=1&&body.resources.length<=4,400,'Choose one to four resources')
  const items=body.resources.map(item=>{
    check(item&&['vehicles','drivers'].includes(item.kind)&&Object.keys(item).every(key=>['kind','id'].includes(key)),400,'Invalid resource')
    return {kind:item.kind,id:uuid(item.id)}
  })
  check(new Set(items.map(item=>`${item.kind}/${item.id}`)).size===items.length,400,'Duplicate resource')
  const locationId=await depot(client)
  // Lock in a fixed order so two dispatchers confirming overlapping pairs cannot deadlock.
  items.sort((a,b)=>`${a.kind}/${a.id}`.localeCompare(`${b.kind}/${b.id}`))
  const confirmed=[]
  for(const item of items) {
    const {rows:[held]}=await client.query(`SELECT 1 FROM patient_transfer.resource_holds WHERE ${item.kind==='vehicles'?'vehicle_id':'driver_id'}=$1 AND ends_at IS NULL LIMIT 1`,[item.id])
    check(held,409,'Resource is not on hold',{code:'RESOURCE_NOT_HELD'})
    confirmed.push(await confirmResourceReady(client,user,item.kind,item.id,now,{locationId,reason:READY_REASON}))
  }
  return {confirmed}
}

// Older per-resource route; the position and reason are optional and default to the depot and the
// fixed text.
export async function confirmOneReady(client,user,table,rawId,body,now) {
  check(user.role==='dispatcher',403,'Dispatcher authority required')
  check(body&&typeof body==='object'&&Object.keys(body).every(key=>['locationId','reason'].includes(key)),400,'Unknown field')
  const id=uuid(rawId)
  const locationId=body.locationId===undefined?await depot(client):uuid(body.locationId)
  const reason=body.reason===undefined?READY_REASON:String(body.reason).trim()
  check(reason&&reason.length<=1000,400,'readiness reason must be 1-1000 characters')
  return confirmResourceReady(client,user,table,id,now,{locationId,reason})
}
