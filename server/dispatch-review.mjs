import {check,fields,uuid} from './errors.mjs'
import {citizenText} from './citizen-fields.mjs'
import {checkDate} from './booking-slots.mjs'

export const verificationOutcomes=['confirmed','correction_needed','unreachable','requester_declined']
// Deliberately exact normalization, without fuzzy matching or identity inference.
export const normalizedName=value=>value.normalize('NFC').trim().replace(/\s+/gu,' ').toLocaleLowerCase('und')
const normalizedPhone=value=>value.replace(/[\s-]/g,'').replace(/^\+66/,'0')
async function booking(client,user,id){
 check(user.role==='dispatcher',403,'Dispatcher review authority required');uuid(id)
 const {rows:[row]}=await client.query('SELECT id,requester_id,status,patient_profile_id,patient_name,contact_phone,appointment_at,direction FROM patient_transfer.bookings WHERE id=$1',[id])
 check(row,404,'Booking not found');return row
}
// FR-068: other bookings still going ahead on the same Bangkok day in the same direction.
const finished=['COMPLETED','CANCELLED','REJECTED','ABORTED']
async function sameDay(client,date,direction,requesterId=null){
 return (await client.query(`SELECT id,reference,status,direction,appointment_at,hospital_name_snapshot,requester_id,patient_profile_id,patient_name,contact_phone FROM patient_transfer.bookings
  WHERE appointment_at>=($1::date)::timestamp AT TIME ZONE 'Asia/Bangkok' AND appointment_at<($1::date+1)::timestamp AT TIME ZONE 'Asia/Bangkok'
   AND direction=$2 AND NOT status::text=ANY($3::text[]) AND ($4::uuid IS NULL OR requester_id=$4) ORDER BY appointment_at,id`,[date,direction,finished,requesterId])).rows
}
// No patient name, phone or requester: the reader sees which booking to open, nothing more.
const duplicateView=row=>({id:row.id,reference:row.reference,status:row.status,direction:row.direction,appointmentAt:row.appointment_at.toISOString(),hospitalName:row.hospital_name_snapshot})
const bangkokDate=value=>new Date(value.getTime()+7*3600000).toISOString().slice(0,10)
// Why two active bookings on the same day and in the same direction look like one patient; empty when they do not.
function duplicateReasons(row,other){
 const reasons=[]
 if(row.patient_profile_id&&row.patient_profile_id===other.patient_profile_id&&row.appointment_at.getTime()===other.appointment_at.getTime())reasons.push('same_profile_appointment')
 // One account's own bookings match by name; another account's also need the same phone, because names repeat.
 if(normalizedName(row.patient_name)===normalizedName(other.patient_name)&&(row.requester_id===other.requester_id||normalizedPhone(row.contact_phone)===normalizedPhone(other.contact_phone)))reasons.push('same_patient_day')
 return reasons
}
async function possibleDuplicates(client,row){
 if(finished.includes(row.status))return []
 return (await sameDay(client,bangkokDate(row.appointment_at),row.direction)).filter(other=>other.id!==row.id).flatMap(other=>{
  const reasons=duplicateReasons(row,other)
  return reasons.length?[{...duplicateView(other),reasons}]:[]
 })
}
/** Which of these waiting requests to mark อาจจองซ้ำ in the dispatcher's list: one query for the whole page. */
export async function duplicateIds(client,ids){
 if(!ids.length)return new Set()
 const {rows}=await client.query(`WITH days AS (SELECT DISTINCT (appointment_at AT TIME ZONE 'Asia/Bangkok')::date AS day FROM patient_transfer.bookings WHERE id=ANY($1::uuid[]))
  SELECT b.id,b.direction,b.appointment_at,b.requester_id,b.patient_profile_id,b.patient_name,b.contact_phone FROM days JOIN patient_transfer.bookings b
   ON b.appointment_at>=days.day::timestamp AT TIME ZONE 'Asia/Bangkok' AND b.appointment_at<(days.day+1)::timestamp AT TIME ZONE 'Asia/Bangkok'
  WHERE NOT b.status::text=ANY($2::text[])`,[ids,finished])
 const groups=Map.groupBy(rows,row=>`${bangkokDate(row.appointment_at)} ${row.direction}`),wanted=new Set(ids)
 return new Set(rows.filter(row=>wanted.has(row.id)&&groups.get(`${bangkokDate(row.appointment_at)} ${row.direction}`).some(other=>other.id!==row.id&&duplicateReasons(row,other).length)).map(row=>row.id))
}
/** The requester's own bookings for this patient that day. Never tells them about another account's booking. */
export async function ownSameDayBookings(client,user,body){
 check(user.role==='citizen',403,'Citizen identity required')
 const keys=['patientName','date','direction'];fields(body,keys,keys)
 const name=normalizedName(citizenText(body.patientName,'patientName',120));checkDate(body.date)
 check(['TO_HOSPITAL','TO_HOME'].includes(body.direction),400,'Invalid direction',{field:'direction'})
 return {bookings:(await sameDay(client,body.date,body.direction,user.id)).filter(row=>normalizedName(row.patient_name)===name).map(duplicateView)}
}
export async function dispatchReview(client,user,id,cursor){
 const row=await booking(client,user,id)
 if(cursor!==null&&cursor!==undefined)uuid(cursor)
 const duplicates=await possibleDuplicates(client,row)
 // Keyset paging never hides earlier verification history behind a fixed total limit.
 let boundary=null
 if(cursor){const {rows:[entry]}=await client.query('SELECT revision FROM patient_transfer.verification_logs WHERE id=$1 AND booking_id=$2',[cursor,id]);check(entry,400,'Invalid review cursor');boundary=entry.revision}
 const {rows:history}=await client.query(`SELECT v.id,v.outcome,v.notes,v.recorded_at AS "recordedAt",v.actor_id AS "actorId",u.display_name AS actor,v.corrects_id AS "correctsId"
  FROM patient_transfer.verification_logs v JOIN patient_transfer.users u ON u.id=v.actor_id WHERE v.booking_id=$1 AND ($2::bigint IS NULL OR v.revision<$2) ORDER BY v.revision DESC LIMIT 51`,[id,boundary])
 const {rows:[latest]}=await client.query('SELECT id FROM patient_transfer.verification_logs WHERE booking_id=$1 ORDER BY revision DESC LIMIT 1',[id])
 const {rows:[capacityDecision]}=await client.query(`SELECT c.id,c.recorded_at AS "recordedAt",c.alternatives,c.explanation,r.source_check_id AS "sourceCheckId" FROM patient_transfer.capacity_rejections r JOIN patient_transfer.trip_events e ON e.id=r.event_id JOIN patient_transfer.capacity_checks c ON c.id=r.validated_check_id WHERE e.booking_id=$1 ORDER BY e.sequence DESC LIMIT 1`,[id])
 return {bookingId:id,latestId:latest?.id??null,duplicates,history:history.slice(0,50),nextCursor:history.length>50?history[49].id:null,capacityDecision:capacityDecision??null}
}
export async function saveVerification(client,user,id,body,now){
 await booking(client,user,id)
 fields(body,['eventId','expectedLatestId','outcome','notes','correctsId'],['eventId','expectedLatestId','outcome','notes'])
 const eventId=uuid(body.eventId),expected=body.expectedLatestId===null?null:uuid(body.expectedLatestId),corrects=body.correctsId===undefined||body.correctsId===null?null:uuid(body.correctsId)
 check(verificationOutcomes.includes(body.outcome),400,'Invalid verification outcome')
 const notes=citizenText(body.notes,'notes',1000,true)
 check(!corrects||notes.length>0,400,'Correction explanation required')
 const {rows:[replay]}=await client.query('SELECT * FROM patient_transfer.verification_logs WHERE id=$1',[eventId])
 if(replay){check(replay.booking_id===id&&replay.actor_id===user.id&&replay.outcome===body.outcome&&replay.notes===notes&&replay.corrects_id===corrects,409,'Verification event identity already used');return {id:replay.id}}
 const {rows:[latest]}=await client.query('SELECT id FROM patient_transfer.verification_logs WHERE booking_id=$1 ORDER BY revision DESC LIMIT 1',[id])
 check((latest?.id??null)===expected,409,'Verification history changed; reload before saving')
 check(!corrects||corrects===latest?.id,409,'Correction must reference the latest verification entry')
 await client.query('INSERT INTO patient_transfer.verification_logs(id,booking_id,actor_id,outcome,notes,recorded_at,corrects_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[eventId,id,user.id,body.outcome,notes,now,corrects])
 await client.query(`INSERT INTO patient_transfer.audit_logs(actor_id,action,entity_type,entity_id,recorded_at,after_data) VALUES($1,'RECORD_VERIFICATION','booking_verification',$2,$3,$4)`,[user.id,eventId,now,{bookingId:id,outcome:body.outcome,correctsId:corrects}])
 return {id:eventId}
}
