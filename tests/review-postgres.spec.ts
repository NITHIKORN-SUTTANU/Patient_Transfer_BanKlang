import {randomUUID} from 'node:crypto'
import {test,expect} from '@playwright/test'
import {startOperationalTestApi,ids} from './helpers/operational-postgres'
import {syntheticPassword} from './helpers/admin-postgres.mjs'

test.beforeEach(()=>test.skip(!process.env.DATABASE_TEST_ADMIN_URL,'Local PostgreSQL required'))
test.use({actionTimeout:10000})
test('dispatcher review API scopes duplicate warnings and appends verification corrections',async()=>{
 test.setTimeout(60000)
 const f=await startOperationalTestApi()
 try{
  const a=await f.requested(),b=await f.requested(),nameOnly=await f.requested()
  await f.pool.query("UPDATE patient_transfer.bookings SET contact_phone='0811111111' WHERE id=$1",[nameOnly.id])
  // Independent requester, same normalized transport identity; no citizen-facing lookup.
  const other=randomUUID();await f.pool.query("INSERT INTO patient_transfer.users(id,role,display_name) VALUES($1,'citizen','Synthetic other requester')",[other])
  const consent=randomUUID();await f.pool.query("INSERT INTO patient_transfer.consent_records(id,user_id,accepted,notice_version) VALUES($1,$2,true,'development-v1')",[consent,other])
  await f.pool.query('UPDATE patient_transfer.bookings SET requester_id=$1,consent_id=$2,patient_name=$3 WHERE id=$4',[other,consent,'  '+a.patientName+'  ',b.id])
  // A matching name alone, from another requester with another phone, is not the same person.
  const stranger=randomUUID(),strangerConsent=randomUUID()
  await f.pool.query("INSERT INTO patient_transfer.users(id,role,display_name) VALUES($1,'citizen','Synthetic stranger')",[stranger])
  await f.pool.query("INSERT INTO patient_transfer.consent_records(id,user_id,accepted,notice_version) VALUES($1,$2,true,'development-v1')",[strangerConsent,stranger])
  await f.pool.query('UPDATE patient_transfer.bookings SET requester_id=$1,consent_id=$2 WHERE id=$3',[stranger,strangerConsent,nameOnly.id])
  let review=await f.request(`/bookings/${a.id}/review`)
  expect(review.duplicates.map((r:{id:string})=>r.id)).toEqual([b.id]);expect(review.duplicates[0].reasons).toEqual(['same_patient_day'])
  expect(Object.keys(review.duplicates[0]).sort()).toEqual(['appointmentAt','direction','hospitalName','id','reasons','reference','status'])
  expect(JSON.stringify(review)).not.toContain(a.contactPhone)
  for(const role of ['admin','driver','citizen']){
   await f.request(`/bookings/${a.id}/review`,role,undefined,403)
   await f.request(`/bookings/${a.id}/verification`,role,{eventId:randomUUID(),expectedLatestId:null,outcome:'confirmed',notes:''},403)
  }
  const before=await f.get(a.id),counts=async()=> (await f.pool.query('SELECT (SELECT count(*) FROM patient_transfer.trip_events) AS events,(SELECT count(*) FROM patient_transfer.notifications) AS messages')).rows[0]
  const initialCounts=await counts()
  const verificationPath=`/bookings/${a.id}/verification`
  await f.request(verificationPath,'dispatcher',{eventId:randomUUID(),expectedLatestId:null,outcome:'unreachable',notes:'โทรตรวจสอบจุดรับ ยังติดต่อไม่ได้'})
  review=await f.request(`/bookings/${a.id}/review`);expect(review.history).toHaveLength(1)
  const first=review.history[0]
  await f.request(verificationPath,'dispatcher',{eventId:randomUUID(),expectedLatestId:first.id,correctsId:first.id,outcome:'confirmed',notes:'ติดต่อได้และยืนยันจุดรับแล้ว แก้ไขผลเดิม'})
  review=await f.request(`/bookings/${a.id}/review`)
  expect(review.history).toHaveLength(2);expect(review.history[0].correctsId).toBe(first.id);expect(review.history[1]).toEqual(first)
  expect(await f.get(a.id)).toEqual(before);expect(await counts()).toEqual(initialCounts)
  await expect(f.pool.query('UPDATE patient_transfer.verification_logs SET notes=$1 WHERE id=$2',['overwrite',first.id])).rejects.toThrow('append-only')
  await expect(f.pool.query('DELETE FROM patient_transfer.verification_logs WHERE id=$1',[first.id])).rejects.toThrow('append-only')
  const admin=await f.request('/admin/audit','admin');expect(JSON.stringify(admin)).not.toContain(first.notes)
 }finally{await f.close()}
})

test('same-profile matches differing contacts; stale/replayed/concurrent writes are safe, paginated and atomic',async()=>{
 test.setTimeout(60000)
 const f=await startOperationalTestApi()
 try{
  const a=await f.requested(),b=await f.requested('12:00')
  const consent=await f.request('/consents','citizen',{accepted:true,noticeVersion:'development-v1'},201)
  const profile=await f.request('/profiles','citizen',{consentId:consent.id,patientName:'โปรไฟล์ทดสอบ',contactPhone:'0800000000',mobility:'standard',villageId:ids.village,pickupAddress:'จุดรับทดสอบ',latitude:18.59,longitude:99.05,landmark:'',assistance:[]},201)
  await f.pool.query('UPDATE patient_transfer.bookings SET patient_profile_id=$1 WHERE id=ANY($2::uuid[])',[profile.id,[a.id,b.id]])
  // FR-068: the same person's other booking that day counts at any hour; a second patient on the same profile does not.
  expect((await f.request(`/bookings/${a.id}/review`)).duplicates.map((r:{id:string;reasons:string[]})=>[r.id,r.reasons])).toEqual([[b.id,['same_patient_day']]])
  await f.pool.query("UPDATE patient_transfer.bookings SET patient_name='ผู้ป่วยอีกคน' WHERE id=$1",[b.id])
  expect((await f.request(`/bookings/${a.id}/review`)).duplicates).toEqual([])
  await f.pool.query("UPDATE patient_transfer.bookings SET appointment_at=$1,contact_phone='0811111111' WHERE id=$2",[a.appointmentAt,b.id])
  expect((await f.request(`/bookings/${a.id}/review`)).duplicates[0].reasons).toEqual(['same_profile_appointment'])
  const path=`/bookings/${a.id}/verification`,body={eventId:randomUUID(),expectedLatestId:null,outcome:'requester_declined',notes:'ไม่ประสงค์ให้ตรวจสอบเพิ่มเติม'}
  await f.request(path,'dispatcher',{...body,recordedAt:'2000-01-01'},400)
  await f.request(path,'dispatcher',{...body,outcome:'auto_reject'},400)
  await f.request(path,'dispatcher',{...body,notes:'ก'.repeat(1001)},400)
  await f.request(path,'dispatcher',body);await f.request(path,'dispatcher',body)
  await f.request(path,'dispatcher',{...body,notes:'changed'},409)
  await f.request(path,'dispatcher',{...body,eventId:randomUUID()},409)
  let latest=body.eventId
  for(let i=0;i<51;i++){
   const id=randomUUID();await f.request(path,'dispatcher',{eventId:id,expectedLatestId:latest,outcome:'confirmed',notes:`ตรวจสอบ ${i}`});latest=id
  }
  const page=await f.request(`/bookings/${a.id}/review`),older=await f.request(`/bookings/${a.id}/review?cursor=${page.nextCursor}`)
  expect(page.history).toHaveLength(50);expect(older.history).toHaveLength(2);expect(new Set([...page.history,...older.history].map(r=>r.id)).size).toBe(52)
  await f.request(`/bookings/${b.id}/review?cursor=${page.nextCursor}`,'dispatcher',undefined,400)
  const login=await fetch(`${f.base}/api/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'synthetic-dispatcher',password:syntheticPassword})}),token=(await login.json()).token
  const responses=await Promise.all([0,1].map(async()=> (await fetch(`${f.base}/api${path}`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({eventId:randomUUID(),expectedLatestId:latest,outcome:'unreachable',notes:'concurrent'})})).status))
  expect(responses.sort()).toEqual([200,409])
  // Late audit failure rolls back the verification row as well.
  const current=await f.request(`/bookings/${a.id}/review`),failureId=randomUUID()
  await f.pool.query(`CREATE FUNCTION patient_transfer.reject_verification_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='RECORD_VERIFICATION' THEN RAISE EXCEPTION 'injected audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_verification_test BEFORE INSERT ON patient_transfer.audit_logs FOR EACH ROW EXECUTE FUNCTION patient_transfer.reject_verification_test()`)
  await f.request(path,'dispatcher',{eventId:failureId,expectedLatestId:current.latestId,outcome:'confirmed',notes:''},500)
  expect((await f.pool.query('SELECT 1 FROM patient_transfer.verification_logs WHERE id=$1',[failureId])).rowCount).toBe(0)
  await f.pool.query("UPDATE patient_transfer.users SET active=false WHERE role='dispatcher'")
  await f.request(`/bookings/${a.id}/review`,'dispatcher',undefined,401)
 }finally{await f.close()}
})

test('FR-068 same patient, same Bangkok day and same direction is flagged to the requester and dispatcher; nothing else is',async()=>{
 test.setTimeout(60000)
 const f=await startOperationalTestApi()
 try{
  const first=await f.requested('09:00'),second=await f.requested('12:00')
  const ask=(extra:Record<string,unknown>={},role='citizen',status=200)=>f.request('/bookings/same-day',role,{patientName:`  ${first.patientName} `,date:'2030-01-15',direction:'TO_HOSPITAL',...extra},status)
  const found=async(extra:Record<string,unknown>={})=>(await ask(extra)).bookings.map((row:{id:string})=>row.id)
  const flagged=async()=>(await f.request(`/bookings/${first.id}/review`)).duplicates.map((row:{id:string})=>row.id)
  expect(await found()).toEqual([first.id,second.id]);expect(await flagged()).toEqual([second.id])
  const answer=(await ask()).bookings[0]
  expect(Object.keys(answer).sort()).toEqual(['appointmentAt','direction','hospitalName','id','reference','status'])
  expect(answer).toMatchObject({appointmentAt:first.appointmentAt,status:'REQUESTED',direction:'TO_HOSPITAL'});expect(answer.hospitalName).toBeTruthy()
  // Another day, another patient, the way home.
  for(const other of [{date:'2030-01-16'},{date:'2030-01-14'},{patientName:'ผู้ป่วยอีกคน'},{direction:'TO_HOME'}]) expect(await found(other)).toEqual([])
  // The Bangkok day decides, not the UTC day: 06:30 on the 15th is still the 14th in UTC.
  await f.pool.query("UPDATE patient_transfer.bookings SET appointment_at='2030-01-14T23:30:00Z' WHERE id=$1",[second.id])
  expect(await found()).toEqual([second.id,first.id]);expect(await flagged()).toEqual([second.id])
  // The dispatcher's list marks waiting requests with the same rule; nobody else is told.
  const marked=async(role='dispatcher')=>(await f.request('/bookings',role)).bookings.filter((row:{possibleDuplicate?:boolean})=>row.possibleDuplicate).map((row:{id:string})=>row.id).sort()
  expect(await marked()).toEqual([first.id,second.id].sort());expect(await marked('citizen')).toEqual([])
  // An approved request is no longer waiting, but still counts against the other one.
  await f.command(second,'APPROVE');expect(await marked()).toEqual([first.id])
  await f.pool.query("UPDATE patient_transfer.bookings SET patient_name='ผู้ป่วยอีกคน' WHERE id=$1",[second.id])
  expect(await marked()).toEqual([])
  await f.pool.query('UPDATE patient_transfer.bookings SET patient_name=$1 WHERE id=$2',[first.patientName,second.id])
  // Only bookings still going ahead.
  await f.command(await f.get(second.id),'CANCEL',{reason:'Synthetic'})
  expect(await found()).toEqual([first.id]);expect(await flagged()).toEqual([]);expect(await marked()).toEqual([])
  // Another account's booking of the same patient is never revealed to a requester.
  const other=randomUUID(),consent=randomUUID()
  await f.pool.query("INSERT INTO patient_transfer.users(id,role,display_name) VALUES($1,'citizen','Synthetic relative')",[other])
  await f.pool.query("INSERT INTO patient_transfer.consent_records(id,user_id,accepted,notice_version) VALUES($1,$2,true,'development-v1')",[consent,other])
  await f.pool.query('UPDATE patient_transfer.bookings SET requester_id=$1,consent_id=$2 WHERE id=$3',[other,consent,first.id])
  expect(await found()).toEqual([])
  for(const role of ['admin','dispatcher','driver']) await ask({},role,403)
  for(const bad of [{date:'2030-02-31'},{date:'x'},{direction:'HOME'},{patientName:''},{patientName:'ก'.repeat(121)},{extra:1}]) await ask(bad,'citizen',400)
  // A warning never stops a booking.
  await f.pool.query('UPDATE patient_transfer.service_settings SET bookings_per_hour=5')
  expect((await f.requested('09:00')).status).toBe('REQUESTED')
 }finally{await f.close()}
})
