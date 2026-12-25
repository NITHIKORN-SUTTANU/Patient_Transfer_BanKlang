import { changeReason, check, fields, text, uuid } from './errors.mjs'
import { hashPassword } from './auth.mjs'

const staffRoles=['admin','dispatcher','driver']
const snapshot=row=>({id:row.id,name:row.display_name,username:row.username,role:row.role,active:row.active,revision:Number(row.revision)})
export async function adminAccounts(client,user) {
  check(user.role==='admin',403,'Administrator authority required')
  const {rows}=await client.query(`SELECT id,display_name,username,role,active,revision FROM patient_transfer.users
    WHERE role IN ('admin','dispatcher','driver') AND deleted_at IS NULL ORDER BY display_name,id`)
  const used=await usedAccounts(client,rows.map(row=>row.id))
  const {rows:links}=await client.query('SELECT user_id FROM patient_transfer.drivers WHERE deleted_at IS NULL')
  const linked=new Set(links.map(row=>row.user_id))
  return {accounts:rows.map(row=>({...snapshot(row),used:used.has(row.id),linkedDriver:linked.has(row.id)}))}
}
export async function saveAccount(client,user,body,now,id) {
  check(user.role==='admin',403,'Administrator authority required')
  const required=['name','username','role','active',...(id?['expectedRevision']:['password'])]
  fields(body,[...required,'password','reason'],required)
  const name=text(body.name,'name',120),username=text(body.username,'username',120)
  check(staffRoles.includes(body.role)&&typeof body.active==='boolean',400,'Valid staff role and account status required')
  let previous
  if(id) {
    const {rows:[row]}=await client.query('SELECT * FROM patient_transfer.users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[uuid(id)])
    check(row&&staffRoles.includes(row.role),404,'Staff account not found')
    check(Number.isSafeInteger(body.expectedRevision)&&body.expectedRevision===Number(row.revision),409,'Account changed; reload current revision')
    previous=row
    if(row.role==='admin'&&row.active&&(!body.active||body.role!=='admin')) {
      const {rowCount}=await client.query("SELECT 1 FROM patient_transfer.users WHERE role='admin' AND active AND id<>$1",[row.id])
      check(rowCount>0,409,'At least one active administrator must remain',{code:'LAST_ACTIVE_ADMIN'})
    }
    const {rows:drivers}=await client.query('SELECT id FROM patient_transfer.drivers WHERE user_id=$1 AND deleted_at IS NULL',[row.id])
    check(!drivers.length||body.role==='driver',409,'Linked driver account must keep its driver role',{code:'LINKED_DRIVER_ROLE'})
    if(row.active&&!body.active&&drivers.length) {
      const {rowCount}=await client.query(`SELECT 1 FROM patient_transfer.schedules s JOIN patient_transfer.bookings b ON b.id=s.booking_id
        JOIN patient_transfer.drivers d ON d.id=s.driver_id WHERE d.user_id=$1 AND s.committed AND s.released_at IS NULL
        AND b.status NOT IN ('COMPLETED','CANCELLED','REJECTED','ABORTED')`,[row.id])
      check(!rowCount,409,'Driver has unfinished operational work',{code:'UNFINISHED_DRIVER_WORK'})
    }
  }
  const reason=changeReason(body.reason,!!previous&&(previous.role!==body.role||previous.active&&!body.active))
  const {rowCount:duplicate}=await client.query('SELECT 1 FROM patient_transfer.users WHERE lower(username)=lower($1) AND deleted_at IS NULL AND ($2::uuid IS NULL OR id<>$2)',[username,id??null])
  check(!duplicate,409,'Username already in use',{code:'USERNAME_IN_USE'})
  let passwordHash=previous?.password_hash
  if(Object.hasOwn(body,'password')) {
    check(typeof body.password==='string'&&body.password.length>=12&&body.password.length<=512,400,'Password must contain 12–512 characters')
    passwordHash=await hashPassword(body.password)
  }
  const values=[name,username,body.role,body.active,passwordHash]
  const {rows:[saved]}=id
    ?await client.query(`UPDATE patient_transfer.users SET display_name=$1,username=$2,role=$3,active=$4,password_hash=$5 WHERE id=$6 RETURNING *`,[...values,id])
    :await client.query(`INSERT INTO patient_transfer.users(display_name,username,role,active,password_hash,created_at) VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,[...values,now])
  // Only the explicit staff metadata allowlist is retained; no password/hash/token/LINE data,
  // only the fact that an administrator set a new password.
  await client.query(`INSERT INTO patient_transfer.audit_logs(actor_id,action,entity_type,entity_id,reason,recorded_at,before_data,after_data)
    VALUES($1,$2,'staff_account',$3,$4,$5,$6,$7)`,[user.id,id?'UPDATE_STAFF_ACCOUNT':'CREATE_STAFF_ACCOUNT',saved.id,reason,now,
      previous?snapshot(previous):null,{...snapshot(saved),...(previous&&passwordHash!==previous.password_hash?{passwordReset:true}:{})}])
  return snapshot(saved)
}

// Columns that refer to an account (foreign keys to users), read from the schema so a later migration
// is covered too. Sessions are not history: they are removed with the account.
let referenceColumns
async function accountReferences(client) {
  referenceColumns??=(await client.query(`SELECT c.conrelid::regclass::text AS tbl,a.attname AS col FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
    WHERE c.contype='f' AND c.confrelid='patient_transfer.users'::regclass`)).rows
      .filter(row=>!/(^|\.)auth_sessions$/.test(row.tbl)&&/^[a-z_.]+$/.test(row.tbl)&&/^[a-z_]+$/.test(row.col))
      .map(row=>`EXISTS(SELECT 1 FROM ${row.tbl.includes('.')?row.tbl:`patient_transfer.${row.tbl}`} WHERE ${row.col}=u.id)`)
  return referenceColumns
}
async function usedAccounts(client,ids) {
  if(!ids.length) return new Set()
  const checks=await accountReferences(client)
  const {rows}=await client.query(`SELECT u.id FROM patient_transfer.users u WHERE u.id=ANY($1::uuid[]) AND (${checks.join(' OR ')||'false'})`,[ids])
  return new Set(rows.map(row=>row.id))
}
// FR-044 delete: refused for the admin's own account, the last active admin and an account linked to a
// driver still on the roster (delete the driver first). No record refers to it: removed. Otherwise
// (it booked, drove, approved or changed something): hidden, so history keeps the name, and the
// username is freed. A hidden account can never sign in. Audit keeps the record.
export async function deleteAccount(client,user,id,body,now) {
  check(user.role==='admin',403,'Administrator authority required')
  fields(body,['expectedRevision','reason'],['expectedRevision','reason'])
  const reason=text(body.reason,'reason',1000)
  const {rows:[row]}=await client.query('SELECT * FROM patient_transfer.users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[uuid(id)])
  check(row&&staffRoles.includes(row.role),404,'Staff account not found')
  check(Number.isSafeInteger(body.expectedRevision)&&body.expectedRevision===Number(row.revision),409,'Account changed; reload current revision')
  check(row.id!==user.id,409,'You cannot delete your own account',{code:'OWN_ACCOUNT'})
  const {rowCount:linked}=await client.query('SELECT 1 FROM patient_transfer.drivers WHERE user_id=$1 AND deleted_at IS NULL',[row.id])
  check(!linked,409,'Account is linked to a driver; delete or relink the driver first',{code:'ACCOUNT_LINKED_DRIVER'})
  if(row.role==='admin'&&row.active) {
    const {rowCount}=await client.query("SELECT 1 FROM patient_transfer.users WHERE role='admin' AND active AND id<>$1",[row.id])
    check(rowCount>0,409,'At least one active administrator must remain',{code:'LAST_ACTIVE_ADMIN'})
  }
  const used=(await usedAccounts(client,[row.id])).size>0
  await client.query('DELETE FROM patient_transfer.auth_sessions WHERE user_id=$1',[row.id])
  if(used) await client.query('UPDATE patient_transfer.users SET active=false,deleted_at=$2,access_version=access_version+1 WHERE id=$1',[row.id,now])
  else await client.query('DELETE FROM patient_transfer.users WHERE id=$1',[row.id])
  await client.query(`INSERT INTO patient_transfer.audit_logs(actor_id,action,entity_type,entity_id,reason,recorded_at,before_data,after_data)
    VALUES($1,'DELETE_STAFF_ACCOUNT','staff_account',$2,$3,$4,$5,$6)`,[user.id,row.id,reason,now,snapshot(row),used?{deletedAt:new Date(now).toISOString(),historyKept:true}:null])
  return {id:row.id,deleted:true,historyKept:used}
}

// Section 3.1 (revised 17 December 2026): administrators may list trips with reference, times,
// village, hospital, vehicle, driver, status and a fixed reason category. Never patient name,
// contact, pickup address or point, or any free-text reason or note (they may name a patient).
const TRIP_STATUSES=['REQUESTED','APPROVED','SCHEDULED','ASSIGNED','PICKING_UP','PICKED_UP','IN_TRANSIT','COMPLETED','CANCELLED','REJECTED','ABORTED']
export async function adminTrips(client,user,query) {
  check(user.role==='admin',403,'Administrator authority required')
  const month=query.get('month'),statuses=query.get('status')?.split(',').filter(Boolean)??[],cursor=query.get('cursor')
  check(/^\d{4}-(0[1-9]|1[0-2])$/.test(month??''),400,'Month must be YYYY-MM')
  check(statuses.every(status=>TRIP_STATUSES.includes(status)),400,'Unknown status')
  let after=null
  if(cursor) {
    const [at,id]=Buffer.from(cursor,'base64url').toString().split('|')
    check(Number.isFinite(Date.parse(at))&&/^[0-9a-f-]{36}$/.test(id??''),400,'Invalid cursor')
    after={at,id}
  }
  const limit=query.get('limit')===null?50:Number(query.get('limit'))
  check(Number.isSafeInteger(limit)&&limit>=1&&limit<=100,400,'Limit must be 1-100')
  const {rows}=await client.query(`SELECT b.id,b.reference,b.direction,b.status,b.appointment_at AS "appointmentAt",b.started_at AS "startedAt",s.handover_at AS "handoverAt",
      v.village_number AS "villageNumber",v.name AS "villageName",coalesce(r.hospital_name,h.name) AS "hospitalName",
      s.vehicle_name_snapshot AS "vehicleName",s.vehicle_plate_snapshot AS "vehiclePlate",s.driver_name_snapshot AS "driverName",
      e.command AS "lastCommand",e.command_data->>'rejectionKind' AS "rejectionKind",e.command_data->>'expired'='true' AS "expired",e.from_status AS "fromStatus",u.role AS "actorRole"
    FROM patient_transfer.bookings b
    LEFT JOIN patient_transfer.service_villages v ON v.id=b.village_id
    JOIN patient_transfer.hospitals h ON h.id=b.hospital_id
    LEFT JOIN LATERAL (SELECT * FROM patient_transfer.schedules WHERE booking_id=b.id AND committed ORDER BY released_at IS NULL DESC,created_at DESC LIMIT 1) s ON true
    LEFT JOIN LATERAL (SELECT hospital_name FROM patient_transfer.trip_route_legs WHERE booking_id=b.id ORDER BY version DESC LIMIT 1) r ON true
    LEFT JOIN LATERAL (SELECT command,command_data,from_status,actor_id FROM patient_transfer.trip_events WHERE booking_id=b.id
      AND command IN ('CANCEL','REJECT','FAILED_PICKUP','REPORT_INCIDENT') ORDER BY sequence DESC LIMIT 1) e ON true
    LEFT JOIN patient_transfer.users u ON u.id=e.actor_id
    WHERE to_char(b.appointment_at AT TIME ZONE 'Asia/Bangkok','YYYY-MM')=$1 AND (cardinality($2::text[])=0 OR b.status::text=ANY($2::text[]))
      AND ($3::timestamptz IS NULL OR (b.appointment_at,b.id)<($3::timestamptz,$4::uuid))
    ORDER BY b.appointment_at DESC,b.id DESC LIMIT ${limit+1}`,[month,statuses,after?.at??null,after?.id??null])
  // The month's totals ignore the status filter; they come with the first page only.
  const counts=after?undefined:Object.fromEntries((await client.query(`SELECT status,count(*)::int AS count FROM patient_transfer.bookings
    WHERE to_char(appointment_at AT TIME ZONE 'Asia/Bangkok','YYYY-MM')=$1 GROUP BY status`,[month])).rows.map(row=>[row.status,row.count]))
  const page=rows.slice(0,limit)
  const reason=row=>row.status==='CANCELLED'?(row.expired?expiredReason(row):row.lastCommand==='FAILED_PICKUP'?'pickup_failed':row.actorRole==='citizen'?'requester_cancelled':'staff_cancelled')
    :row.status==='REJECTED'?(row.rejectionKind==='capacity'?'no_capacity':'not_eligible')
    :row.status==='ABORTED'?'incident':null
  const last=page.at(-1)
  return {...(counts&&{counts}),trips:page.map(({lastCommand,rejectionKind,actorRole,expired,fromStatus,...row})=>({...row,endReason:reason({...row,lastCommand,rejectionKind,actorRole,expired,fromStatus})})),
    nextCursor:rows.length>limit?Buffer.from(`${last.appointmentAt.toISOString()}|${last.id}`).toString('base64url'):null}
}
export async function adminSummary(client,user) {
  check(user.role==='admin',403,'Administrator authority required')
  const {rows}=await client.query(`SELECT status,count(*)::int AS count FROM patient_transfer.bookings GROUP BY status ORDER BY status`)
  return {statuses:rows}
}

// Minimized audit (SRS 3.1): administrative changes keep their reason and before/after. Trip activities show
// what happened, to which booking, who (and their role) and when, the status change and a fixed end category;
// never the patient's details or the free text typed by dispatchers, drivers or citizens.
const ADMIN_ENTITIES=['staff_account','vehicles','drivers','hospital','village','depot','closure','hours','contact_phone','booking_limit']
// FR-056: closed while still waiting means it never had a vehicle.
const expiredReason=row=>row.fromStatus==='ASSIGNED'?'expired':'no_vehicle'
const tripEndReason=row=>row.toStatus==='CANCELLED'?(row.expired?expiredReason(row):row.action==='FAILED_PICKUP'?'pickup_failed':row.actorRole==='citizen'?'requester_cancelled':'staff_cancelled')
  :row.toStatus==='REJECTED'?(row.rejectionKind==='capacity'?'no_capacity':'not_eligible')
  :row.toStatus==='ABORTED'?'incident':null
export async function adminAudit(client,user,query) {
  check(user.role==='admin',403,'Administrator authority required')
  const cursor=query.get('cursor')
  let after=null
  if(cursor) {
    const [at,id]=Buffer.from(cursor,'base64url').toString().split('|')
    check(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(at??'')&&/^[0-9a-f-]{36}$/.test(id??''),400,'Invalid cursor')
    after={at,id}
  }
  const limit=100
  const {rows}=await client.query(`SELECT a.id,a.action,a.entity_type AS "entityType",a.recorded_at AS "recordedAt",
      CASE WHEN u.role='citizen' THEN 'citizen' ELSE u.display_name END AS actor,u.role AS "actorRole",
      CASE WHEN a.entity_type=ANY($1) AND a.after_data IS NOT NULL THEN a.entity_id END AS "entityId",
      CASE WHEN a.entity_type=ANY($1) AND a.after_data IS NOT NULL THEN a.reason END AS reason,
      CASE WHEN a.entity_type=ANY($1) THEN a.before_data END AS before,
      CASE WHEN a.entity_type=ANY($1) THEN a.after_data END AS after,
      b.reference,te.from_status AS "fromStatus",te.to_status AS "toStatus",te.rejection_kind AS "rejectionKind",coalesce(te.expired,false) AS expired,
      to_char(a.recorded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
    FROM patient_transfer.audit_logs a LEFT JOIN patient_transfer.users u ON u.id=a.actor_id
    LEFT JOIN patient_transfer.bookings b ON a.entity_type='booking' AND b.id=a.entity_id
    LEFT JOIN LATERAL(SELECT e.from_status,e.to_status,e.command_data->>'rejectionKind' AS rejection_kind,e.command_data->>'expired'='true' AS expired
      FROM patient_transfer.trip_events e WHERE a.entity_type='booking' AND e.booking_id=a.entity_id AND e.command=a.action
        AND e.recorded_at=a.recorded_at AND e.actor_id IS NOT DISTINCT FROM a.actor_id LIMIT 1) te ON true
    WHERE ($2::timestamptz IS NULL OR (a.recorded_at,a.id)<($2::timestamptz,$3::uuid))
    ORDER BY a.recorded_at DESC,a.id DESC LIMIT ${limit+1}`,[ADMIN_ENTITIES,after?.at??null,after?.id??null])
  const page=rows.slice(0,limit),last=page.at(-1)
  return {events:page.map(({rejectionKind,expired,...rest})=>{const row={...rest};delete row.cursor_at;return {...row,
      ...(row.entityType==='booking'?{endReason:tripEndReason({...row,rejectionKind,expired})}:{reference:undefined,fromStatus:undefined,toStatus:undefined})}}),
    nextCursor:rows.length>limit?Buffer.from(`${last.cursor_at}|${last.id}`).toString('base64url'):null}
}
