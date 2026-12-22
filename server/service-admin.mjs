import { syncDriverHours } from './daily-hours.mjs'
import { DEFAULT_SERVICE_HOURS } from '../src/domain/appointmentHours.ts'
import { changeReason, check, fields, text, uuid } from './errors.mjs'
import { validServiceHours } from '../src/domain/appointmentHours.ts'
import { normalizeMunicipalPhone } from './service-hours.mjs'

const hospitalSql=`SELECT h.id,h.name,h.active,h.location_id AS "locationId",h.revision,
  ST_Y(l.point::geometry) AS latitude,ST_X(l.point::geometry) AS longitude FROM patient_transfer.hospitals h JOIN patient_transfer.locations l ON l.id=h.location_id`
const villageSql=`SELECT id,name,active,village_number AS number,revision,
  ST_Y(travel_point::geometry) AS latitude,ST_X(travel_point::geometry) AS longitude FROM patient_transfer.service_villages`
const version=row=>({...row,revision:Number(row.revision)})
function coordinates(body) {
  check(Number.isFinite(body.latitude)&&Math.abs(body.latitude)<=90&&Number.isFinite(body.longitude)&&Math.abs(body.longitude)<=180,400,'Valid numeric coordinates required')
}
export async function serviceData(client,user,fallbackPhone='') {
  check(user.role==='admin',403,'Administrator authority required')
  const {rows:hospitals}=await client.query(`${hospitalSql} ORDER BY h.name,h.id`)
  const {rows:villages}=await client.query(`${villageSql} ORDER BY village_number`)
  const {rows:[settings]}=await client.query(`SELECT s.revision,s.depot_name AS name,s.depot_location_id AS "locationId",
    ST_Y(l.point::geometry) AS latitude,ST_X(l.point::geometry) AS longitude,
    to_char(s.opens_at,'HH24:MI') AS "opensAt",to_char(s.closes_at,'HH24:MI') AS "closesAt",s.contact_phone AS "contactPhone",s.bookings_per_hour AS "bookingsPerHour"
    FROM patient_transfer.service_settings s JOIN patient_transfer.locations l ON l.id=s.depot_location_id`)
  if(settings) Object.assign(settings,{contactPhoneSource:settings.contactPhone?'settings':fallbackPhone?'deployment':'none',contactPhone:settings.contactPhone??(fallbackPhone||null)})
  const {rows:closures}=await client.query(`SELECT to_char(closed_on,'YYYY-MM-DD') AS date,active,revision,reason FROM patient_transfer.service_closures ORDER BY closed_on DESC`)
  const {rows:[pending]}=await client.query(`SELECT count(*)::int AS count FROM patient_transfer.configuration_reviews r JOIN patient_transfer.bookings b ON b.id=r.booking_id
    WHERE r.accepted_at IS NULL AND b.started_at IS NULL AND b.status NOT IN ('COMPLETED','CANCELLED','REJECTED','ABORTED')`)
  return {hospitals:hospitals.map(version),villages:villages.map(version),settings:settings?version(settings):null,closures:closures.map(version),pendingReviewCount:pending.count}
}
// Hospital, village, depot and contact phone changes need no typed reason (FR-046).
const optionalReason=body=>changeReason(body.reason,false)
async function audit(client,user,action,kind,id,before,after,reason,now) {
  await client.query(`INSERT INTO patient_transfer.audit_logs(actor_id,action,entity_type,entity_id,reason,recorded_at,before_data,after_data)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[user.id,action,kind,id,reason,now,before,after])
}
async function location(client,name,kind,body) {
  const {rows:[row]}=await client.query(`INSERT INTO patient_transfer.locations(name,kind,point) VALUES($1,$2,ST_SetSRID(ST_MakePoint($3,$4),4326)::geography) RETURNING id`,[name,kind,body.longitude,body.latitude])
  return row.id
}
export async function configurationChange(client,user,kind,id,data,now) {
  const condition=kind==='hospital'?'b.hospital_id=$1::uuid':kind==='village'?'b.village_id=$1::uuid':kind==='closure'?`
    ((b.appointment_at AT TIME ZONE 'Asia/Bangkok')::date=$1::date OR EXISTS(
      SELECT 1 FROM patient_transfer.schedules s WHERE s.booking_id=b.id AND s.released_at IS NULL
      AND (s.committed OR b.status='SCHEDULED') AND $1::date BETWEEN (s.departure_at AT TIME ZONE 'Asia/Bangkok')::date
      AND (s.appointment_at AT TIME ZONE 'Asia/Bangkok')::date
    ))`:kind==='hours'?`
    NOT ((b.appointment_at AT TIME ZONE 'Asia/Bangkok')::time BETWEEN split_part($1,'-',1)::time AND split_part($1,'-',2)::time)`
    :'b.depot_location_snapshot=$1::uuid'
  const {rows}=await client.query(`SELECT b.id FROM patient_transfer.bookings b WHERE ${condition} AND b.started_at IS NULL
    AND b.status NOT IN ('COMPLETED','CANCELLED','REJECTED','ABORTED') ORDER BY b.id FOR UPDATE`,[id])
  for(const booking of rows) {
    await client.query(`INSERT INTO patient_transfer.configuration_reviews(booking_id,entity_type,entity_id,proposed_data,created_by,created_at) VALUES($1,$2,$3,$4,$5,$6)`,[booking.id,kind,id,data,user.id,now])
    await client.query('UPDATE patient_transfer.bookings SET schedule_review_required=true,revision=revision+1 WHERE id=$1',[booking.id])
  }
  await client.query('UPDATE patient_transfer.service_settings SET revision=revision')
  return rows.length
}
function revision(body,row) {check(Number.isSafeInteger(body.expectedRevision)&&body.expectedRevision===Number(row.revision),409,'Master data changed; reload revision')}
export async function saveHospital(client,user,body,now,id) {
  check(user.role==='admin',403,'Administrator authority required')
  const required=['name','active','latitude','longitude',...(id?['expectedRevision']:[])]
  fields(body,[...required,'reason'],required);coordinates(body)
  const name=text(body.name,'hospital name',120),reason=optionalReason(body)
  check(typeof body.active==='boolean',400,'Hospital status required')
  let before
  if(id) {
    const {rows:[row]}=await client.query(`${hospitalSql} WHERE h.id=$1 FOR UPDATE OF h`,[uuid(id)])
    check(row,404,'Hospital not found');revision(body,row);before=version(row)
  }
  const changed=before&&(before.latitude!==body.latitude||before.longitude!==body.longitude)
  const locationId=!before||changed?await location(client,name,'hospital',body):before.locationId
  const {rows:[saved]}=before?await client.query('UPDATE patient_transfer.hospitals SET name=$2,active=$3,location_id=$4 WHERE id=$1 RETURNING id',[id,name,body.active,locationId])
    :await client.query('INSERT INTO patient_transfer.hospitals(name,active,location_id) VALUES($1,$2,$3) RETURNING id',[name,body.active,locationId])
  const {rows:[row]}=await client.query(`${hospitalSql} WHERE h.id=$1`,[saved.id])
  const after=version(row)
  const affected=before&&(changed||before.active!==body.active)?await configurationChange(client,user,'hospital',saved.id,after,now):0
  if(!before||!changed&&before.active===body.active) await client.query('UPDATE patient_transfer.service_settings SET revision=revision')
  await audit(client,user,before?'UPDATE_HOSPITAL':'CREATE_HOSPITAL','hospital',saved.id,before??null,after,reason,now)
  return {...after,affectedCount:affected}
}
// FR-010: a village is a named, numbered entry the requester chooses. No area
// geometry is entered or checked; existing stored geometry is left untouched.
// FR-015: the optional point only estimates travel for typed addresses. Omitting both
// coordinates keeps the saved point; null clears it. Changing it never reopens planned work.
export async function saveVillage(client,user,body,now,id) {
  check(user.role==='admin',403,'Administrator authority required')
  const keys=['name','number','active',...(id?['expectedRevision']:[])]
  fields(body,[...keys,'reason','latitude','longitude'],keys)
  const pointGiven=Object.hasOwn(body,'latitude')||Object.hasOwn(body,'longitude')
  if(pointGiven&&!(body.latitude===null&&body.longitude===null)) coordinates(body)
  const name=text(body.name,'village name',120),reason=optionalReason(body)
  check(Number.isInteger(body.number)&&body.number>=1&&body.number<=99&&typeof body.active==='boolean',400,'Approved village number and status required')
  let before
  if(id) {const {rows:[row]}=await client.query(`${villageSql} WHERE id=$1 FOR UPDATE`,[uuid(id)]);check(row,404,'Village not found');revision(body,row);before=version(row)}
  const latitude=pointGiven?body.latitude:before?.latitude??null,longitude=pointGiven?body.longitude:before?.longitude??null
  const values=[name,body.number,body.active,longitude,latitude]
  // ST_MakePoint of NULL is NULL, which clears the point.
  const {rows:[saved]}=before?await client.query('UPDATE patient_transfer.service_villages SET name=$1,village_number=$2,active=$3,travel_point=ST_SetSRID(ST_MakePoint($4,$5),4326)::geography WHERE id=$6 RETURNING id',[...values,id])
    :await client.query('INSERT INTO patient_transfer.service_villages(name,village_number,active,travel_point) VALUES($1,$2,$3,ST_SetSRID(ST_MakePoint($4,$5),4326)::geography) RETURNING id',values)
  const {rows:[row]}=await client.query(`${villageSql} WHERE id=$1`,[saved.id]);const after=version(row)
  const changed=before&&before.active!==after.active
  const affected=changed?await configurationChange(client,user,'village',saved.id,after,now):0
  if(!changed) await client.query('UPDATE patient_transfer.service_settings SET revision=revision')
  await audit(client,user,before?'UPDATE_VILLAGE':'CREATE_VILLAGE','village',saved.id,before??null,after,reason,now)
  return {...after,affectedCount:affected}
}
export async function saveDepot(client,user,body,now) {
  check(user.role==='admin',403,'Administrator authority required')
  fields(body,['name','latitude','longitude','reason','expectedRevision'],['name','latitude','longitude','expectedRevision']);coordinates(body)
  const name=text(body.name,'depot name',120),reason=optionalReason(body)
  const {rows:[row]}=await client.query(`SELECT s.revision,s.depot_name AS name,s.depot_location_id AS "locationId",ST_Y(l.point::geometry) AS latitude,ST_X(l.point::geometry) AS longitude
    FROM patient_transfer.service_settings s JOIN patient_transfer.locations l ON l.id=s.depot_location_id FOR UPDATE OF s`)
  if(!row) {
    // A new installation has no settings row; the first depot creates it with the default
    // service hours (FR-053: 08:00-16:00) until the administrator sets them.
    check(body.expectedRevision===0,409,'Master data changed; reload revision')
    const locationId=await location(client,name,'depot',body)
    const {rows:[created]}=await client.query(`INSERT INTO patient_transfer.service_settings(depot_location_id,depot_name,opens_at,closes_at) VALUES($1,$2,$3,$4)
      ON CONFLICT DO NOTHING RETURNING revision`,[locationId,name,DEFAULT_SERVICE_HOURS.opensAt,DEFAULT_SERVICE_HOURS.closesAt])
    check(created,409,'Master data changed; reload revision')
    const after={name,latitude:body.latitude,longitude:body.longitude,locationId}
    await audit(client,user,'UPDATE_DEPOT','depot',locationId,null,after,reason,now)
    return {...after,affectedCount:0}
  }
  revision(body,row)
  const before=version(row),changed=before.latitude!==body.latitude||before.longitude!==body.longitude
  const locationId=changed?await location(client,name,'depot',body):before.locationId
  await client.query('UPDATE patient_transfer.service_settings SET depot_name=$1,depot_location_id=$2',[name,locationId])
  const after={name,latitude:body.latitude,longitude:body.longitude,locationId}
  const affected=changed?await configurationChange(client,user,'depot',before.locationId,after,now):0
  await audit(client,user,'UPDATE_DEPOT','depot',locationId,before,after,reason,now)
  return {...after,affectedCount:affected}
}
// FR-053: daily service hours. Existing schedules are never changed or cancelled;
// not-started work outside the new hours is flagged for dispatcher review.
export async function saveServiceHours(client,user,body,now) {
  check(user.role==='admin',403,'Administrator authority required')
  fields(body,['opensAt','closesAt','reason','expectedRevision'],['opensAt','closesAt','reason','expectedRevision'])
  check(typeof body.opensAt==='string'&&typeof body.closesAt==='string'&&validServiceHours(body),400,'Service hours must be HH:MM with at least two hours between opening and closing',{code:'INVALID_SERVICE_HOURS'})
  const reason=text(body.reason,'reason',1000)
  const {rows:[row]}=await client.query(`SELECT revision,to_char(opens_at,'HH24:MI') AS "opensAt",to_char(closes_at,'HH24:MI') AS "closesAt"
    FROM patient_transfer.service_settings FOR UPDATE`)
  check(row,503,'Service settings missing; set the depot first');revision(body,row)
  const before={opensAt:row.opensAt,closesAt:row.closesAt},after={opensAt:body.opensAt,closesAt:body.closesAt}
  if(before.opensAt===after.opensAt&&before.closesAt===after.closesAt) return {...after,affectedCount:0}
  await client.query('UPDATE patient_transfer.service_settings SET opens_at=$1::time,closes_at=$2::time',[after.opensAt,after.closesAt])
  const affected=await configurationChange(client,user,'hours',`${after.opensAt}-${after.closesAt}`,after,now)
  // FR-055: the service hours are every driver's working hours.
  const drivers=await syncDriverHours(client,now)
  await audit(client,user,'UPDATE_SERVICE_HOURS','hours',null,before,{...after,drivers},reason,now)
  return {...after,affectedCount:affected,drivers}
}
// FR-054: the municipal contact phone citizens see (consent refusal and booking
// screens). No booking is affected, so no configuration review is created.
export async function saveContactPhone(client,user,body,now) {
  check(user.role==='admin',403,'Administrator authority required')
  fields(body,['contactPhone','reason','expectedRevision'],['contactPhone','expectedRevision'])
  const contactPhone=normalizeMunicipalPhone(body.contactPhone)
  check(contactPhone,400,'Contact phone must be a Thai mobile (10 digits) or landline (9 digits) number',{code:'INVALID_CONTACT_PHONE',field:'contactPhone'})
  const reason=optionalReason(body)
  const {rows:[row]}=await client.query('SELECT revision,contact_phone AS "contactPhone" FROM patient_transfer.service_settings FOR UPDATE')
  check(row,503,'Service settings missing; set the depot first');revision(body,row)
  if(row.contactPhone===contactPhone) return {contactPhone,affectedCount:0}
  await client.query('UPDATE patient_transfer.service_settings SET contact_phone=$1',[contactPhone])
  await audit(client,user,'UPDATE_CONTACT_PHONE','contact_phone',null,{contactPhone:row.contactPhone},{contactPhone},reason,now)
  return {contactPhone,affectedCount:0}
}
// FR-057: how many bookings citizens may make per clock hour. Existing bookings are
// kept even when an hour already holds more, so no configuration review is created.
export async function saveBookingLimit(client,user,body,now) {
  check(user.role==='admin',403,'Administrator authority required')
  fields(body,['bookingsPerHour','reason','expectedRevision'],['bookingsPerHour','expectedRevision'])
  const {bookingsPerHour}=body
  check(Number.isInteger(bookingsPerHour)&&bookingsPerHour>=1&&bookingsPerHour<=20,400,'Bookings per hour must be a whole number from 1 to 20',{code:'INVALID_BOOKING_LIMIT',field:'bookingsPerHour'})
  const reason=optionalReason(body)
  const {rows:[row]}=await client.query('SELECT revision,bookings_per_hour AS "bookingsPerHour" FROM patient_transfer.service_settings FOR UPDATE')
  check(row,503,'Service settings missing; set the depot first');revision(body,row)
  if(row.bookingsPerHour===bookingsPerHour) return {bookingsPerHour,affectedCount:0}
  await client.query('UPDATE patient_transfer.service_settings SET bookings_per_hour=$1',[bookingsPerHour])
  await audit(client,user,'UPDATE_BOOKING_LIMIT','booking_limit',null,{bookingsPerHour:row.bookingsPerHour},{bookingsPerHour},reason,now)
  return {bookingsPerHour,affectedCount:0}
}
export async function saveClosure(client,user,body,now) {
  check(user.role==='admin',403,'Administrator authority required')
  fields(body,['date','reason','active','expectedRevision'],['date'])
  check(typeof body.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(body.date)&&Number.isFinite(Date.parse(`${body.date}T00:00:00Z`))&&new Date(`${body.date}T00:00:00Z`).toISOString().slice(0,10)===body.date,400,'Invalid closure date')
  const active=body.active??true
  check(typeof active==='boolean',400,'Closure status required')
  const {rows:[row]}=await client.query("SELECT to_char(closed_on,'YYYY-MM-DD') AS date,active,revision,reason FROM patient_transfer.service_closures WHERE closed_on=$1 FOR UPDATE",[body.date])
  if(row) revision(body,row);else check((body.expectedRevision??0)===0,409,'Closure changed; reload revision')
  // Reopening a closed day needs no reason and keeps the one it was closed with.
  const typed=changeReason(body.reason,active||!row),reason=typed??row.reason
  const {rows:[saved]}=await client.query(`INSERT INTO patient_transfer.service_closures(closed_on,reason,active,created_by,created_at) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT(closed_on) DO UPDATE SET reason=EXCLUDED.reason,active=EXCLUDED.active RETURNING revision`,[body.date,reason,active,user.id,now])
  const after={date:body.date,reason,active,revision:Number(saved.revision)}
  const affected=await configurationChange(client,user,'closure',body.date,after,now)
  await audit(client,user,'SET_CLOSURE','closure',null,row?version(row):null,after,typed,now)
  return {...after,affectedCount:affected,reviewRequired:affected>0}
}
// FR-050: deleting a closure opens the day again. Existing bookings are not changed, and work already
// waiting for dispatcher review because of the closure keeps that review.
export async function deleteClosure(client,user,date,body,now) {
  check(user.role==='admin',403,'Administrator authority required')
  fields(body,['expectedRevision'],['expectedRevision'])
  check(/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(`${date}T00:00:00Z`))&&new Date(`${date}T00:00:00Z`).toISOString().slice(0,10)===date,400,'Invalid closure date')
  const {rows:[row]}=await client.query("SELECT to_char(closed_on,'YYYY-MM-DD') AS date,active,revision,reason FROM patient_transfer.service_closures WHERE closed_on=$1 FOR UPDATE",[date])
  check(row,404,'Closure not found');revision(body,row)
  await client.query('DELETE FROM patient_transfer.service_closures WHERE closed_on=$1',[date])
  await client.query('UPDATE patient_transfer.service_settings SET revision=revision')
  await audit(client,user,'DELETE_CLOSURE','closure',null,version(row),null,null,now)
  return {deleted:true,date}
}
