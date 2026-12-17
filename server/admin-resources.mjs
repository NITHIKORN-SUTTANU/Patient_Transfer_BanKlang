import { check, fields, text, uuid } from './errors.mjs'
import { addDays, bangkokDay, DAILY_HORIZON_DAYS, ensureDailyWindows } from './daily-hours.mjs'

const kinds=['vehicles','drivers']
const iso=value=>value?.toISOString()
function kindKey(kind) { check(kinds.includes(kind),404,'Resource type not found');return kind==='vehicles'?'vehicle_id':'driver_id' }
function snapshot(row,kind) {
  return {id:row.id,name:row.name,active:row.active,capabilities:row.capabilities,revision:Number(row.revision),locationId:row.location_id,availableAt:iso(row.available_at),
    ...(kind==='vehicles'?{plate:row.plate,vehicleType:row.vehicle_type}:{userId:row.user_id,phone:row.phone,dailyStartTime:row.daily_starts?String(row.daily_starts).slice(0,5):null,dailyEndTime:row.daily_ends?String(row.daily_ends).slice(0,5):null})}
}
export async function resourceRow(client,kind,id,lock=false) {
  kindKey(kind)
  const {rows:[row]}=await client.query(kind==='vehicles'
    ?`SELECT v.*,to_json(v.capabilities) AS capabilities FROM patient_transfer.vehicles v WHERE id=$1 AND deleted_at IS NULL ${lock?'FOR UPDATE':''}`
    :`SELECT d.*,to_json(d.capabilities) AS capabilities,u.display_name AS name FROM patient_transfer.drivers d JOIN patient_transfer.users u ON u.id=d.user_id WHERE d.id=$1 AND d.deleted_at IS NULL ${lock?'FOR UPDATE OF d':''}`,[uuid(id)])
  check(row,404,'Resource not found')
  return row
}
async function audit(client,user,action,entityType,id,before,after,reason,now) {
  await client.query(`INSERT INTO patient_transfer.audit_logs(actor_id,action,entity_type,entity_id,reason,recorded_at,before_data,after_data)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[user.id,action,entityType,id,reason,now,before,after])
}
function timestamp(value,label) {
  check(typeof value==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value)),400,`Explicit timezone required for ${label}`)
  return value
}
export async function saveResource(client,user,kind,body,now,id) {
  check(user.role==='admin',403,'Administrator authority required')
  const key=kindKey(kind)
  const common=['name','active','reason',...(kind==='vehicles'?['plate','vehicleType','capabilities']:['userId','phone'])]
  const required=[...common,...(id?['expectedRevision']:['locationId','availableAt','initialPositionConfirmed'])]
  fields(body,[...required,...(id?['locationId','availableAt','initialPositionConfirmed']:[]),...(kind==='drivers'?['capabilities',...(id?['sameDriverConfirmed']:[])]:[])],required)
  const name=text(body.name,'resource name',120),reason=text(body.reason,'reason',1000)
  const plate=kind==='vehicles'?text(body.plate,'plate',120):undefined
  const vehicleType=kind==='vehicles'?text(body.vehicleType,'vehicle type',120):undefined
  check(typeof body.active==='boolean',400,'Resource status required')
  if(kind==='vehicles') check(Array.isArray(body.capabilities)&&body.capabilities.length>0&&body.capabilities.length<=3&&body.capabilities.every(value=>['standard','wheelchair','stretcher'].includes(value))&&new Set(body.capabilities).size===body.capabilities.length,400,'Invalid resource capabilities')
  const capabilities=kind==='vehicles'?[...body.capabilities].sort():null
  const typeCapabilities={'ทั่วไป':['standard'],EMS:['standard','stretcher','wheelchair']}[vehicleType]
  check(!typeCapabilities||JSON.stringify(typeCapabilities)===JSON.stringify(capabilities),400,'Capabilities do not match vehicle type')
  const previous=id?await resourceRow(client,kind,id,true):null
  let locationId=body.locationId,availableAt=body.availableAt
  if(previous) {
    // Home base (where the scheduler expects it each morning, FR-020): editable with no current or
    // future work. Ready-from time: only matters before the first trip, so editable while never used.
    const locationChanged=Object.hasOwn(body,'locationId')&&body.locationId!==previous.location_id
    const timeChanged=Object.hasOwn(body,'availableAt')&&Date.parse(timestamp(body.availableAt,'initial availability'))!==previous.available_at.getTime()
    if(locationChanged||timeChanged) check(body.initialPositionConfirmed===true,400,'Verified initial position required')
    if(locationChanged) {
      uuid(body.locationId)
      const {rowCount}=await client.query("SELECT 1 FROM patient_transfer.locations WHERE id=$1 AND active AND kind IN ('depot','hospital')",[body.locationId])
      check(rowCount,422,'Active depot or hospital initial location required')
      check(!(await unfinishedWork(client,kind,previous.id)),409,'Resource has current or future work; reassign it first',{code:'RESOURCE_UNFINISHED_WORK'})
    }
    if(timeChanged) {
      const {rowCount:used}=await client.query(`SELECT 1 FROM patient_transfer.schedules WHERE ${key}=$1
        UNION ALL SELECT 1 FROM patient_transfer.resource_holds WHERE ${key}=$1 LIMIT 1`,[previous.id])
      check(!used,409,'Ready-from time can only change before the first trip',{code:'RESOURCE_ALREADY_USED'})
    }
    locationId=locationChanged?body.locationId:previous.location_id
    availableAt=timeChanged?body.availableAt:previous.available_at
    check(Number.isSafeInteger(body.expectedRevision)&&body.expectedRevision===Number(previous.revision),409,'Resource changed; reload revision')
    const identityChanged=kind==='vehicles'?plate!==previous.plate:body.userId!==previous.user_id
    const critical=identityChanged||previous.active&&!body.active||(kind==='vehicles'&&JSON.stringify([...previous.capabilities].sort())!==JSON.stringify(capabilities))
    if(critical) {
      const {rowCount}=await client.query(`SELECT 1 FROM patient_transfer.schedules s JOIN patient_transfer.bookings b ON b.id=s.booking_id
        WHERE s.${key}=$1 AND s.committed AND s.released_at IS NULL AND b.status NOT IN ('COMPLETED','CANCELLED','REJECTED','ABORTED')`,[id])
      check(!rowCount,409,'Resource has unfinished operational work',{code:'RESOURCE_UNFINISHED_WORK'})
    }
    if(kind==='drivers'&&identityChanged) {
      const {rowCount}=await client.query('SELECT 1 FROM patient_transfer.resource_holds WHERE driver_id=$1 AND ends_at IS NULL',[id])
      check(!rowCount,409,'Driver has unresolved readiness holds',{code:'RESOURCE_HELD'})
      check(body.sameDriverConfirmed===true,400,'Confirm that the linked account belongs to the same physical driver')
    }
  } else {
    uuid(body.locationId);timestamp(body.availableAt,'initial availability')
    check(body.initialPositionConfirmed===true,400,'Verified initial position required')
    const {rowCount}=await client.query("SELECT 1 FROM patient_transfer.locations WHERE id=$1 AND active AND kind IN ('depot','hospital')",[body.locationId])
    check(rowCount,422,'Active depot or hospital initial location required')
  }
  let saved
  if(kind==='vehicles') {
    const {rowCount:duplicate}=await client.query('SELECT 1 FROM patient_transfer.vehicles WHERE lower(plate)=lower($1) AND deleted_at IS NULL AND ($2::uuid IS NULL OR id<>$2)',[plate,id??null])
    check(!duplicate,409,'Vehicle plate already in use',{code:'PLATE_IN_USE'})
    const values=[name,plate,vehicleType,capabilities,body.active]
    const result=id?await client.query(`UPDATE patient_transfer.vehicles SET name=$1,plate=$2,vehicle_type=$3,capabilities=$4,active=$5,location_id=$7,available_at=$8 WHERE id=$6 RETURNING *,to_json(capabilities) AS capabilities`,[...values,id,locationId,availableAt])
      :await client.query(`INSERT INTO patient_transfer.vehicles(name,plate,vehicle_type,capabilities,active,location_id,available_at) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *,to_json(capabilities) AS capabilities`,[...values,locationId,availableAt])
    saved=result.rows[0]
  } else {
    const userId=uuid(body.userId)
    const {rows:[account]}=await client.query('SELECT id,role,active FROM patient_transfer.users WHERE id=$1 AND deleted_at IS NULL FOR SHARE',[userId])
    check(account?.role==='driver'&&(!body.active||account.active),422,'An eligible driver account is required')
    const {rowCount:linked}=await client.query('SELECT 1 FROM patient_transfer.drivers WHERE user_id=$1 AND deleted_at IS NULL AND ($2::uuid IS NULL OR id<>$2)',[userId,id??null])
    check(!linked,409,'Account already linked to another driver',{code:'DRIVER_ALREADY_LINKED'})
    check(typeof body.phone==='string',400,'Driver contact phone required')
    const phone=body.phone.replace(/[\s-]/g,'').replace(/^\+66/,'0')
    check(/^0[0-9]{8,9}$/.test(phone),400,'Invalid driver contact phone')
    const values=[userId,phone,body.active]
    const result=id?await client.query('UPDATE patient_transfer.drivers SET user_id=$1,phone=$2,active=$3,location_id=$5,available_at=$6 WHERE id=$4 RETURNING id',[...values,id,locationId,availableAt])
      :await client.query('INSERT INTO patient_transfer.drivers(user_id,phone,active,location_id,available_at) VALUES($1,$2,$3,$4,$5) RETURNING id',[...values,locationId,availableAt])
    await client.query('UPDATE patient_transfer.users SET display_name=$2 WHERE id=$1 AND display_name<>$2',[userId,name])
    saved=await resourceRow(client,kind,result.rows[0].id)
  }
  // A changed home base is a verified position from now on; otherwise the last dispatcher
  // confirmation after the previous trip would still set where the next day starts.
  if(previous&&locationId!==previous.location_id)
    await client.query(`INSERT INTO patient_transfer.resource_position_updates(${key},location_id,confirmed_by,confirmed_at,reason) VALUES($1,$2,$3,$4,$5)`,[saved.id,locationId,user.id,now,reason])
  const after=snapshot(saved,kind)
  await audit(client,user,id?'UPDATE_RESOURCE':'CREATE_RESOURCE',kind,saved.id,previous?snapshot(previous,kind):null,
    previous&&kind==='drivers'&&previous.user_id!==saved.user_id?{...after,sameDriverConfirmed:true}:after,reason,now)
  return after
}

// Work a vehicle or driver still has: an unreleased schedule (proposed or committed) of a booking
// that has not ended, or a readiness hold not yet confirmed.
export async function unfinishedWork(client,kind,id) {
  const key=kindKey(kind)
  const {rowCount}=await client.query(`SELECT 1 FROM patient_transfer.schedules s JOIN patient_transfer.bookings b ON b.id=s.booking_id
      WHERE s.${key}=$1 AND s.released_at IS NULL AND b.status NOT IN ('COMPLETED','CANCELLED','REJECTED','ABORTED')
    UNION ALL SELECT 1 FROM patient_transfer.resource_holds WHERE ${key}=$1 AND ends_at IS NULL LIMIT 1`,[id])
  return rowCount>0
}
// FR-044 delete: refused while the vehicle or driver has current or future work. Never used in any
// booking: removed with its windows and position confirmations. Only finished work: hidden (turned off,
// marked deleted, future windows removed) so trip history keeps it, and its plate or account link is
// freed for a new record. A driver's login account is kept either way. Audit keeps the record.
export async function deleteResource(client,user,kind,id,body,now) {
  check(user.role==='admin',403,'Administrator authority required')
  const key=kindKey(kind)
  fields(body,['expectedRevision','reason'],['expectedRevision','reason'])
  const reason=text(body.reason,'reason',1000)
  const previous=await resourceRow(client,kind,id,true)
  check(Number.isSafeInteger(body.expectedRevision)&&body.expectedRevision===Number(previous.revision),409,'Resource changed; reload revision')
  check(!(await unfinishedWork(client,kind,previous.id)),409,'Resource has current or future work; reassign it first',{code:'RESOURCE_UNFINISHED_WORK'})
  const {rowCount:used}=await client.query(`SELECT 1 FROM patient_transfer.schedules WHERE ${key}=$1
    UNION ALL SELECT 1 FROM patient_transfer.resource_holds WHERE ${key}=$1 LIMIT 1`,[previous.id])
  if(used) {
    await client.query(`DELETE FROM patient_transfer.availability_windows WHERE ${key}=$1 AND ends_at>$2`,[previous.id,now])
    await client.query(`UPDATE patient_transfer.${kind} SET active=false,deleted_at=$2 WHERE id=$1`,[previous.id,now])
  } else {
    await client.query(`DELETE FROM patient_transfer.availability_windows WHERE ${key}=$1`,[previous.id])
    await client.query(`DELETE FROM patient_transfer.resource_position_updates WHERE ${key}=$1`,[previous.id])
    await client.query(`DELETE FROM patient_transfer.${kind} WHERE id=$1`,[previous.id])
  }
  if(kind==='drivers') {
    await client.query('UPDATE patient_transfer.auth_sessions SET revoked_at=coalesce(revoked_at,$2) WHERE user_id=$1',[previous.user_id,now])
    await client.query('UPDATE patient_transfer.users SET access_version=access_version+1 WHERE id=$1',[previous.user_id])
  }
  await audit(client,user,'DELETE_RESOURCE',kind,previous.id,snapshot(previous,kind),used?{deletedAt:new Date(now).toISOString(),historyKept:true}:null,reason,now)
  return {id:previous.id,deleted:true,historyKept:!!used}
}

// pg reads a date column as local midnight; keep the calendar day as written.
const localDate=value=>value?`${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`:null
function windowSnapshot(row) {return {id:row.id,vehicleId:row.vehicle_id,driverId:row.driver_id,startsAt:iso(row.starts_at),endsAt:iso(row.ends_at),retiredAt:iso(row.retired_at)??null,revision:Number(row.revision),dailyOn:localDate(row.daily_on)}}
export async function listWindows(client,user,now) {
  check(user.role==='admin',403,'Administrator authority required')
  const {rows}=await client.query('SELECT * FROM patient_transfer.availability_windows WHERE retired_at IS NULL ORDER BY starts_at,id')
  // FR-055 days off: a closed generated day from today on, with the reason given when it was closed.
  const {rows:off}=await client.query(`SELECT w.id,w.driver_id,to_char(w.daily_on,'YYYY-MM-DD') AS day,
      (SELECT a.reason FROM patient_transfer.audit_logs a WHERE a.entity_id=w.id AND a.action IN ('SET_DAY_OFF','RETIRE_AVAILABILITY') ORDER BY a.recorded_at DESC LIMIT 1) AS reason
    FROM patient_transfer.availability_windows w WHERE w.daily_on>=$1::date AND w.retired_at IS NOT NULL ORDER BY w.daily_on,w.id`,[bangkokDay(now)])
  return {windows:rows.map(windowSnapshot),daysOff:off.map(row=>({id:row.id,driverId:row.driver_id,date:row.day,reason:row.reason??null}))}
}
// FR-055: standing daily working hours (Bangkok time, no end date). Saving them reshapes
// the driver's generated windows that have not started yet, keeps closed days (days off) closed
// and keeps any day an unfinished assignment still needs, then creates the days ahead.
// Clearing removes the open generated days, so setting hours again creates them anew.
function clockTime(value,label) {
  check(typeof value==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(value),400,`Invalid ${label}`)
  return value
}
export async function saveDailyHours(client,user,body,now,{kind,resourceId}) {
  check(user.role==='admin',403,'Administrator authority required')
  check(kind==='drivers',404,'Daily working hours apply to drivers only')
  const clear=body?.clear===true
  fields(body,['expectedResourceRevision','startTime','endTime','clear','reason'],['expectedResourceRevision','reason',...(clear?['clear']:['startTime','endTime'])])
  check(!clear||(body.startTime===undefined&&body.endTime===undefined),400,'Clearing takes no times')
  check(body.clear===undefined||typeof body.clear==='boolean',400,'Invalid clear flag')
  const reason=text(body.reason,'reason',1000)
  const startTime=clear?null:clockTime(body.startTime,'start time'),endTime=clear?null:clockTime(body.endTime,'end time')
  if(!clear) check(endTime>startTime,400,'Daily end must follow start',{code:'DAILY_TIME_ORDER'})
  const resource=await resourceRow(client,kind,resourceId,true)
  check(Number.isSafeInteger(body.expectedResourceRevision)&&body.expectedResourceRevision===Number(resource.revision),409,'Resource changed; reload revision')
  const hhmm=value=>value?String(value).slice(0,5):null
  const before={startTime:hhmm(resource.daily_starts),endTime:hhmm(resource.daily_ends)}
  await client.query('UPDATE patient_transfer.drivers SET daily_starts=$2,daily_ends=$3 WHERE id=$1',[resourceId,startTime,endTime])
  const {rows:upcoming}=await client.query(`SELECT id,daily_on FROM patient_transfer.availability_windows
    WHERE driver_id=$1 AND daily_on IS NOT NULL AND retired_at IS NULL AND starts_at>$2 ORDER BY daily_on`,[resourceId,now])
  let changed=0,kept=0
  for(const row of upcoming) {
    await client.query('SAVEPOINT daily_window')
    try {
      if(clear) await client.query('DELETE FROM patient_transfer.availability_windows WHERE id=$1',[row.id])
      else await client.query(`UPDATE patient_transfer.availability_windows SET starts_at=($2::date+$3::time) AT TIME ZONE 'Asia/Bangkok',
        ends_at=($2::date+$4::time) AT TIME ZONE 'Asia/Bangkok' WHERE id=$1`,[row.id,row.daily_on,startTime,endTime])
      await client.query('RELEASE SAVEPOINT daily_window');changed++
    } catch(error) {
      await client.query('ROLLBACK TO SAVEPOINT daily_window')
      if(error.code!=='23514') throw error
      kept++
    }
  }
  const created=clear?0:await ensureDailyWindows(client,now,{driverId:resourceId})
  const after={startTime,endTime,changed,created,kept}
  await audit(client,user,'SET_DAILY_HOURS',kind,resourceId,before,after,reason,now)
  const current=await resourceRow(client,kind,resourceId)
  return {driverId:resourceId,...after,resourceRevision:Number(current.revision)}
}
// FR-055 days off: the administrator picks Bangkok dates (today to the end of the 60-day horizon).
// Adding closes each date's generated window, so it is never re-created; removing reopens it with
// the current daily hours. A date an unfinished assignment still needs is refused and named in
// `blocked`; a day covered by an administrator-added window is cut out of it; a day without any
// working hours yet is recorded as a closed day, so it stays off once daily hours are set.
// `skipped` names dates that already were (or, when removing, were not) days off.
const realDay=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(`${value}T00:00:00Z`))&&new Date(`${value}T00:00:00Z`).toISOString().slice(0,10)===value
// A day whose hours come from an administrator-added window (not the daily hours) is taken out
// of that window: the parts before and after the Bangkok day stay as new windows, the window is
// retired and a closed daily row for the day records the day off (so it is listed, never
// generated and can be reopened). An unfinished assignment on that day refuses it (blocked).
async function dayOffFromCoveringWindows(client,user,resourceId,day,reason,now) {
  const dayStart=new Date(`${day}T00:00:00+07:00`),dayEnd=new Date(`${addDays(day,1)}T00:00:00+07:00`)
  const {rows:covering}=await client.query(`SELECT * FROM patient_transfer.availability_windows WHERE driver_id=$1 AND retired_at IS NULL
    AND daily_on IS NULL AND starts_at<$3 AND ends_at>$2 ORDER BY starts_at,id FOR UPDATE`,[resourceId,dayStart,dayEnd])
  if(!covering.length) {
    // No working hours that day yet (e.g. daily hours not set): record the day off anyway, so it is
    // listed now and stays off when daily hours are set later (a day with any row is never generated).
    const {rows:[driver]}=await client.query('SELECT daily_starts,daily_ends FROM patient_transfer.drivers WHERE id=$1',[resourceId])
    const {rows:[marker]}=await client.query(`INSERT INTO patient_transfer.availability_windows(driver_id,starts_at,ends_at,daily_on,retired_at)
      VALUES($1,COALESCE(($2::date+$3::time) AT TIME ZONE 'Asia/Bangkok',$5),COALESCE(($2::date+$4::time) AT TIME ZONE 'Asia/Bangkok',$6),$2::date,$7) RETURNING *`,
      [resourceId,day,driver.daily_starts,driver.daily_ends,dayStart,dayEnd,now])
    await audit(client,user,'SET_DAY_OFF','drivers',marker.id,null,windowSnapshot(marker),reason,now)
    return 'added'
  }
  await client.query('SAVEPOINT day_off_split')
  try {
    let from=null,until=null
    for(const window of covering) {
      if(window.starts_at<dayStart) await client.query('INSERT INTO patient_transfer.availability_windows(driver_id,starts_at,ends_at) VALUES($1,$2,$3)',[resourceId,window.starts_at,dayStart])
      if(window.ends_at>dayEnd) await client.query('INSERT INTO patient_transfer.availability_windows(driver_id,starts_at,ends_at) VALUES($1,$2,$3)',[resourceId,dayEnd,window.ends_at])
      await client.query('UPDATE patient_transfer.availability_windows SET retired_at=$2 WHERE id=$1',[window.id,now])
      const start=window.starts_at>dayStart?window.starts_at:dayStart,end=window.ends_at<dayEnd?window.ends_at:dayEnd
      if(!from||start<from) from=start
      if(!until||end>until) until=end
    }
    const {rows:[marker]}=await client.query(`INSERT INTO patient_transfer.availability_windows(driver_id,starts_at,ends_at,daily_on,retired_at)
      VALUES($1,$2,$3,$4::date,$5) RETURNING *`,[resourceId,from,until,day,now])
    await client.query('RELEASE SAVEPOINT day_off_split')
    await audit(client,user,'SET_DAY_OFF','drivers',marker.id,{windows:covering.map(windowSnapshot)},windowSnapshot(marker),reason,now)
    return 'added'
  } catch(error) {
    await client.query('ROLLBACK TO SAVEPOINT day_off_split')
    if(error.code!=='23514') throw error
    return 'blocked'
  }
}
export async function saveDaysOff(client,user,body,now,{kind,resourceId,remove=false}) {
  check(user.role==='admin',403,'Administrator authority required')
  check(kind==='drivers',404,'Days off apply to drivers only')
  fields(body,['expectedResourceRevision','dates','reason'],['expectedResourceRevision','dates','reason'])
  const reason=text(body.reason,'reason',1000)
  const today=bangkokDay(now),last=addDays(today,DAILY_HORIZON_DAYS-1)
  check(Array.isArray(body.dates)&&body.dates.length>0&&body.dates.length<=DAILY_HORIZON_DAYS&&new Set(body.dates).size===body.dates.length
    &&body.dates.every(day=>realDay(day)&&day>=today&&day<=last),400,'Days off must be distinct dates from today within 60 days',{code:'DAY_OFF_RANGE'})
  const dates=[...body.dates].sort()
  const resource=await resourceRow(client,kind,resourceId,true)
  check(Number.isSafeInteger(body.expectedResourceRevision)&&body.expectedResourceRevision===Number(resource.revision),409,'Resource changed; reload revision')
  if(!remove) await ensureDailyWindows(client,now,{driverId:resourceId})
  const done=[],blocked=[],skipped=[]
  for(const day of dates) {
    const {rows:[row]}=await client.query('SELECT * FROM patient_transfer.availability_windows WHERE driver_id=$1 AND daily_on=$2::date FOR UPDATE',[resourceId,day])
    if(!row&&!remove) {
      const result=await dayOffFromCoveringWindows(client,user,resourceId,day,reason,now)
      ;(result==='added'?done:result==='blocked'?blocked:skipped).push(day);continue
    }
    if(!row||(remove?!row.retired_at:!!row.retired_at)) {skipped.push(day);continue}
    if(remove&&!resource.daily_starts) {
      // No daily hours: a day off recorded before any hours existed has nothing to reopen, so it is deleted;
      // one cut out of an administrator-added window gets that part of the window back.
      const {rows:[origin]}=await client.query(`SELECT before_data FROM patient_transfer.audit_logs WHERE entity_id=$1 AND action IN ('SET_DAY_OFF','RETIRE_AVAILABILITY')
        ORDER BY recorded_at DESC LIMIT 1`,[row.id])
      if(origin&&origin.before_data===null) {
        await client.query('DELETE FROM patient_transfer.availability_windows WHERE id=$1',[row.id])
        await audit(client,user,'REMOVE_DAY_OFF','drivers',row.id,windowSnapshot(row),null,reason,now)
        done.push(day);continue
      }
    }
    await client.query('SAVEPOINT day_off')
    try {
      const {rows:[saved]}=remove
        ?await client.query(`UPDATE patient_transfer.availability_windows w SET retired_at=NULL,
            starts_at=COALESCE((w.daily_on+d.daily_starts) AT TIME ZONE 'Asia/Bangkok',w.starts_at),ends_at=COALESCE((w.daily_on+d.daily_ends) AT TIME ZONE 'Asia/Bangkok',w.ends_at)
            FROM patient_transfer.drivers d WHERE w.id=$1 AND d.id=w.driver_id RETURNING w.*`,[row.id])
        :await client.query('UPDATE patient_transfer.availability_windows SET retired_at=$2 WHERE id=$1 RETURNING *',[row.id,now])
      await client.query('RELEASE SAVEPOINT day_off')
      await audit(client,user,remove?'REMOVE_DAY_OFF':'SET_DAY_OFF',kind,saved.id,windowSnapshot(row),windowSnapshot(saved),reason,now)
      done.push(day)
    } catch(error) {
      await client.query('ROLLBACK TO SAVEPOINT day_off')
      if(error.code!=='23514') throw error
      blocked.push(day)
    }
  }
  const current=await resourceRow(client,kind,resourceId)
  return {driverId:resourceId,[remove?'removed':'added']:done,blocked,skipped,resourceRevision:Number(current.revision)}
}
export async function saveWindow(client,user,body,now,{kind,resourceId,id,retire=false}) {
  check(user.role==='admin',403,'Administrator authority required')
  fields(body,['expectedResourceRevision','expectedRevision','startsAt','endsAt','reason'],['expectedResourceRevision','reason',...(id?['expectedRevision']:[]),...(!retire?['startsAt','endsAt']:[])])
  const reason=text(body.reason,'reason',1000)
  let previous
  if(id) {
    const {rows:[row]}=await client.query('SELECT * FROM patient_transfer.availability_windows WHERE id=$1 FOR UPDATE',[uuid(id)])
    check(row,404,'Availability window not found')
    check(!row.retired_at&&Number.isSafeInteger(body.expectedRevision)&&body.expectedRevision===Number(row.revision),409,'Availability window changed; reload revision')
    previous=row;kind=row.vehicle_id?'vehicles':'drivers';resourceId=row.vehicle_id??row.driver_id
  }
  const key=kindKey(kind),resource=await resourceRow(client,kind,resourceId,true)
  check(Number.isSafeInteger(body.expectedResourceRevision)&&body.expectedResourceRevision===Number(resource.revision),409,'Resource changed; reload revision')
  if(!retire) {
    timestamp(body.startsAt,'window start');timestamp(body.endsAt,'window end')
    check(Date.parse(body.endsAt)>Date.parse(body.startsAt),400,'Window end must follow start')
  }
  let saved
  try {
    const result=retire?await client.query('UPDATE patient_transfer.availability_windows SET retired_at=$2 WHERE id=$1 RETURNING *',[id,now])
      :id?await client.query('UPDATE patient_transfer.availability_windows SET starts_at=$2,ends_at=$3 WHERE id=$1 RETURNING *',[id,body.startsAt,body.endsAt])
      :await client.query(`INSERT INTO patient_transfer.availability_windows(${key},starts_at,ends_at) VALUES($1,$2,$3) RETURNING *`,[resourceId,body.startsAt,body.endsAt])
    saved=result.rows[0]
  } catch(error) {
    if(error.code==='23514') check(false,409,'Availability is required by unfinished assignments',{code:'ASSIGNMENT_WINDOW_REQUIRED'})
    throw error
  }
  const after=windowSnapshot(saved)
  await audit(client,user,retire?'RETIRE_AVAILABILITY':id?'UPDATE_AVAILABILITY':'CREATE_AVAILABILITY',kind,saved.id,previous?windowSnapshot(previous):null,after,reason,now)
  const current=await resourceRow(client,kind,resourceId)
  return {...after,resourceRevision:Number(current.revision)}
}
