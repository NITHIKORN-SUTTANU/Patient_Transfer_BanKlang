import { monthlyReport } from '../server/monthly-report.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import pg from 'pg'
import { migrate } from '../scripts/database/migrate.mjs'
import { createApi } from '../server/app.mjs'
import { hashPassword, newToken, tokenHash } from '../server/auth.mjs'
import { ensureDailyWindows } from '../server/daily-hours.mjs'
import { ApiError } from '../server/errors.mjs'
import { deliverNotifications } from '../server/notifications.mjs'

const adminUrl=process.env.DATABASE_TEST_ADMIN_URL
if(!adminUrl) throw new Error('DATABASE_TEST_ADMIN_URL required')
const url=new URL(adminUrl)
if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)) throw new Error('API tests require a local database')
const databaseName=`pt_test_${randomUUID().replaceAll('-','')}`
const ids={ citizen:'00000000-0000-4000-8000-000000000001',officer:'00000000-0000-4000-8000-000000000002',
  driver:'00000000-0000-4000-8000-000000000003',admin:'00000000-0000-4000-8000-000000000004',driver2:randomUUID(),other:randomUUID(),
  depot:'20000000-0000-4000-8000-000000000001',hospital:'40000000-0000-4000-8000-000000000001',
  pickup:'20000000-0000-4000-8000-000000000003',village:'30000000-0000-4000-8000-000000000001',
  vehicle:'50000000-0000-4000-8000-000000000001',vehicle2:'50000000-0000-4000-8000-000000000002',
  roster:'60000000-0000-4000-8000-000000000001',roster2:randomUUID() }
const password='Synthetic-Test-Password-Only-123'
const stamp=(day,clock)=>`2030-01-${day}T${clock}:00+07:00`

test('authenticated API persists complete synthetic journeys',async t=>{
  const admin=new pg.Client({connectionString:adminUrl})
  let pool,server,created=false
  let now=stamp('12','06:00')
  let routingUnavailable=false
  const routed=[]
  try {
    await admin.connect();await admin.query(`CREATE DATABASE "${databaseName}"`);created=true
    url.pathname=`/${databaseName}`
    pool=new pg.Pool({connectionString:url.toString(),max:8})
    const client=await pool.connect()
    try {
      await migrate(client)
      const seed=await readFile(new URL('../database/seeds/development.sql',import.meta.url),'utf8')
      await client.query('BEGIN');await client.query(seed);await client.query('COMMIT')
      const hash=await hashPassword(password)
      await client.query("UPDATE patient_transfer.users SET password_hash=$1 WHERE role IN ('dispatcher','driver','admin')",[hash])
      await client.query(`INSERT INTO patient_transfer.users(id,role,display_name,username,password_hash) VALUES($1,'driver','Synthetic replacement driver','synthetic-driver-2',$2),($3,'citizen','Other synthetic requester','other-synthetic',NULL)`,[ids.driver2,hash,ids.other])
      await client.query(`INSERT INTO patient_transfer.drivers(id,user_id,location_id,available_at) VALUES($1,$2,$3,'2029-01-01T00:00:00Z')`,[ids.roster2,ids.driver2,ids.depot])
      await client.query(`INSERT INTO patient_transfer.availability_windows(vehicle_id,starts_at,ends_at)
        SELECT v.id,day+time '06:00',day+time '16:00' FROM patient_transfer.vehicles v CROSS JOIN generate_series(date '2030-01-15',date '2030-01-25',interval '1 day') day`)
      await client.query(`INSERT INTO patient_transfer.availability_windows(driver_id,starts_at,ends_at)
        SELECT d.id,day+time '06:00',day+time '16:00' FROM patient_transfer.drivers d CROSS JOIN generate_series(date '2030-01-15',date '2030-01-25',interval '1 day') day`)
      // Fixture windows above are expressed in Bangkok local time.
      await client.query("UPDATE patient_transfer.availability_windows SET starts_at=starts_at-interval '7 hours',ends_at=ends_at-interval '7 hours'")
    } finally {client.release()}
    const tokens={}
    for(const role of ['citizen','officer','driver','admin','driver2','other']) {
      const token=newToken();tokens[role]=token
      await pool.query(`INSERT INTO patient_transfer.auth_sessions(user_id,token_hash,access_version,created_at,expires_at)
        SELECT id,$1,access_version,'2029-01-01T00:00:00Z','2031-01-01T00:00:00Z' FROM patient_transfer.users WHERE id=$2`,[tokenHash(token),ids[role]])
    }
    server=createApi({pool,clock:()=>new Date(now).toISOString(),liffId:'synthetic-liff',contactPhone:'0800000001',verifyLine:async token=>{
      if(token==='synthetic-verified-token') return {subject:`U${'a'.repeat(32)}`,name:'Synthetic verified citizen'}
      if(token==='synthetic-staff-token') return {subject:`U${'c'.repeat(32)}`,name:'Must not replace staff'}
      throw new ApiError(401,'Invalid LINE token')
    },noticeText:'Synthetic transport privacy notice for tests only',onError:error=>process.stderr.write(`Internal test error ${error.code}: ${error.message}\n`),route:async(from,to)=>{
      routed.push([from.id??'home',to.id??'home'])
      if(routingUnavailable) throw new ApiError(503,'Routing unavailable')
      return {minutes:from.kind==='pickup'?5:from.kind?15:35,source:'synthetic-test'}
    }})
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    const base=`http://127.0.0.1:${server.address().port}`
    async function request(path,role='officer',body,expected=200) {
      const response=await globalThis.fetch(`${base}/api${path}`,{method:body?'POST':'GET',
        headers:{...(role?{Authorization:`Bearer ${tokens[role]}`} : {}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})})
      const result=await response.json()
      assert.equal(response.status,expected,JSON.stringify(result))
      return result
    }
    async function intake(day,overrides={},expected=201) {
      now=stamp('12','06:00')
      const consent=await request('/consents','citizen',{accepted:true,noticeVersion:'development-v1'},201)
      return request('/bookings','citizen',{consentId:consent.id,bookingFor:'self',patientName:'Synthetic patient',requesterName:'Synthetic requester',contactPhone:'0800000000',
        pickupAddress:'Synthetic address',latitude:18.59,longitude:99.05,villageId:ids.village,hospitalId:ids.hospital,mobility:'standard',appointmentAt:stamp(day,'09:00'),...overrides},expected)
    }
    const command=(booking,type,extra={},role='officer',expected=200,eventId=randomUUID())=>request(`/bookings/${booking.id}/commands`,role,
      {eventId,expectedRevision:booking.revision,expectedExecutionVersion:booking.executionVersion,command:{type,...extra}},expected)
    const scheduleBody=booking=>({eventId:randomUUID(),expectedRevision:booking.revision,vehicleId:ids.vehicle,driverId:ids.roster,originLocationId:ids.depot})
    // Synthetic events share one clock time, so an entry may be on any page: read them all.
    async function auditEvents() {
      const events=[];let cursor=null
      do { const page=await request(`/admin/audit${cursor?`?cursor=${encodeURIComponent(cursor)}`:''}`,'admin');events.push(...page.events);cursor=page.nextCursor } while(cursor)
      return events
    }
    async function assigned(day) {
      let booking=await intake(day)
      booking=await command(booking,'APPROVE')
      // Later tests move the depot, so start from the depot this booking was made with.
      const body=()=>({...scheduleBody(booking),originLocationId:booking.depotLocationId})
      booking=await request(`/bookings/${booking.id}/schedule`,'officer',body())
      return request(`/bookings/${booking.id}/assignment`,'officer',body())
    }
    async function readyAll(day,clock='10:00') {
      now=stamp(day,clock)
      for(const [kind,list] of [['vehicles',[ids.vehicle,ids.vehicle2]],['drivers',[ids.roster,ids.roster2]]]) {
        for(const id of list) await request(`/resources/${kind}/${id}/readiness`,'officer',{locationId:ids.depot,reason:'Synthetic physical readiness and depot position verified'})
      }
    }

    await t.test('saved profiles enforce ownership, validation, consent and immutable booking snapshots',async()=>{
      await request('/profiles',null,undefined,401)
      for(const role of ['officer','driver','admin']) await request('/profiles',role,undefined,403)
      const consent=await request('/consents','citizen',{accepted:true,noticeVersion:'development-v1'},201)
      const body={consentId:consent.id,patientName:' ผู้ป่วยทดสอบ ',contactPhone:'+66 80-000-0000',mobility:'wheelchair',villageId:ids.village,pickupAddress:' จุดรับทดสอบ ',latitude:18.59,longitude:99.05,assistance:['boarding_support'],landmark:' ประตูหน้า '}
      const profile=await request('/profiles','citizen',body,201)
      assert.equal(profile.patientName,'ผู้ป่วยทดสอบ')
      assert.equal(profile.contactPhone,'0800000000')
      assert.equal(profile.landmark,'ประตูหน้า')
      assert.deepEqual(profile.assistance,['boarding_support'])
      assert.ok((await request('/profiles','citizen')).profiles.some(p=>p.id===profile.id))
      assert.equal((await request('/profiles','other')).profiles.length,0)
      await request(`/profiles/${profile.id}`,'other',body,404)
      await request('/profiles','officer',body,403)
      await request('/profiles','citizen',{...body,diagnosis:'forbidden'},400)
      await request('/profiles','citizen',{...body,patientName:'😀'.repeat(121)},400)
      await request('/profiles','citizen',{...body,contactPhone:'123'},400)
      // FR-010: no village area check; only a known, active village is required.
      await request('/profiles','citizen',{...body,latitude:0,longitude:0},201)
      await request('/profiles','citizen',{...body,villageId:randomUUID()},422)
      await request('/profiles','citizen',Object.fromEntries(Object.entries(body).filter(([key])=>key!=='villageId')),400)
      await request('/profiles','citizen',{...body,consentId:randomUUID()},422)
      const refused=await request('/consents','citizen',{accepted:false,noticeVersion:'development-v1'},201)
      await request('/profiles','citizen',{...body,consentId:refused.id},422)
      await request('/profiles','citizen',body,422)
      body.consentId=(await request('/consents','citizen',{accepted:true,noticeVersion:'development-v1'},201)).id
      await pool.query('UPDATE patient_transfer.service_villages SET active=false WHERE id=$1',[ids.village])
      try {
        assert.equal((await request('/profiles','citizen')).profiles.some(row=>row.id===profile.id),true)
        await request('/profiles','citizen',body,422)
      } finally {
        await pool.query('UPDATE patient_transfer.service_villages SET active=true WHERE id=$1',[ids.village])
      }
      const booking=await intake('15',{patientProfileId:profile.id,patientName:profile.patientName,mobility:profile.mobility,assistance:profile.assistance,landmark:profile.landmark})
      await intake('15',{patientProfileId:randomUUID()},422)
      body.consentId=(await request('/consents','citizen',{accepted:true,noticeVersion:'development-v1'},201)).id
      const updated=await request(`/profiles/${profile.id}`,'citizen',{...body,patientName:'Future autofill only',mobility:'standard',pickupAddress:'New saved pickup',latitude:18.591,assistance:[],landmark:''})
      assert.equal(updated.patientName,'Future autofill only')
      const snapshot=await request(`/bookings/${booking.id}`,'citizen')
      assert.equal(snapshot.patientName,profile.patientName)
      assert.equal(snapshot.mobility,'wheelchair')
      assert.equal(snapshot.latitude,18.59)
      assert.equal(snapshot.pickupAddress,'Synthetic address')
      assert.deepEqual(snapshot.assistance,['boarding_support'])
      assert.equal(snapshot.landmark,'ประตูหน้า')
      const {rows:[audit]}=await pool.query("SELECT count(*)::int AS count FROM patient_transfer.audit_logs WHERE entity_id=$1 AND entity_type='patient_profile'",[profile.id])
      assert.equal(audit.count,3) // create, the far-away pin accepted without an area check (FR-010), update
    })
    await t.test('citizen intake normalizes Unicode/phone and persists controlled assistance and relationship',async()=>{
      const booking=await intake('15',{bookingFor:'other',patientName:` ${'😀'.repeat(120)} `,requesterName:' ผู้ดูแล ',relationship:'child',contactPhone:'+66 80-000-0000',landmark:` ${'ก'.repeat(1000)} `,assistance:['boarding_support','caregiver_accompanies']})
      assert.equal(booking.patientName,'😀'.repeat(120))
      assert.equal(booking.requesterName,'ผู้ดูแล')
      assert.equal(booking.contactPhone,'0800000000')
      assert.equal(booking.bookingFor,'other')
      assert.equal(booking.landmark.length,1000)
      // FR-065: the relationship is saved, shown to the requester and dispatchers only, and never for a self booking.
      assert.equal(booking.relationship,'child')
      assert.equal((await request(`/bookings/${booking.id}`,'officer')).relationship,'child')
      assert.equal((await intake('15',{bookingFor:'other'})).relationship,null,'older pages do not send it')
      for(const overrides of [{bookingFor:'other',relationship:'friend'},{bookingFor:'other',relationship:null},{bookingFor:'self',relationship:'child'}])
        assert.equal((await intake('15',overrides,400)).details.field,'relationship')
      assert.deepEqual((await request(`/bookings/${booking.id}`,'officer')).assistance,['boarding_support','caregiver_accompanies'])
      for(const overrides of [{patientName:'ก'.repeat(121)},{requesterName:'😀'.repeat(121)},{landmark:'ก'.repeat(1001)},
        {contactPhone:'+660800000000'},{assistance:['diagnosis']},{assistance:['boarding_support','boarding_support']},
        {assistance:[null]},{assistance:'boarding_support'},{bookingFor:'unknown'},{bookingFor:null},{latitude:'18.59'}]) {
        const error=await intake('15',overrides,400)
        assert.ok(error.details.field)
      }
      const empty=await intake('15',{landmark:'  '})
      assert.deepEqual(empty.assistance,[])
      assert.equal(empty.landmark,'')
      await assert.rejects(pool.query("UPDATE patient_transfer.bookings SET assistance=ARRAY['clinical'] WHERE id=$1",[booking.id]),error=>error.code==='23514')
      await assert.rejects(pool.query("UPDATE patient_transfer.bookings SET assistance=ARRAY['boarding_support','boarding_support'] WHERE id=$1",[booking.id]),error=>error.code==='23514')
    })
    await t.test('latest consent decision gates new intake even at identical timestamps; old bookings retain snapshots',async()=>{
      const existing=await intake('15')
      const {rows:[snapshot]}=await pool.query('SELECT consent_id FROM patient_transfer.bookings WHERE id=$1',[existing.id])
      const body={consentId:snapshot.consent_id,bookingFor:'self',patientName:'Synthetic patient',requesterName:'Synthetic requester',contactPhone:'0800000000',pickupAddress:'Synthetic address',latitude:18.59,longitude:99.05,villageId:ids.village,hospitalId:ids.hospital,mobility:'standard',appointmentAt:stamp('15','09:00')}
      await request('/consents','citizen',{accepted:false,noticeVersion:'development-v1'},201)
      await request('/bookings','citizen',body,422)
      body.consentId=(await request('/consents','citizen',{accepted:true,noticeVersion:'development-v1'},201)).id
      await request('/bookings','citizen',body,201)
      assert.equal((await pool.query('SELECT consent_id FROM patient_transfer.bookings WHERE id=$1',[existing.id])).rows[0].consent_id,snapshot.consent_id)
    })
    await t.test('citizen sees authoritative rejection reason and cannot read another request',async()=>{
      const booking=await intake('15')
      const rejected=await command(booking,'REJECT',{reason:'Synthetic transport-only rejection',rejectionKind:'other'})
      assert.equal(rejected.status,'REJECTED')
      const own=await request(`/bookings/${booking.id}`,'citizen')
      assert.equal(own.rejectionReason,'Synthetic transport-only rejection')
      assert.equal(own.submittedAt,new Date(stamp('12','06:00')).toISOString())
      await request(`/bookings/${booking.id}`,'other',undefined,403)
      await command(own,'CANCEL',{reason:'Must remain rejected'},'citizen',409)
    })
    await t.test('admin account CRUD enforces scope, revisions, last administrator and immediate revocation without secret audit data',async()=>{
      for(const role of ['citizen','officer','driver']) {
        await request('/admin/accounts',role,undefined,403)
        await request('/admin/summary',role,undefined,403)
      }
      const accounts=await request('/admin/accounts','admin')
      assert.equal(accounts.accounts.some(row=>row.id===ids.citizen),false)
      assert.equal(JSON.stringify(accounts).includes('password'),false)
      const currentAdmin=accounts.accounts.find(row=>row.id===ids.admin)
      const body={name:currentAdmin.name,username:currentAdmin.username,role:'admin',active:false,reason:'Synthetic last admin safeguard',expectedRevision:currentAdmin.revision}
      await request(`/admin/accounts/${ids.admin}`,'admin',body,409)
      await request(`/admin/accounts/${ids.citizen}`,'admin',body,404)
      const input={name:'Synthetic managed staff',username:'managed-synthetic',role:'admin',active:true,reason:'Synthetic account creation',password}
      await request('/admin/accounts','citizen',input,403)
      await request('/admin/accounts','admin',{...input,password:'short'},400)
      await request('/admin/accounts','admin',{...input,accessVersion:100},400)
      let managed=await request('/admin/accounts','admin',input,201)
      assert.equal(managed.revision,1)
      assert.equal(Object.hasOwn(managed,'password_hash'),false)
      let login=await request('/auth/login',null,{username:input.username,password})
      tokens.managed=login.token
      assert.equal((await request('/auth/me','managed')).role,'admin')
      const edit={name:managed.name,username:managed.username,role:'dispatcher',active:true,reason:'Synthetic role reduction',expectedRevision:managed.revision}
      await request(`/admin/accounts/${managed.id}`,'admin',{...edit,expectedRevision:0},409)
      const unexplained={...edit,reason:undefined}
      await request(`/admin/accounts/${managed.id}`,'admin',unexplained,400)
      managed=await request(`/admin/accounts/${managed.id}`,'admin',edit)
      await request('/auth/me','managed',undefined,401)
      login=await request('/auth/login',null,{username:input.username,password});tokens.managed=login.token
      assert.equal((await request('/auth/me','managed')).role,'dispatcher')
      const newPassword='Synthetic-New-Password-Only-123'
      managed=await request(`/admin/accounts/${managed.id}`,'admin',{...unexplained,expectedRevision:managed.revision,password:newPassword})
      const reset=(await pool.query('SELECT reason,after_data FROM patient_transfer.audit_logs WHERE entity_id=$1 ORDER BY recorded_at DESC,(after_data->>\'revision\')::int DESC LIMIT 1',[managed.id])).rows[0]
      assert.equal(reset.reason,null);assert.equal(reset.after_data.passwordReset,true)
      assert.equal(JSON.stringify(reset).includes(newPassword),false)
      await request(`/admin/accounts/${managed.id}`,'admin',{...unexplained,expectedRevision:managed.revision,active:false},400)
      await request('/auth/me','managed',undefined,401)
      await request('/auth/login',null,{username:input.username,password},401)
      login=await request('/auth/login',null,{username:input.username,password:newPassword});tokens.managed=login.token
      managed=await request(`/admin/accounts/${managed.id}`,'admin',{...edit,expectedRevision:managed.revision,active:false})
      await request('/auth/me','managed',undefined,401)
      const driverAccount=(await request('/admin/accounts','admin')).accounts.find(row=>row.id===ids.driver)
      await request(`/admin/accounts/${ids.driver}`,'admin',{...edit,name:driverAccount.name,username:driverAccount.username,expectedRevision:driverAccount.revision},409)
      const audit=await request('/admin/audit','admin')
      assert.equal(audit.events.some(event=>event.actor==='Synthetic requester'),false)
      const adminCatalog=await request('/catalog','admin')
      assert.ok(adminCatalog.locations.every(location=>location.kind!=='pickup'))
      assert.equal(adminCatalog.settings.opensAt,'06:00')
      assert.equal(adminCatalog.settings.closesAt,'16:00')
      const events=audit.events.filter(row=>row.entityId===managed.id)
      assert.equal(events.length,4)
      assert.equal(events.find(event=>event.after.revision===managed.revision).after.active,false)
      for(const event of events) {
        const value=JSON.stringify(event)
        assert.equal(value.includes(password),false);assert.equal(value.includes(newPassword),false)
        assert.equal(value.includes('password_hash'),false);assert.equal(value.includes('scrypt-v1'),false)
      }
      const summary=await request('/admin/summary','admin')
      assert.ok(summary.statuses.every(row=>Object.keys(row).sort().join(',')==='count,status'))
    })
    await t.test('admin resources and availability enforce ownership, revisions, preserved positions and retired-window exclusion',async()=>{
      const input={name:'Synthetic added vehicle',plate:'SYNTHETIC-NEW',vehicleType:'Synthetic transport',active:true,capabilities:['standard','wheelchair'],reason:'Synthetic resource creation'}
      for(const role of ['citizen','officer','driver']) {
        await request('/admin/resources/vehicles',role,input,403)
        await request('/admin/availability',role,undefined,403)
      }
      // FR-020: the start position and ready time are not chosen; they are refused as unknown fields.
      for(const extra of [{locationId:ids.hospital},{availableAt:stamp('12','06:00')},{initialPositionConfirmed:true}]) await request('/admin/resources/vehicles','admin',{...input,...extra},400)
      for(const capabilities of [[],['clinical'],['standard','standard']]) await request('/admin/resources/vehicles','admin',{...input,capabilities},400)
      let resource=await request('/admin/resources/vehicles','admin',input,201)
      const edit={name:'Renamed synthetic vehicle',plate:resource.plate,vehicleType:resource.vehicleType,capabilities:resource.capabilities,active:true,reason:'Synthetic metadata edit',expectedRevision:resource.revision}
      await request(`/admin/resources/vehicles/${resource.id}`,'admin',{...edit,locationId:ids.hospital},400)
      resource=await request(`/admin/resources/vehicles/${resource.id}`,'admin',edit)
      assert.equal(resource.locationId,ids.depot);assert.equal(resource.availableAt,new Date(now).toISOString())
      await request(`/admin/resources/vehicles/${resource.id}`,'admin',edit,409)
      const windowBody={expectedResourceRevision:resource.revision,startsAt:stamp('15','06:00'),endsAt:stamp('15','16:00'),reason:'Synthetic availability'}
      let window=await request(`/admin/resources/vehicles/${resource.id}/windows`,'admin',windowBody,201)
      await request(`/admin/resources/vehicles/${resource.id}/windows`,'admin',windowBody,409)
      window=await request(`/admin/availability/${window.id}`,'admin',{...windowBody,expectedRevision:window.revision,expectedResourceRevision:window.resourceRevision,endsAt:stamp('15','15:00')})
      window=await request(`/admin/availability/${window.id}/retire`,'admin',{expectedRevision:window.revision,expectedResourceRevision:window.resourceRevision,reason:'Synthetic retirement'})
      assert.ok(window.retiredAt)
      assert.equal((await request('/admin/availability','admin')).windows.some(row=>row.id===window.id),false)
      assert.ok((await pool.query('SELECT retired_at FROM patient_transfer.availability_windows WHERE id=$1',[window.id])).rows[0].retired_at)
      const account=await request('/admin/accounts','admin',{name:'Synthetic new driver',username:'new-roster-driver',role:'driver',active:true,password,reason:'Synthetic driver account'},201)
      let roster=await request('/admin/resources/drivers','admin',{name:account.name,userId:account.id,phone:'+66 80-000-0000',capabilities:['standard'],active:true,reason:'Synthetic roster creation'},201)
      const login=await request('/auth/login',null,{username:'new-roster-driver',password});tokens.roster=login.token
      assert.equal((await request('/auth/me','roster')).driverId,roster.id)
      const rosterEdit={name:roster.name,userId:account.id,phone:roster.phone,capabilities:roster.capabilities,active:false,reason:'Synthetic roster deactivation',expectedRevision:roster.revision}
      const rosterPlain={...rosterEdit,reason:undefined}
      await request(`/admin/resources/drivers/${roster.id}`,'admin',rosterPlain,400)
      roster=await request(`/admin/resources/drivers/${roster.id}`,'admin',rosterEdit)
      await request('/auth/me','roster',undefined,401)
      roster=await request(`/admin/resources/drivers/${roster.id}`,'admin',{...rosterPlain,active:true,expectedRevision:roster.revision})
      await request('/auth/me','roster',undefined,401)
      tokens.roster=(await request('/auth/login',null,{username:'new-roster-driver',password})).token
      const replacement=await request('/admin/accounts','admin',{name:'Synthetic relinked driver',username:'relinked-roster-driver',role:'driver',active:true,password,reason:'Synthetic replacement credential account'},201)
      await request(`/admin/resources/drivers/${roster.id}`,'admin',{...rosterEdit,name:replacement.name,userId:replacement.id,active:true,expectedRevision:roster.revision},400)
      await request(`/admin/resources/drivers/${roster.id}`,'admin',{...rosterPlain,name:replacement.name,userId:replacement.id,active:true,expectedRevision:roster.revision,sameDriverConfirmed:true},400)
      roster=await request(`/admin/resources/drivers/${roster.id}`,'admin',{...rosterEdit,name:replacement.name,userId:replacement.id,active:true,expectedRevision:roster.revision,sameDriverConfirmed:true})
      await request('/auth/me','roster',undefined,401)
      assert.equal(roster.locationId,ids.depot)
      tokens.relinked=(await request('/auth/login',null,{username:'relinked-roster-driver',password})).token
      assert.equal((await request('/auth/me','relinked')).driverId,roster.id)
      const {rows:[holdCount]}=await pool.query('SELECT count(*)::int AS count FROM patient_transfer.resource_holds WHERE vehicle_id=$1',[resource.id])
      assert.equal(holdCount.count,0)
      // A vehicle or driver added by mistake and never used in a booking is removed with its windows;
      // the audit keeps the record and a deleted driver's login loses driver access (account kept).
      let mistake=await request('/admin/resources/vehicles','admin',{...input,name:'Mistaken vehicle',plate:'SYNTHETIC-MISTAKE'},201)
      const mistakeWindow=await request(`/admin/resources/vehicles/${mistake.id}/windows`,'admin',{...windowBody,expectedResourceRevision:mistake.revision},201)
      mistake=(await request('/catalog','admin')).vehicles.find(row=>row.id===mistake.id)
      assert.equal(mistake.used,false)
      for(const role of ['citizen','officer','driver']) await request(`/admin/resources/vehicles/${mistake.id}/delete`,role,{expectedRevision:mistake.revision,reason:'Synthetic delete'},403)
      await request(`/admin/resources/vehicles/${mistake.id}/delete`,'admin',{expectedRevision:mistake.revision-1,reason:'Synthetic delete'},409)
      await request(`/admin/resources/vehicles/${mistake.id}/delete`,'admin',{expectedRevision:mistake.revision},400)
      assert.deepEqual(await request(`/admin/resources/vehicles/${mistake.id}/delete`,'admin',{expectedRevision:mistake.revision,reason:'Synthetic duplicate entry'}),{id:mistake.id,deleted:true,historyKept:false})
      assert.equal((await pool.query('SELECT 1 FROM patient_transfer.vehicles WHERE id=$1',[mistake.id])).rowCount,0)
      assert.equal((await pool.query('SELECT 1 FROM patient_transfer.availability_windows WHERE id=$1',[mistakeWindow.id])).rowCount,0)
      const {rows:[deletion]}=await pool.query("SELECT before_data,after_data,reason FROM patient_transfer.audit_logs WHERE action='DELETE_RESOURCE' AND entity_id=$1",[mistake.id])
      assert.equal(deletion.before_data.plate,'SYNTHETIC-MISTAKE');assert.equal(deletion.after_data,null);assert.equal(deletion.reason,'Synthetic duplicate entry')
      await request(`/admin/resources/vehicles/${mistake.id}/delete`,'admin',{expectedRevision:mistake.revision,reason:'Synthetic delete'},404)
      const spareAccount=await request('/admin/accounts','admin',{name:'Synthetic mistaken driver',username:'mistaken-roster-driver',role:'driver',active:true,password,reason:'Synthetic driver account'},201)
      const spare=await request('/admin/resources/drivers','admin',{name:spareAccount.name,userId:spareAccount.id,phone:'0800000009',capabilities:['standard'],active:true,reason:'Synthetic roster creation'},201)
      tokens.spare=(await request('/auth/login',null,{username:'mistaken-roster-driver',password})).token
      assert.equal((await request('/auth/me','spare')).driverId,spare.id)
      await request(`/admin/resources/drivers/${spare.id}/delete`,'admin',{expectedRevision:spare.revision,reason:'Synthetic duplicate driver'})
      await request('/auth/me','spare',undefined,401)
      assert.equal((await pool.query('SELECT 1 FROM patient_transfer.drivers WHERE id=$1',[spare.id])).rowCount,0)
      assert.equal((await pool.query('SELECT active FROM patient_transfer.users WHERE id=$1',[spareAccount.id])).rows[0].active,true)
      // A staff account no record refers to is removed; linked and own accounts are refused.
      const typo=await request('/admin/accounts','admin',{name:'Synthetic typo account',username:'typo-account',role:'dispatcher',active:true,password,reason:'Synthetic mistaken account'},201)
      const staffList=(await request('/admin/accounts','admin')).accounts
      assert.deepEqual([staffList.find(row=>row.id===typo.id).used,staffList.find(row=>row.id===typo.id).linkedDriver],[false,false])
      assert.equal(staffList.find(row=>row.username==='relinked-roster-driver').linkedDriver,true)
      const own=await request('/auth/me','admin')
      assert.equal((await request(`/admin/accounts/${own.id}/delete`,'admin',{expectedRevision:staffList.find(row=>row.id===own.id).revision,reason:'Synthetic'},409)).details.code,'OWN_ACCOUNT')
      const relinked=staffList.find(row=>row.username==='relinked-roster-driver')
      assert.equal((await request(`/admin/accounts/${relinked.id}/delete`,'admin',{expectedRevision:relinked.revision,reason:'Synthetic'},409)).details.code,'ACCOUNT_LINKED_DRIVER')
      const officerId=(await request('/auth/me','officer')).id
      assert.equal(staffList.find(row=>row.id===officerId).used,true)
      await request(`/admin/accounts/${typo.id}/delete`,'officer',{expectedRevision:typo.revision,reason:'Synthetic'},403)
      await request(`/admin/accounts/${typo.id}/delete`,'admin',{expectedRevision:typo.revision+1,reason:'Synthetic'},409)
      tokens.typo=(await request('/auth/login',null,{username:'typo-account',password})).token
      assert.deepEqual(await request(`/admin/accounts/${typo.id}/delete`,'admin',{expectedRevision:typo.revision,reason:'Synthetic typo'}),{id:typo.id,deleted:true,historyKept:false})
      await request('/auth/me','typo',undefined,401)
      assert.equal((await pool.query('SELECT 1 FROM patient_transfer.users WHERE id=$1',[typo.id])).rowCount,0)
      assert.equal((await pool.query("SELECT before_data->>'username' AS username FROM patient_transfer.audit_logs WHERE action='DELETE_STAFF_ACCOUNT' AND entity_id=$1",[typo.id])).rows[0].username,'typo-account')
      const spareListed=(await request('/admin/accounts','admin')).accounts.find(row=>row.id===spareAccount.id)
      assert.equal(spareListed.linkedDriver,false)
      // FR-055: every driver works the service hours. Adding a driver creates one generated window per
      // Bangkok day, 60 days ahead; there are no per-driver hours to set; changing the service hours
      // reshapes the days not yet started, and closed days (days off) stay closed.
      now=stamp('12','06:00')
      await request(`/admin/resources/drivers/${roster.id}/daily-hours`,'admin',{expectedResourceRevision:roster.revision,startTime:'04:30',endTime:'18:00',reason:'Synthetic'},404)
      const generated=async()=>(await pool.query(`SELECT id,to_char(daily_on,'YYYY-MM-DD') AS day,starts_at,ends_at,retired_at FROM patient_transfer.availability_windows
        WHERE driver_id=$1 AND daily_on IS NOT NULL ORDER BY daily_on`,[roster.id])).rows
      const dayRow=async day=>(await generated()).find(row=>row.day===day)
      let rows=await generated()
      assert.ok(rows.length>=59,`generated days: ${rows.length}`)
      assert.deepEqual([(await dayRow('2030-01-13')).starts_at.toISOString(),(await dayRow('2030-01-13')).ends_at.toISOString()],['2030-01-12T23:00:00.000Z','2030-01-13T09:00:00.000Z'])
      const catalogDriver=(await request('/catalog','admin')).drivers.find(driver=>driver.id===roster.id)
      assert.deepEqual([catalogDriver.dailyStartTime,catalogDriver.dailyEndTime],['06:00','16:00'])
      const leaveDay=await dayRow('2030-01-16')
      const listed=(await request('/admin/availability','admin')).windows.find(row=>row.id===leaveDay.id)
      assert.equal(listed.dailyOn,'2030-01-16')
      const driverRevision=async()=>Number((await pool.query('SELECT revision FROM patient_transfer.drivers WHERE id=$1',[roster.id])).rows[0].revision)
      await request(`/admin/availability/${leaveDay.id}/retire`,'admin',{expectedRevision:listed.revision,expectedResourceRevision:await driverRevision(),reason:'Synthetic leave day'})
      const setHours=async(opensAt,closesAt)=>{const {settings}=await request('/admin/service-data','admin');return request('/admin/service-hours','admin',{opensAt,closesAt,reason:'Synthetic service hours',expectedRevision:settings.revision})}
      // Narrower hours (still inside the fixture drivers' own windows, so they gain no extra days).
      const moved=await setHours('06:00','15:00')
      assert.ok(moved.drivers.changed>=57,`reshaped: ${moved.drivers.changed}`)
      assert.deepEqual([(await dayRow('2030-01-13')).starts_at.toISOString(),(await dayRow('2030-01-13')).ends_at.toISOString()],['2030-01-12T23:00:00.000Z','2030-01-13T08:00:00.000Z'])
      assert.ok((await dayRow('2030-01-16')).retired_at,'a day off stays closed')
      assert.deepEqual(Object.values((await pool.query('SELECT to_char(daily_starts,\'HH24:MI\') AS s,to_char(daily_ends,\'HH24:MI\') AS e FROM patient_transfer.drivers WHERE id=$1',[roster.id])).rows[0]),['06:00','15:00'])
      await setHours('06:00','16:00')
      assert.equal(await ensureDailyWindows(pool,new Date(now).toISOString(),{driverId:roster.id,untilDate:'2030-03-20'})>0,true)
      assert.equal(await ensureDailyWindows(pool,new Date(now).toISOString(),{driverId:roster.id,untilDate:'2030-03-20'}),0)
      // FR-055 days off by date: several at once; removing reopens the same day with the service hours.
      const offPath=`/admin/resources/drivers/${roster.id}/days-off`
      const off={dates:['2030-01-21','2030-01-20','2030-01-14'],reason:'Synthetic days off'}
      await request(offPath,'officer',{...off,expectedResourceRevision:await driverRevision()},403)
      for(const dates of [[],['2030-01-11'],['2030-03-13'],['2030-02-30'],['2030-01-20','2030-01-20'],'2030-01-20'])
        await request(offPath,'admin',{...off,dates,expectedResourceRevision:await driverRevision()},400)
      await request(`/admin/resources/vehicles/${resource.id}/days-off`,'admin',{...off,expectedResourceRevision:resource.revision},404)
      await request(offPath,'admin',{...off,expectedResourceRevision:await driverRevision()-1},409)
      const added=await request(offPath,'admin',{...off,expectedResourceRevision:await driverRevision()})
      assert.deepEqual([added.added,added.blocked,added.skipped],[['2030-01-14','2030-01-20','2030-01-21'],[],[]])
      assert.ok((await dayRow('2030-01-14')).retired_at)
      // Dashboard driver status: workingToday is false on a day off and true on a working day (dispatchers only).
      const saved=now
      for(const [day,expected] of [['14',false],['13',true]]) {
        now=stamp(day,'10:00')
        const driver=(await request('/catalog','officer')).drivers.find(item=>item.id===roster.id)
        assert.equal(driver.workingToday,expected,`2030-01-${day}`)
        // FR-059: days off from today on, by date, without the reason; nobody else receives them.
        const off=(await request('/catalog','officer')).driverDaysOff
        assert.equal(off.find(item=>item.date==='2030-01-14')?.driverIds.includes(roster.id)??false,true)
        assert.ok(off.every(item=>Object.keys(item).join()==='date,driverIds'&&item.date>=`2030-01-${day}`))
        assert.ok(!off.some(item=>item.date===(day==='13'?'2030-01-13':'2030-01-15')&&item.driverIds.includes(roster.id)))
        for(const role of ['citizen','admin']) assert.equal((await request('/catalog',role)).driverDaysOff,undefined)
        // FR-060: the dispatcher can call a driver who has not left.
        assert.equal(driver.phone,(await pool.query('SELECT phone FROM patient_transfer.drivers WHERE id=$1',[roster.id])).rows[0].phone)
        assert.ok(driver.phone)
      }
      assert.equal((await request('/catalog','admin')).drivers.find(item=>item.id===roster.id).workingToday,undefined)
      // Nobody else receives driver numbers.
      for(const role of ['citizen','driver2']) assert.equal((await request('/catalog',role)).drivers,undefined,role)
      now=saved
      const listedOff=(await request('/admin/availability','admin')).daysOff.filter(day=>day.driverId===roster.id)
      assert.deepEqual(listedOff.map(day=>[day.date,day.reason]),[['2030-01-14','Synthetic days off'],['2030-01-16','Synthetic leave day'],['2030-01-20','Synthetic days off'],['2030-01-21','Synthetic days off']])
      const removed=await request(`${offPath}/remove`,'admin',{dates:['2030-01-21','2030-01-22'],reason:'Synthetic back to work',expectedResourceRevision:await driverRevision()})
      assert.deepEqual([removed.removed,removed.skipped],[['2030-01-21'],['2030-01-22']])
      const back=await dayRow('2030-01-21')
      assert.equal(back.retired_at,null)
      assert.deepEqual([back.starts_at.toISOString(),back.ends_at.toISOString()],['2030-01-20T23:00:00.000Z','2030-01-21T09:00:00.000Z'])
      const {rows:offAudits}=await pool.query(`SELECT action,count(*)::int AS count FROM patient_transfer.audit_logs WHERE action IN ('SET_DAY_OFF','REMOVE_DAY_OFF') GROUP BY action ORDER BY action`)
      assert.deepEqual(offAudits.map(row=>[row.action,row.count]),[['REMOVE_DAY_OFF',1],['SET_DAY_OFF',3]])
      await pool.query(`UPDATE patient_transfer.availability_windows SET retired_at=$2 WHERE driver_id=$1 AND retired_at IS NULL AND starts_at>='2030-01-01'`,[roster.id,new Date(now).toISOString()])
    })
    await t.test('staff login, hashed sessions, scoped access, unknown-field rejection',async()=>{
      await request('/auth/me',null,undefined,401)
      await request('/auth/login',null,{username:'synthetic-dispatcher',password:'wrong'},401)
      const login=await request('/auth/login',null,{username:'synthetic-dispatcher',password})
      assert.ok(login.token);assert.equal(login.expiresInSeconds,28800)
      const {rows:[stored]}=await pool.query('SELECT token_hash FROM patient_transfer.auth_sessions WHERE token_hash=$1',[tokenHash(login.token)])
      assert.ok(stored);assert.notEqual(stored.token_hash,login.token)
      await intake('15',{diagnosis:'must not enter'},400)
      await intake('15',{villageId:randomUUID()},422)
      await intake('13',{},422)
      await intake('15',{appointmentAt:'2030-01-15T16:00:00.001+07:00'},422)
      const booking=await intake('15')
      await request(`/bookings/${booking.id}`,'other',undefined,403)
      await request(`/bookings/${booking.id}`,'admin',undefined,403)
      assert.equal((await request('/bookings','other')).bookings.length,0)
      await request('/bookings','admin',undefined,403)
      await command(booking,'APPROVE',{},'admin',403)
      await request('/auth/logout','other',{})
      await request('/auth/me','other',undefined,401)
    })
    await t.test('LINE exchange verifies identity and never accepts browser-supplied roles',async()=>{
      await request('/auth/line',null,{idToken:'forged-token'},401)
      await request('/auth/line',null,{idToken:'synthetic-verified-token',role:'admin'},400)
      const session=await request('/auth/line',null,{idToken:'synthetic-verified-token'})
      const response=await globalThis.fetch(`${base}/api/auth/me`,{headers:{Authorization:`Bearer ${session.token}`}})
      const identity=await response.json()
      assert.equal(identity.role,'citizen')
      await pool.query('UPDATE patient_transfer.users SET line_subject=$1 WHERE id=$2',[`U${'c'.repeat(32)}`,ids.officer])
      await request('/auth/line',null,{idToken:'synthetic-staff-token'},403)
      assert.equal((await pool.query('SELECT role FROM patient_transfer.users WHERE id=$1',[ids.officer])).rows[0].role,'dispatcher')
      await pool.query('UPDATE patient_transfer.users SET active=false WHERE id=$1',[identity.id])
      await request('/auth/line',null,{idToken:'synthetic-verified-token'},403)
    })
    await t.test('routing outage leaves request pending; schedule/assignment are separate',async()=>{
      let booking=await intake('15')
      assert.equal(booking.status,'REQUESTED')
      booking=await command(booking,'APPROVE')
      routingUnavailable=true
      await request(`/bookings/${booking.id}/schedule`,'officer',scheduleBody(booking),503)
      routingUnavailable=false
      const unchanged=await request(`/bookings/${booking.id}`,'citizen')
      assert.equal(unchanged.status,'APPROVED')
      assert.equal(unchanged.revision,booking.revision)
    })
    await t.test('FR-024 approval undo withdraws the held citizen notice and enforces actor and window',async()=>{
      const later=seconds=>new Date(Date.parse(now)+seconds*1000).toISOString()
      const notices=async id=>(await pool.query("SELECT template_key,status,next_attempt_at FROM patient_transfer.notifications WHERE booking_id=$1 AND template_key LIKE 'TRIP_%' ORDER BY created_at,template_key",[id])).rows
      let booking=await intake('16')
      const approved=await command(booking,'APPROVE')
      let held=await notices(booking.id)
      assert.deepEqual(held.map(row=>[row.template_key,row.status]),[['TRIP_APPROVE','PENDING']])
      assert.equal(held[0].next_attempt_at.toISOString(),later(15))
      await command(approved,'UNDO_APPROVE',{},'citizen',403)
      now=later(10)
      const undone=await command(approved,'UNDO_APPROVE')
      assert.equal(undone.status,'REQUESTED')
      assert.deepEqual((await notices(booking.id)).map(row=>[row.template_key,row.status,row.next_attempt_at]),[['TRIP_APPROVE','WITHDRAWN',null]])
      const events=(await pool.query('SELECT command FROM patient_transfer.trip_events WHERE booking_id=$1 ORDER BY sequence',[booking.id])).rows.map(row=>row.command)
      assert.deepEqual(events,['APPROVE','UNDO_APPROVE'])
      // After 15 seconds the approval stands.
      const again=await command(undone,'APPROVE')
      now=later(16)
      await command(again,'UNDO_APPROVE',{},'officer',409)
      // If the notice was already being delivered, the citizen gets a correction instead of silence.
      booking=await intake('17')
      const delivered=await command(booking,'APPROVE')
      await pool.query("UPDATE patient_transfer.notifications SET status='SENT',attempts=1,sent_at=$2 WHERE booking_id=$1 AND template_key='TRIP_APPROVE'",[booking.id,now])
      now=later(5)
      await command(delivered,'UNDO_APPROVE')
      assert.deepEqual((await notices(booking.id)).map(row=>[row.template_key,row.status]),[['TRIP_APPROVE','SENT'],['TRIP_UNDO_APPROVE','PENDING']])
    })
    await t.test('waiting modification, breakdown and ABORTED persist history and holds',async()=>{
      let booking=await assigned('15')
      const master=(await request('/catalog','admin')).vehicles.find(row=>row.id===ids.vehicle)
      const metadata={name:master.name,plate:master.plate,vehicleType:'Synthetic type',active:false,capabilities:master.capabilities,reason:'Synthetic unfinished-work check',expectedRevision:master.revision}
      await request(`/admin/resources/vehicles/${ids.vehicle}`,'admin',metadata,409)
      await request(`/admin/resources/vehicles/${ids.vehicle}`,'admin',{...metadata,active:true,capabilities:['standard']},409)
      assert.deepEqual([master.used,master.busy],[true,true])
      const refused=await request(`/admin/resources/vehicles/${ids.vehicle}/delete`,'admin',{expectedRevision:master.revision,reason:'Synthetic delete of a vehicle with unfinished work'},409)
      assert.equal(refused.details.code,'RESOURCE_UNFINISHED_WORK')
      const window=(await request('/admin/availability','admin')).windows.find(row=>row.driverId===ids.roster&&row.startsAt===new Date(stamp('15','06:00')).toISOString())
      const before=await pool.query('SELECT revision FROM patient_transfer.vehicles WHERE id=$1',[ids.vehicle])
      await request(`/admin/availability/${window.id}/retire`,'admin',{expectedRevision:window.revision,expectedResourceRevision:((await request('/catalog','admin')).drivers.find(item=>item.id===ids.roster)).revision,reason:'Must keep assigned interval'},409)
      assert.equal((await pool.query('SELECT revision FROM patient_transfer.vehicles WHERE id=$1',[ids.vehicle])).rows[0].revision,before.rows[0].revision)
      const linked=(await request('/admin/accounts','admin')).accounts.find(row=>row.id===ids.driver)
      await request(`/admin/accounts/${ids.driver}`,'admin',{name:linked.name,username:linked.username,role:'driver',active:false,reason:'Synthetic unfinished-work guard',expectedRevision:linked.revision},409)
      assert.equal(booking.status,'ASSIGNED')
      assert.equal((await request('/bookings','driver')).bookings.length,0)
      // FR-032: a later-day trip is readable by its driver, but cannot be started before its day.
      const driverView=await request(`/bookings/${booking.id}`,'driver')
      assert.equal(driverView.id,booking.id)
      // The driver sees the village and booking type; the requester name only when booking for someone else.
      assert.deepEqual([driverView.villageId,driverView.bookingFor,driverView.requesterName,driverView.submittedAt],[ids.village,'self',undefined,undefined])
      await command(booking,'START_TRIP',{},'driver',403)
      assert.equal((await request('/catalog','citizen')).vehicles,undefined)
      await request('/admin/audit','officer',undefined,403)
      const originalArrival=booking.schedule.arrivalAt
      booking=await request(`/bookings/${booking.id}/modification`,'officer',{...scheduleBody(booking),pickupWaitingMinutes:5,reason:'Earlier pickup requested'})
      assert.equal(booking.schedule.pickupWaitingMinutes,5)
      assert.equal(booking.schedule.arrivalAt,originalArrival)
      assert.equal(booking.executionVersion,1)
      await request(`/bookings/${booking.id}/modification`,'officer',{...scheduleBody(booking),expectedRevision:1,reason:'Stale update'},409)
      now=stamp('15','07:40');booking=await command(booking,'START_TRIP',{},'driver')
      await command(booking,'CANCEL',{reason:'Too late'},'citizen',409)
      now=stamp('15','07:45');booking=await command(booking,'DEPART_ORIGIN',{},'driver')
      now=stamp('15','08:00');booking=await command(booking,'CONFIRM_PICKUP',{},'driver')
      now=stamp('15','08:05');booking=await command(booking,'REPORT_INCIDENT',{reason:'Synthetic breakdown'},'driver')
      assert.equal(booking.status,'PICKED_UP');assert.equal(booking.incidentOpen,true)
      // The driver fixes it and continues (no dispatcher needed), then a second incident is reported.
      now=stamp('15','08:06');booking=await command(booking,'RESOLVE_INCIDENT',{reason:'Synthetic tyre changed'},'driver')
      assert.equal(booking.incidentOpen,false);assert.equal(booking.resourceHold,false)
      now=stamp('15','08:07');booking=await command(booking,'REPORT_INCIDENT',{reason:'Synthetic breakdown'},'driver')
      assert.equal(booking.incidentOpen,true)
      await request(`/bookings/${booking.id}/modification`,'officer',{...scheduleBody(booking),reason:'Forbidden after pickup'},409)
      now=stamp('15','08:15');booking=await command(booking,'ABORT',{reason:'Transport ended',endedAt:stamp('15','08:10'),location:'Synthetic safe location',disposition:'Synthetic authorized caregiver handoff'})
      assert.equal(booking.status,'ABORTED')
      const {rows:[history]}=await pool.query('SELECT count(*)::int AS count FROM patient_transfer.schedules WHERE booking_id=$1 AND committed',[booking.id])
      assert.equal(history.count,2)
      const {rows:[holds]}=await pool.query('SELECT count(*)::int AS count FROM patient_transfer.resource_holds WHERE booking_id=$1 AND ends_at IS NULL',[booking.id])
      assert.equal(holds.count,2)
      now=stamp('15','08:30')
      await request(`/resources/vehicles/${ids.vehicle}/readiness`,'officer',{locationId:ids.depot,reason:'Vehicle checked; driver still pending'})
      const partial=await request(`/bookings/${booking.id}`)
      assert.equal(partial.resourceHold,true);assert.equal(partial.incidentOpen,true)
      assert.equal(partial.revision,booking.revision)
      await readyAll('15','08:30')
      const ended=await request(`/bookings/${booking.id}`)
      assert.equal(ended.status,'ABORTED')
      assert.equal(ended.resourceHold,false)
      assert.equal(ended.incidentOpen,false,'Final resource readiness must close the ended trip incident')
      assert.equal(ended.revision,booking.revision+1)
      const {rows:[fixed,resolved]}=await pool.query('SELECT resolved_at,resolved_by,resolution FROM patient_transfer.trip_incidents WHERE booking_id=$1 ORDER BY reported_at',[booking.id])
      assert.ok(fixed.resolved_at);assert.equal(fixed.resolution,'Synthetic tyre changed');assert.notEqual(fixed.resolved_by,ids.officer)
      assert.ok(resolved.resolved_at);assert.equal(resolved.resolved_by,ids.officer);assert.ok(resolved.resolution)
      assert.equal((await pool.query("SELECT count(*)::int AS count FROM patient_transfer.audit_logs WHERE entity_id=$1 AND action='CONFIRM_TERMINAL_READY'",[booking.id])).rows[0].count,1)
    })
    await t.test('normal completion holds both resources through turnaround; retry does not duplicate events',async()=>{
      let booking=await assigned('16')
      now=stamp('16','07:50')
      const startId=randomUUID()
      const started=await command(booking,'START_TRIP',{},'driver',200,startId)
      const repeated=await command(booking,'START_TRIP',{},'driver',200,startId)
      assert.equal(repeated.revision,started.revision);booking=started
      booking=await command(booking,'DEPART_ORIGIN',{},'driver')
      now=stamp('16','08:05');booking=await command(booking,'CONFIRM_PICKUP',{},'driver')
      booking=await command(booking,'DEPART_FOR_HOSPITAL',{},'driver')
      now=stamp('16','08:40');booking=await command(booking,'CONFIRM_HANDOVER',{},'driver')
      assert.equal(booking.status,'COMPLETED')
      await request(`/bookings/${booking.id}`,'driver',undefined,403)
      assert.ok(!(await request('/bookings','driver')).bookings.some(item=>item.id===booking.id))
      const history=await request('/driver/history','driver')
      assert.ok(history.bookings.some(item=>item.id===booking.id))
      assert.ok(history.bookings.every(item=>!Object.hasOwn(item,'patientName')&&!Object.hasOwn(item,'contactPhone')&&!Object.hasOwn(item,'pickupAddress')&&!Object.hasOwn(item,'requesterName')&&!Object.hasOwn(item,'latitude')))
      // Finished work shows what happened: places, vehicle, planned and recorded times and how it ended.
      const finished=history.bookings.find(item=>item.id===booking.id)
      assert.equal(finished.status,'COMPLETED');assert.equal(finished.endReason,null)
      assert.ok(finished.hospitalName&&finished.villageName&&Number.isInteger(finished.villageNumber))
      // Older bookings may have no village; the trip still has to be listed for the driver and administrator.
      const {rows:[{village_id:finishedVillage}]}=await pool.query('SELECT village_id FROM patient_transfer.bookings WHERE id=$1',[finished.id])
      await pool.query('UPDATE patient_transfer.bookings SET village_id=NULL WHERE id=$1',[finished.id])
      const unplaced=(await request('/driver/history','driver')).bookings.find(row=>row.id===finished.id)
      assert.ok(unplaced);assert.equal(unplaced.villageName,null)
      assert.equal((await request('/admin/trips?month=2030-01&limit=100','admin')).trips.find(row=>row.id===finished.id)?.villageName,null)
      await pool.query('UPDATE patient_transfer.bookings SET village_id=$2 WHERE id=$1',[finished.id,finishedVillage])
      assert.equal(new Date(finished.handoverAt).toISOString(),new Date(stamp('16','08:40')).toISOString())
      assert.ok(finished.startedAt&&finished.departedAt&&finished.pickedUpAt&&finished.plannedPickupAt)
      assert.equal(booking.resourceHold,true)
      const {rows:[completion]}=await pool.query('SELECT handover_at FROM patient_transfer.schedules WHERE booking_id=$1 AND committed AND released_at IS NULL',[booking.id])
      assert.equal(completion.handover_at.toISOString(),new Date(now).toISOString())
      await readyAll('16','09:10')
      assert.equal((await request(`/bookings/${booking.id}`)).resourceHold,false)
    })
    await t.test('failed pickup cancels reservation but preserves hold until readiness',async()=>{
      let booking=await assigned('17')
      now=stamp('17','07:50');booking=await command(booking,'START_TRIP',{},'driver')
      booking=await command(booking,'DEPART_ORIGIN',{},'driver')
      now=stamp('17','08:05');booking=await command(booking,'FAILED_PICKUP',{reason:'Synthetic patient absent'},'driver')
      assert.equal(booking.status,'CANCELLED')
      // The driver's history and the administrator's trip list name what happened, not a staff cancellation.
      assert.equal((await request('/driver/history','driver')).bookings.find(row=>row.id===booking.id).endReason,'pickup_failed')
      assert.equal((await request('/admin/trips?month=2030-01&limit=100&status=CANCELLED','admin')).trips.find(row=>row.id===booking.id).endReason,'pickup_failed')
      assert.equal((await pool.query('SELECT count(*)::int AS count FROM patient_transfer.resource_holds WHERE booking_id=$1 AND ends_at IS NULL',[booking.id])).rows[0].count,2)
      // FR-019/FR-020 (17 December 2026): the dispatcher sees what happened and releases both with one press, at the depot.
      const hold=(await request('/catalog','officer')).holds.find(item=>item.bookingId===booking.id)
      assert.deepEqual({vehicles:hold.vehicleIds,drivers:hold.driverIds,command:hold.event.command,reason:hold.event.reason,role:hold.event.role},
        {vehicles:[ids.vehicle],drivers:[ids.roster],command:'FAILED_PICKUP',reason:'Synthetic patient absent',role:'driver'})
      assert.equal((await request('/catalog','admin')).holds,undefined,'only dispatchers get the hold list')
      const both={resources:[{kind:'vehicles',id:ids.vehicle},{kind:'drivers',id:ids.roster}]}
      now=stamp('17','08:30')
      await request('/resources/ready','driver',both,403)
      for(const bad of [{},{resources:[]},{resources:[{kind:'boats',id:ids.vehicle}]},{resources:[both.resources[0],both.resources[0]]},{...both,locationId:ids.pickup},{...both,reason:'x'}])
        await request('/resources/ready','officer',bad,400)
      await request('/resources/ready','officer',{resources:[...both.resources,{kind:'vehicles',id:ids.vehicle2}]},409)
      assert.equal((await pool.query('SELECT count(*)::int AS count FROM patient_transfer.resource_holds WHERE booking_id=$1 AND ends_at IS NULL',[booking.id])).rows[0].count,2,'all or nothing')
      await request('/resources/ready','officer',both)
      assert.equal((await pool.query('SELECT count(*)::int AS count FROM patient_transfer.resource_holds WHERE booking_id=$1 AND ends_at IS NULL',[booking.id])).rows[0].count,0)
      const {rows:positions}=await pool.query('SELECT location_id,reason FROM patient_transfer.resource_position_updates WHERE confirmed_at=$1 ORDER BY vehicle_id NULLS LAST',[now])
      assert.deepEqual(positions,[{location_id:ids.depot,reason:'ยืนยันความพร้อม'},{location_id:ids.depot,reason:'ยืนยันความพร้อม'}])
      assert.equal((await request('/catalog','officer')).holds.some(item=>item.bookingId===booking.id),false)
      await request('/resources/ready','officer',both,409)
      await readyAll('17','08:31')
    })
    await t.test('after-departure reassignment validates handoff, old holds and stale driver',async()=>{
      let booking=await assigned('18')
      now=stamp('18','07:50');booking=await command(booking,'START_TRIP',{},'driver')
      booking=await command(booking,'DEPART_ORIGIN',{},'driver')
      now=stamp('18','07:55')
      for(const [kind,id] of [['vehicles',ids.vehicle2],['drivers',ids.roster2]]) await request(`/resources/${kind}/${id}/readiness`,'officer',{locationId:ids.pickup,reason:'Replacement crew verified at safe origin'})
      booking=await request(`/bookings/${booking.id}/modification`,'officer',{...scheduleBody(booking),vehicleId:ids.vehicle2,driverId:ids.roster2,
        originLocationId:ids.pickup,originKind:'handoff',reason:'Synthetic reassignment',arrangement:{locationId:ids.pickup,confirmedAt:new Date(now).toISOString(),note:'Old crew remains held; replacement confirmed at origin'}})
      assert.equal(booking.status,'ASSIGNED');assert.equal(booking.startedAt,null)
      assert.equal(booking.cancellationLocked,true)
      assert.equal(booking.resourceHold,true,'Dispatcher must still see released-crew holds')
      assert.equal((await request(`/bookings/${booking.id}`,'driver2')).resourceHold,false,'Replacement driver is blocked only by current-resource holds')
      await command(booking,'CANCEL',{reason:'Already underway'},'citizen',409)
      await command(booking,'START_TRIP',{},'driver',403)
      now=stamp('18','08:00');booking=await command(booking,'START_TRIP',{},'driver2')
      booking=await command(booking,'DEPART_ORIGIN',{},'driver2')
      now=stamp('18','08:05');booking=await command(booking,'CONFIRM_PICKUP',{},'driver2')
      booking=await command(booking,'DEPART_FOR_HOSPITAL',{},'driver2')
      now=stamp('18','08:40');booking=await command(booking,'CONFIRM_HANDOVER',{},'driver2')
      const {rows:notices}=await pool.query("SELECT recipient_id FROM patient_transfer.notifications WHERE booking_id=$1 AND template_key='ASSIGNMENT_CHANGED'",[booking.id])
      assert.deepEqual(new Set(notices.map(row=>row.recipient_id)),new Set([ids.citizen]))
      await readyAll('18')
    })
    await t.test('concurrent API assignment leaves exactly one committed reservation',async()=>{
      const bookings=[]
      for(let i=0;i<2;i++) {
        let booking=await intake('19');booking=await command(booking,'APPROVE')
        bookings.push(await request(`/bookings/${booking.id}/schedule`,'officer',scheduleBody(booking)))
      }
      const results=await Promise.all(bookings.map(async booking=>{
        const response=await globalThis.fetch(`${base}/api/bookings/${booking.id}/assignment`,{method:'POST',headers:{Authorization:`Bearer ${tokens.officer}`,'Content-Type':'application/json'},body:JSON.stringify(scheduleBody(booking))})
        return {status:response.status,body:await response.json()}
      }))
      assert.deepEqual(results.map(result=>result.status).sort(),[200,409])
      const winner=results.find(result=>result.status===200).body
      assert.equal((await pool.query('SELECT count(*)::int AS count FROM patient_transfer.schedules WHERE booking_id=ANY($1) AND committed AND released_at IS NULL',[bookings.map(booking=>booking.id)])).rows[0].count,1)
      await command(winner,'CANCEL',{reason:'Synthetic before-start cancellation'},'citizen')
    })
    await t.test('appointment modification is atomic; route failure preserves original details',async()=>{
      let booking=await assigned('21')
      booking=await request(`/bookings/${booking.id}/modification`,'officer',{...scheduleBody(booking),reason:'Appointment changed',bookingChanges:{appointmentAt:stamp('21','09:30')}})
      assert.equal(new Date(booking.appointmentAt).toISOString(),new Date(stamp('21','09:30')).toISOString())
      routingUnavailable=true
      await request(`/bookings/${booking.id}/modification`,'officer',{...scheduleBody(booking),reason:'Second change',bookingChanges:{appointmentAt:stamp('21','10:00')}},503)
      routingUnavailable=false
      const unchanged=await request(`/bookings/${booking.id}`,'citizen')
      assert.equal(unchanged.appointmentAt,booking.appointmentAt);assert.equal(unchanged.revision,booking.revision)
      await command(booking,'CANCEL',{reason:'Synthetic cleanup'},'citizen')
    })
    await t.test('admin closure flags existing assignment and suspension immediately revokes access',async()=>{
      const booking=await assigned('20')
      await request('/admin/closures','officer',{date:'2030-01-20',reason:'Synthetic closure'},403)
      await request('/admin/closures','admin',{date:'2030-01-20',reason:'Synthetic closure'})
      const affected=await request(`/bookings/${booking.id}`,'officer')
      assert.equal(affected.status,'ASSIGNED');assert.equal(affected.scheduleReviewRequired,true)
      await pool.query('UPDATE patient_transfer.users SET active=false WHERE id=$1',[ids.driver])
      await request('/auth/me','driver',undefined,401)
    })
    await t.test('FR-053 administrators set service hours; affected work is flagged for review, never cancelled',async()=>{
      const body=(opensAt,closesAt,revision)=>({opensAt,closesAt,reason:'Approved municipal service hours',expectedRevision:revision})
      let settings=(await request('/admin/service-data','admin')).settings
      assert.deepEqual([settings.opensAt,settings.closesAt],['06:00','16:00'])
      await request('/admin/service-hours','officer',body('09:00','18:00',settings.revision),403)
      for(const [opensAt,closesAt] of [['10:00','11:00'],['7:00','18:00'],['18:00','08:00']]) await request('/admin/service-hours','admin',body(opensAt,closesAt,settings.revision),400)
      await request('/admin/service-hours','admin',body('09:00','18:00',settings.revision-1),409)
      // A new assigned trip on the second vehicle/driver; its 09:00 appointment is before the new 09:30 opening.
      const second=booking=>({...scheduleBody(booking),vehicleId:ids.vehicle2,driverId:ids.roster2})
      let trip=await command(await intake('24'),'APPROVE')
      trip=await request(`/bookings/${trip.id}/schedule`,'officer',second(trip))
      trip=await request(`/bookings/${trip.id}/assignment`,'officer',second(trip))
      const {rows:[planned]}=await pool.query(`SELECT to_char(departure_at AT TIME ZONE 'Asia/Bangkok','HH24:MI') AS departure
        FROM patient_transfer.schedules WHERE booking_id=$1 AND committed AND released_at IS NULL`,[trip.id])
      assert.ok(planned.departure<'09:00',planned.departure) // departing before opening alone is allowed
      try {
      const saved=await request('/admin/service-hours','admin',body('09:30','18:00',settings.revision))
      assert.ok(saved.affectedCount>=1)
      const flagged=await request('/bookings/'+trip.id,'officer')
      assert.equal(flagged.status,'ASSIGNED');assert.equal(flagged.scheduleReviewRequired,true)
      const config=await (await globalThis.fetch(`${base}/api/config`)).json()
      assert.deepEqual([config.opensAt,config.closesAt],['09:30','18:00'])
      const audit=(await auditEvents()).find(event=>event.action==='UPDATE_SERVICE_HOURS'&&event.after.opensAt==='09:30')
      assert.deepEqual([audit.before.opensAt,audit.after.opensAt],['06:00','09:30'])
      // Booking intake follows the configured hours: 17:00 is now allowed, 08:00 is not.
      await intake('23',{appointmentAt:stamp('23','17:00')})
      const early=await intake('23',{appointmentAt:stamp('23','08:00')},422)
      assert.deepEqual([early.details.code,early.details.opensAt],['BOOKING_OUTSIDE_HOURS','09:30'])
      // The database refuses to (re)commit a schedule outside the configured hours.
      const client=await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query('UPDATE patient_transfer.schedules SET committed=false WHERE booking_id=$1 AND released_at IS NULL',[trip.id])
        await assert.rejects(client.query('UPDATE patient_transfer.schedules SET committed=true WHERE booking_id=$1 AND released_at IS NULL',[trip.id]),error=>error.code==='23514'&&/service hours/.test(error.message))
      } finally {await client.query('ROLLBACK');client.release()}
      } finally {
        settings=(await request('/admin/service-data','admin')).settings
        await request('/admin/service-hours','admin',body('06:00','16:00',settings.revision))
      }
      assert.equal((await request('/bookings/'+trip.id,'officer')).scheduleReviewRequired,true)
    })
    await t.test('FR-054 administrators set the municipal contact phone; the deployment value applies until then',async()=>{
      const body=(contactPhone,revision)=>({contactPhone,expectedRevision:revision})
      const config=async()=>(await (await globalThis.fetch(`${base}/api/config`)).json()).contactPhone
      let settings=(await request('/admin/service-data','admin')).settings
      assert.deepEqual([settings.contactPhone,settings.contactPhoneSource],['0800000001','deployment'])
      assert.equal(await config(),'0800000001')
      await request('/admin/contact-phone','officer',body('053000000',settings.revision),403)
      for(const phone of ['12345','080000000a','1800000000','+6612','']) await request('/admin/contact-phone','admin',body(phone,settings.revision),400)
      await request('/admin/contact-phone','admin',{...body('053000000',settings.revision),reason:' '},400)
      await request('/admin/contact-phone','admin',body('053000000',settings.revision-1),409)
      try {
        assert.equal((await request('/admin/contact-phone','admin',body('053-000-000',settings.revision))).contactPhone,'053000000')
        assert.equal(await config(),'053000000')
        settings=(await request('/admin/service-data','admin')).settings
        assert.deepEqual([settings.contactPhone,settings.contactPhoneSource],['053000000','settings'])
        assert.equal((await request('/admin/contact-phone','admin',body('+66 81 234 5678',settings.revision))).contactPhone,'0812345678')
        const audit=(await auditEvents()).find(event=>event.action==='UPDATE_CONTACT_PHONE'&&event.after.contactPhone==='0812345678')
        assert.deepEqual([audit.before.contactPhone,audit.after.contactPhone],['053000000','0812345678'])
      } finally {await pool.query('UPDATE patient_transfer.service_settings SET contact_phone=NULL')}
      assert.equal(await config(),'0800000001')
    })
    await t.test('FR-050 deleting a closure opens the day again, keeps waiting reviews and is audited',async()=>{
      const day={appointmentAt:'2030-03-14T09:00:00+07:00'}
      const existing=await intake('14',day)
      const closed=await request('/admin/closures','admin',{date:'2030-03-14',reason:'Synthetic mistake',expectedRevision:0})
      assert.equal(closed.affectedCount,1)
      assert.equal((await intake('14',day,422)).details.code,'BOOKING_DATE_CLOSED')
      const remove=(role,date,expectedRevision,status)=>request(`/admin/closures/${date}/delete`,role,{expectedRevision},status)
      await remove('officer','2030-03-14',closed.revision,403)
      await remove('admin','2030-03-14',closed.revision+1,409)
      await remove('admin','2030-03-15',1,404)
      await remove('admin','2030-02-30',1,400)
      assert.deepEqual(await remove('admin','2030-03-14',closed.revision),{deleted:true,date:'2030-03-14'})
      assert.ok(!(await request('/admin/service-data','admin')).closures.some(row=>row.date==='2030-03-14'))
      await intake('14',day)
      const kept=await request(`/bookings/${existing.id}`,'officer')
      assert.deepEqual([kept.status,kept.scheduleReviewRequired],['REQUESTED',true])
      const audit=(await auditEvents()).find(event=>event.action==='DELETE_CLOSURE')
      assert.deepEqual([audit.before.date,audit.before.reason,audit.after],['2030-03-14','Synthetic mistake',null])
      // The same date can be closed again.
      const again=await request('/admin/closures','admin',{date:'2030-03-14',reason:'Synthetic again',expectedRevision:0})
      await remove('admin','2030-03-14',again.revision)
    })
    await t.test('FR-057 citizens may make only the set number of bookings per hour, even at the same moment',async()=>{
      const limit=async(bookingsPerHour,status)=>request('/admin/booking-limit','admin',{bookingsPerHour,expectedRevision:(await request('/admin/service-data','admin')).settings.revision},status)
      const revision=(await request('/admin/service-data','admin')).settings.revision
      await request('/admin/booking-limit','officer',{bookingsPerHour:2,expectedRevision:revision},403)
      for(const value of [0,21,1.5,'2',null]) await limit(value,400)
      await request('/admin/booking-limit','admin',{bookingsPerHour:2,expectedRevision:revision-1},409)
      const slots=async(status)=>request('/booking-slots?date=2030-03-12','citizen',undefined,status)
      try {
        await limit(1)
        assert.deepEqual(await slots(),{date:'2030-03-12',fullHours:[]})
        const day=clock=>({appointmentAt:`2030-03-12T${clock}:00+07:00`})
        // Two people submit for the same hour at the same moment: exactly one is accepted.
        const raced=await Promise.allSettled([intake('12',day('09:00')),intake('12',day('09:00'))])
        assert.deepEqual(raced.map(result=>result.status).sort(),['fulfilled','rejected'])
        const refused=await intake('12',day('09:00'),422)
        assert.deepEqual([refused.details.code,refused.details.field],['BOOKING_HOUR_FULL','time'])
        // Only whole hours can be booked.
        for(const clock of ['10:30','10:01','15:59']) assert.deepEqual((({code,field})=>[code,field])((await intake('12',day(clock),422)).details),['BOOKING_NOT_HOURLY','time'])
        await intake('12',{appointmentAt:'2030-03-12T10:00:00.001+07:00'},422)
        // The next hour is free, and exactly 16:00 is a place of its own.
        await intake('12',day('10:00'));await intake('12',day('15:00'));await intake('12',day('16:00'))
        assert.deepEqual((await slots()).fullHours,[9,10,15,16])
        // Rejection gives the place back.
        await command(raced.find(result=>result.status==='fulfilled').value,'REJECT',{reason:'Synthetic',rejectionKind:'other'})
        assert.deepEqual((await slots()).fullHours,[10,15,16])
        await intake('12',day('09:00'))
        // A higher limit opens the hour again; lowering it keeps the bookings already made.
        await limit(2);assert.deepEqual((await slots()).fullHours,[])
        await intake('12',day('09:00'));await limit(1)
        assert.deepEqual((await slots()).fullHours,[9,10,15,16])
        const audit=(await auditEvents()).find(event=>event.action==='UPDATE_BOOKING_LIMIT'&&event.before?.bookingsPerHour===2&&event.after.bookingsPerHour===1)
        assert.ok(audit)
        await request('/booking-slots?date=2030-02-30','citizen',undefined,400)
        await request('/booking-slots?date=2030-03-12','officer',undefined,403)
      } finally {await limit(20)}
    })
    await t.test('master edits preserve snapshots and require explicit verified configuration acceptance',async()=>{
      await request('/admin/service-data','citizen',undefined,403)
      await request('/admin/service-data','officer',undefined,403)
      const priorClosure=(await request('/admin/service-data','admin')).closures.find(row=>row.date==='2030-01-20')
      await request('/admin/closures','admin',{date:priorClosure.date,active:false,reason:'Synthetic reopening',expectedRevision:priorClosure.revision})
      await pool.query('UPDATE patient_transfer.users SET active=true WHERE id=$1',[ids.driver])
      const outstanding=(await pool.query("SELECT id FROM patient_transfer.bookings WHERE status='ASSIGNED' AND started_at IS NULL")).rows
      for(const row of outstanding) await command(await request('/bookings/'+row.id,'officer'),'CANCEL',{reason:'Synthetic cleanup before independent master test'},'citizen')
      await readyAll('24')
      const master={name:'Synthetic versioned hospital',active:true,latitude:18.61,longitude:99.06,reason:'Approved synthetic master'}
      const hospital=await request('/admin/hospitals','admin',master)
      let booking=await intake('25',{hospitalId:hospital.id})
      booking=await command(booking,'APPROVE')
      booking=await request('/bookings/'+booking.id+'/schedule','officer',scheduleBody(booking))
      const original=booking.hospitalLocationId
      assert.equal(booking.hospitalLatitude,18.61)
      const changed=await request('/admin/hospitals/'+hospital.id,'admin',{...master,latitude:18.62,expectedRevision:hospital.revision})
      assert.notEqual(changed.locationId,original);assert.equal(changed.affectedCount,1)
      await request('/admin/hospitals/'+hospital.id,'admin',{...master,expectedRevision:hospital.revision},409)
      booking=await request('/bookings/'+booking.id,'officer')
      assert.equal(booking.hospitalLocationId,original);assert.equal(booking.status,'SCHEDULED');assert.equal(booking.scheduleReviewRequired,true)
      // FR-058: maps open the corrected position at once; the planned location and times still wait for the dispatcher.
      assert.equal(booking.hospitalLatitude,18.62)
      const untouchedSchedule=booking.schedule
      await request('/bookings/'+booking.id+'/schedule','officer',scheduleBody(booking),409)
      await request('/bookings/'+booking.id+'/configuration-preview','admin',scheduleBody(booking),403)
      const preview=await request('/bookings/'+booking.id+'/configuration-preview','officer',scheduleBody(booking))
      assert.deepEqual((await request('/bookings/'+booking.id,'officer')).schedule,untouchedSchedule)
      const acceptance={...scheduleBody(booking),acceptConfiguration:true,expectedConfigurationRevision:preview.configurationRevision,reason:'Verified current location and recalculated proposal'}
      await request('/bookings/'+booking.id+'/schedule','officer',{...acceptance,expectedConfigurationRevision:preview.configurationRevision-1},409)
      routingUnavailable=true
      await request('/bookings/'+booking.id+'/schedule','officer',acceptance,503)
      routingUnavailable=false
      assert.equal((await request('/bookings/'+booking.id,'officer')).hospitalLocationId,original)
      booking=await request('/bookings/'+booking.id+'/schedule','officer',acceptance)
      assert.equal(booking.hospitalLocationId,changed.locationId);assert.equal(booking.scheduleReviewRequired,false);assert.equal(booking.status,'SCHEDULED')
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM patient_transfer.configuration_reviews WHERE booking_id=$1 AND accepted_at IS NULL',[booking.id])).rows[0].n,0)
      await assert.rejects(pool.query('UPDATE patient_transfer.locations SET point=ST_SetSRID(ST_MakePoint(99,18),4326)::geography WHERE id=$1',[original]),error=>error.code==='23514')
      const future=await intake('25',{hospitalId:hospital.id})
      assert.equal(future.hospitalLocationId,changed.locationId)
      const data=await request('/admin/service-data','admin')
      assert.equal(JSON.stringify(data).includes(booking.id),false)
      const depot=await request('/admin/depot','admin',{name:'Versioned depot',latitude:data.settings.latitude+0.001,longitude:data.settings.longitude,expectedRevision:data.settings.revision})
      assert.notEqual(depot.locationId,data.settings.locationId)
      assert.equal((await pool.query('SELECT location_id FROM patient_transfer.vehicles WHERE id=$1',[ids.vehicle])).rows[0].location_id,ids.depot)
      const village=data.villages[0]
      // FR-010: villages carry no area geometry; area fields are refused.
      await request('/admin/villages/'+village.id,'admin',{name:village.name,number:village.number,active:true,shape:'circle',latitude:18,longitude:99,radiusMetres:100,reason:'Area refused',expectedRevision:village.revision},400)
      await request('/admin/villages/'+village.id,'admin',{name:village.name,number:village.number,active:true,expectedRevision:village.revision})
      const {rows:[noReason]}=await pool.query("SELECT actor_id,reason,before_data,after_data FROM patient_transfer.audit_logs WHERE action='UPDATE_VILLAGE' AND entity_id=$1 ORDER BY recorded_at DESC LIMIT 1",[village.id])
      assert.equal(noReason.reason,null);assert.ok(noReason.actor_id&&noReason.before_data&&noReason.after_data)
      await request('/admin/villages/'+village.id,'admin',{name:village.name,number:village.number,active:true,reason:'Stale village',expectedRevision:village.revision},409)
      const added=await request('/admin/villages','admin',{name:'หมู่บ้านใหม่',number:98,active:true,reason:'Approved new village'})
      assert.deepEqual(Object.keys(added).sort(),['active','affectedCount','id','latitude','longitude','name','number','revision'])
      const closed=await request('/admin/closures','admin',{date:'2030-01-26',reason:'Approved closure',expectedRevision:0})
      await request('/admin/closures','admin',{date:closed.date,active:false,expectedRevision:closed.revision})
      const reopened=(await request('/admin/service-data','admin')).closures.find(row=>row.date===closed.date)
      assert.deepEqual([reopened.active,reopened.reason],[false,'Approved closure'])
      await request('/admin/closures','admin',{date:closed.date,expectedRevision:reopened.revision},400)
      await request('/admin/closures','admin',{date:'2030-01-27',active:false},400)
      assert.equal((await request('/catalog','officer')).closures?.includes?.('2030-01-26')??false,false)
    })
    await t.test('LINE outbox retries safely and excludes patient details',async()=>{
      await pool.query('UPDATE patient_transfer.users SET line_subject=$1 WHERE id=$2',[`U${'b'.repeat(32)}`,ids.citizen])
      const {rows:[booking]}=await pool.query('SELECT id FROM patient_transfer.bookings ORDER BY submitted_at LIMIT 1')
      const retryId=randomUUID()
      const payload=(await pool.query("SELECT message_data FROM patient_transfer.notifications WHERE booking_id=$1 AND template_key='REQUEST_RECEIVED' LIMIT 1",[booking.id])).rows[0].message_data
      await pool.query(`INSERT INTO patient_transfer.notifications(id,booking_id,recipient_id,deduplication_key,template_key,next_attempt_at,message_data)
        VALUES($1,$2,$3,$4,'SYNTHETIC_RETRY','2030-01-12T00:00:00Z',$5)`,[retryId,booking.id,ids.citizen,`synthetic:${retryId}`,payload])
      let retryAttempts=0
      const messages=[]
      const sender=async message=>{
        messages.push(message)
        if(message.retryKey===retryId&&retryAttempts++===0) return {ok:false,retry:true,code:'LINE_HTTP_429'}
        return {ok:true}
      }
      await deliverNotifications(pool,sender,{limit:1000,now:'2030-01-25T00:00:00Z',publicAppUrl:'https://municipality.example'})
      const failed=(await pool.query('SELECT * FROM patient_transfer.notifications WHERE id=$1',[retryId])).rows[0]
      assert.equal(failed.status,'FAILED');assert.equal(failed.attempts,1);assert.ok(failed.next_attempt_at)
      await deliverNotifications(pool,sender,{limit:1000,now:'2030-01-25T00:03:00Z',publicAppUrl:'https://municipality.example'})
      const sent=(await pool.query('SELECT * FROM patient_transfer.notifications WHERE id=$1',[retryId])).rows[0]
      assert.equal(sent.status,'SENT');assert.equal(sent.attempts,2)
      assert.ok(messages.every(message=>!message.text.includes('Synthetic patient')&&!message.text.includes('0800000000')&&!message.text.includes('18.59')))
      assert.equal(messages.filter(message=>message.retryKey===retryId).length,2)
    })
    await t.test('FR-055 service-hour driver days let an opening-time appointment beyond the 60-day horizon be scheduled',async()=>{
      const {rows:[{depot}]}=await pool.query('SELECT depot_location_id AS depot FROM patient_transfer.service_settings')
      now=stamp('31','10:00')
      for(const [kind,id] of [['vehicles',ids.vehicle],['drivers',ids.roster]]) await request(`/resources/${kind}/${id}/readiness`,'officer',{locationId:depot,reason:'Synthetic readiness at the current depot'})
      now=stamp('12','06:00')
      // The hourly sync gives every driver the service hours (06:00-16:00 here).
      await pool.query("UPDATE patient_transfer.drivers SET daily_starts='06:00',daily_ends='16:00' WHERE id=$1",[ids.roster])
      const day='2030-03-20'
      assert.equal((await pool.query('SELECT count(*)::int AS count FROM patient_transfer.availability_windows WHERE driver_id=$1 AND daily_on=$2',[ids.roster,day])).rows[0].count,0)
      let booking=await intake('20',{appointmentAt:`${day}T06:00:00+07:00`})
      booking=await command(booking,'APPROVE')
      booking=await request(`/bookings/${booking.id}/schedule`,'officer',{...scheduleBody(booking),originLocationId:booking.depotLocationId})
      const {rows:[schedule]}=await pool.query('SELECT departure_at FROM patient_transfer.schedules WHERE booking_id=$1',[booking.id])
      assert.ok(schedule.departure_at<new Date(`${day}T06:00:00+07:00`)&&schedule.departure_at>=new Date(`${day}T04:30:00+07:00`))
      const {rows:[generated]}=await pool.query('SELECT starts_at,ends_at FROM patient_transfer.availability_windows WHERE driver_id=$1 AND daily_on=$2 AND retired_at IS NULL',[ids.roster,day])
      assert.deepEqual([generated.starts_at.toISOString(),generated.ends_at.toISOString()],['2030-03-19T23:00:00.000Z','2030-03-20T09:00:00.000Z'])
    })
    await t.test('FR-044 delete: current or future work blocks; only finished work hides the record and frees plate, account link and username',async()=>{
      const {rows:[{depot}]}=await pool.query('SELECT depot_location_id AS depot FROM patient_transfer.service_settings')
      now=stamp('12','06:00')
      const account=await request('/admin/accounts','admin',{name:'Synthetic leaving driver',username:'leaving-driver',role:'driver',active:true,password,reason:'Synthetic account'},201)
      let vehicle=await request('/admin/resources/vehicles','admin',{name:'Synthetic leaving vehicle',plate:'SYNTHETIC-LEAVE',vehicleType:'Synthetic transport',active:true,capabilities:['standard'],reason:'Synthetic vehicle'},201)
      assert.deepEqual([vehicle.locationId,vehicle.availableAt],[depot,new Date(now).toISOString()])
      // A record saved before the depot moved still points at the old depot; the scheduler must start it at the current one.
      vehicle.revision=Number((await pool.query('UPDATE patient_transfer.vehicles SET location_id=$1 WHERE id=$2 RETURNING revision',[ids.depot,vehicle.id])).rows[0].revision)
      let driver=await request('/admin/resources/drivers','admin',{name:account.name,userId:account.id,phone:'0800000008',capabilities:['standard'],active:true,reason:'Synthetic driver'},201)
      await request(`/admin/resources/vehicles/${vehicle.id}/windows`,'admin',{expectedResourceRevision:vehicle.revision,startsAt:stamp('22','05:00'),endsAt:stamp('22','17:00'),reason:'Synthetic window'},201)
      const body=booking=>({eventId:randomUUID(),expectedRevision:booking.revision,vehicleId:vehicle.id,driverId:driver.id,originLocationId:depot})
      let booking=await command(await intake('22'),'APPROVE')
      booking=await request(`/bookings/${booking.id}/schedule`,'officer',body(booking))
      const resources=async()=>{const catalog=await request('/catalog','admin');return [catalog.vehicles.find(row=>row.id===vehicle.id),catalog.drivers.find(row=>row.id===driver.id)]}
      ;[vehicle,driver]=await resources()
      assert.deepEqual([vehicle.used,vehicle.busy,driver.used,driver.busy],[true,true,true,true])
      for(const [kind,row] of [['vehicles',vehicle],['drivers',driver]])
        assert.equal((await request(`/admin/resources/${kind}/${row.id}/delete`,'admin',{expectedRevision:row.revision,reason:'Synthetic'},409)).details.code,'RESOURCE_UNFINISHED_WORK')
      booking=await request(`/bookings/${booking.id}/assignment`,'officer',body(booking))
      now=stamp('22','07:00');tokens.leaving=(await request('/auth/login',null,{username:'leaving-driver',password})).token
      now=stamp('22','07:50');booking=await command(booking,'START_TRIP',{},'leaving')
      booking=await command(booking,'DEPART_ORIGIN',{},'leaving')
      now=stamp('22','08:05');booking=await command(booking,'CONFIRM_PICKUP',{},'leaving')
      booking=await command(booking,'DEPART_FOR_HOSPITAL',{},'leaving')
      now=stamp('22','08:40');booking=await command(booking,'CONFIRM_HANDOVER',{},'leaving')
      assert.equal(booking.status,'COMPLETED')
      ;[vehicle,driver]=await resources()
      assert.equal(vehicle.busy,true,'readiness hold still open')
      now=stamp('22','09:10')
      for(const [kind,id] of [['vehicles',vehicle.id],['drivers',driver.id]]) await request(`/resources/${kind}/${id}/readiness`,'officer',{locationId:depot,reason:'Synthetic readiness'})
      ;[vehicle,driver]=await resources()
      assert.deepEqual([vehicle.busy,driver.busy],[false,false])
      now=stamp('22','10:00')
      assert.deepEqual(await request(`/admin/resources/vehicles/${vehicle.id}/delete`,'admin',{expectedRevision:vehicle.revision,reason:'Synthetic sold'}),{id:vehicle.id,deleted:true,historyKept:true})
      assert.deepEqual(await request(`/admin/resources/drivers/${driver.id}/delete`,'admin',{expectedRevision:driver.revision,reason:'Synthetic left'}),{id:driver.id,deleted:true,historyKept:true})
      const {rows:[hiddenVehicle]}=await pool.query('SELECT active,deleted_at FROM patient_transfer.vehicles WHERE id=$1',[vehicle.id])
      assert.equal(hiddenVehicle.active,false);assert.ok(hiddenVehicle.deleted_at)
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM patient_transfer.availability_windows WHERE driver_id=$1 AND ends_at>$2',[driver.id,now])).rows[0].n,0)
      ;[vehicle,driver]=await resources()
      assert.deepEqual([vehicle.deleted,driver.deleted],[true,true])
      await request(`/admin/resources/vehicles/${vehicle.id}`,'admin',{name:'x',plate:'SYNTHETIC-LEAVE',vehicleType:'Synthetic transport',capabilities:['standard'],active:true,reason:'Synthetic',expectedRevision:vehicle.revision},404)
      const history=await request(`/bookings/${booking.id}`)
      assert.equal(history.status,'COMPLETED')
      const {rows:[snapshot]}=await pool.query('SELECT vehicle_plate_snapshot FROM patient_transfer.schedules WHERE booking_id=$1 AND committed',[booking.id])
      assert.equal(snapshot.vehicle_plate_snapshot,'SYNTHETIC-LEAVE')
      // The plate and account link are free again: the same plate and the same login can be added anew.
      const again=await request('/admin/resources/vehicles','admin',{name:'Synthetic returning vehicle',plate:'SYNTHETIC-LEAVE',vehicleType:'Synthetic transport',active:true,capabilities:['standard'],reason:'Synthetic re-add'},201)
      assert.notEqual(again.id,vehicle.id)
      const relinked=await request('/admin/resources/drivers','admin',{name:account.name,userId:account.id,phone:'0800000008',capabilities:['standard'],active:true,reason:'Synthetic re-add'},201)
      tokens.leaving=(await request('/auth/login',null,{username:'leaving-driver',password})).token
      assert.equal((await request('/auth/me','leaving')).driverId,relinked.id)
      // The account: linked to a driver on the roster, refused; after that driver is removed, hidden (it drove a trip).
      let staff=(await request('/admin/accounts','admin')).accounts.find(row=>row.id===account.id)
      assert.equal((await request(`/admin/accounts/${account.id}/delete`,'admin',{expectedRevision:staff.revision,reason:'Synthetic'},409)).details.code,'ACCOUNT_LINKED_DRIVER')
      const fresh=(await request('/catalog','admin')).drivers.find(row=>row.id===relinked.id)
      assert.deepEqual(await request(`/admin/resources/drivers/${relinked.id}/delete`,'admin',{expectedRevision:fresh.revision,reason:'Synthetic'}),{id:relinked.id,deleted:true,historyKept:false})
      staff=(await request('/admin/accounts','admin')).accounts.find(row=>row.id===account.id)
      assert.deepEqual([staff.used,staff.linkedDriver],[true,false])
      assert.deepEqual(await request(`/admin/accounts/${account.id}/delete`,'admin',{expectedRevision:staff.revision,reason:'Synthetic left'}),{id:account.id,deleted:true,historyKept:true})
      await request('/auth/me','leaving',undefined,401)
      await request('/auth/login',null,{username:'leaving-driver',password},401)
      assert.equal((await request('/admin/accounts','admin')).accounts.some(row=>row.id===account.id),false)
      const {rows:[hiddenAccount]}=await pool.query('SELECT active,deleted_at,display_name FROM patient_transfer.users WHERE id=$1',[account.id])
      assert.deepEqual([hiddenAccount.active,!!hiddenAccount.deleted_at,hiddenAccount.display_name],[false,true,'Synthetic leaving driver'])
      const reused=await request('/admin/accounts','admin',{name:'Synthetic new owner of the username',username:'leaving-driver',role:'dispatcher',active:true,password,reason:'Synthetic username reuse'},201)
      tokens.reused=(await request('/auth/login',null,{username:'leaving-driver',password})).token
      assert.equal((await request('/auth/me','reused')).id,reused.id)
      assert.equal((await request(`/bookings/${booking.id}`)).status,'COMPLETED')
    })
    await t.test('FR-055 driver hours are the service hours and bound the appointment: with 08:00-16:00 a driver leaves before 08:00 for a 09:00 appointment',async()=>{
      const {rows:[{depot}]}=await pool.query('SELECT depot_location_id AS depot FROM patient_transfer.service_settings')
      const setHours=async(opensAt,closesAt)=>{const {settings}=await request('/admin/service-data','admin');return request('/admin/service-hours','admin',{opensAt,closesAt,reason:'Synthetic service hours',expectedRevision:settings.revision})}
      now=stamp('12','06:00')
      const account=await request('/admin/accounts','admin',{name:'Synthetic office-hours driver',username:'office-driver',role:'driver',active:true,password,reason:'Synthetic account'},201)
      const base={name:account.name,userId:account.id,phone:'0800000007',capabilities:['standard'],active:true,reason:'Synthetic driver'}
      await request('/admin/resources/drivers','admin',{...base,dailyStartTime:'08:00',dailyEndTime:'16:00'},400)
      const driver=await request('/admin/resources/drivers','admin',base,201)
      await setHours('08:00','16:00')
      const {rows:[window]}=await pool.query("SELECT starts_at,ends_at FROM patient_transfer.availability_windows WHERE driver_id=$1 AND daily_on='2030-01-24' AND retired_at IS NULL",[driver.id])
      assert.deepEqual([window.starts_at.toISOString(),window.ends_at.toISOString()],['2030-01-24T01:00:00.000Z','2030-01-24T09:00:00.000Z'])
      const vehicle=await request('/admin/resources/vehicles','admin',{name:'Synthetic office-hours vehicle',plate:'SYNTHETIC-OFFICE',vehicleType:'Synthetic transport',active:true,capabilities:['standard'],reason:'Synthetic vehicle'},201)
      await request(`/admin/resources/vehicles/${vehicle.id}/windows`,'admin',{expectedResourceRevision:vehicle.revision,startsAt:stamp('24','04:00'),endsAt:stamp('24','20:00'),reason:'Synthetic window'},201)
      const body=booking=>({eventId:randomUUID(),expectedRevision:booking.revision,vehicleId:vehicle.id,driverId:driver.id,originLocationId:depot})
      // A citizen cannot book before the service hours, which are also the driver's hours.
      await intake('24',{appointmentAt:stamp('24','07:30')},422)
      let booking=await command(await intake('24'),'APPROVE')
      booking=await request(`/bookings/${booking.id}/schedule`,'officer',body(booking))
      booking=await request(`/bookings/${booking.id}/assignment`,'officer',body(booking))
      const {rows:[planned]}=await pool.query('SELECT departure_at FROM patient_transfer.schedules WHERE booking_id=$1 AND committed',[booking.id])
      assert.ok(planned.departure_at<new Date(stamp('24','08:00')),'departs before the hours begin')
      // Before 08:00 the driver already sees the day's trip and can start it at the planned departure.
      now=new Date(planned.departure_at.getTime()-15*60000).toISOString()
      tokens.office=(await request('/auth/login',null,{username:'office-driver',password})).token
      assert.ok((await request('/bookings','office')).bookings.some(item=>item.id===booking.id))
      now=new Date(planned.departure_at.getTime()-10*60000).toISOString()
      booking=await command(booking,'START_TRIP',{},'office')
      assert.ok(booking.startedAt,'trip started before the hours begin')
      // FR-035: the vehicle may actually leave before the planned departure.
      now=new Date(planned.departure_at.getTime()-5*60000).toISOString()
      booking=await command(booking,'DEPART_ORIGIN',{},'office')
      assert.equal(booking.status,'PICKING_UP')
      now=stamp('12','06:00')
      await setHours('06:00','16:00')
    })
    await t.test('a database guard that refuses a schedule names its rule (no general message)',async()=>{
      const day='29'
      const {rows:[{depot}]}=await pool.query('SELECT depot_location_id AS depot FROM patient_transfer.service_settings')
      now=stamp('27','10:00')
      for(const [kind,id] of [['vehicles',ids.vehicle],['drivers',ids.roster]]) await request(`/resources/${kind}/${id}/readiness`,'officer',{locationId:depot,reason:'Synthetic readiness at the current depot'})
      let booking=await intake(day)
      booking=await command(booking,'APPROVE')
      const body=()=>({...scheduleBody(booking),originLocationId:depot})
      const refuse=async(sql)=>{
        await pool.query(`CREATE FUNCTION patient_transfer.test_refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${sql} END $$`)
        await pool.query('CREATE TRIGGER test_refuse BEFORE INSERT OR UPDATE ON patient_transfer.schedules FOR EACH ROW EXECUTE FUNCTION patient_transfer.test_refuse()')
      }
      const drop=()=>pool.query('DROP TRIGGER IF EXISTS test_refuse ON patient_transfer.schedules; DROP FUNCTION IF EXISTS patient_transfer.test_refuse()')
      try {
        await refuse(`RAISE EXCEPTION 'Trip outside resource availability' USING ERRCODE='23514';`)
        let response=await request(`/bookings/${booking.id}/schedule`,'officer',body(),422)
        assert.deepEqual(response.details,[{code:'SHIFT',message:'Trip outside resource availability'}],JSON.stringify(response))
        await drop()
        await refuse(`RAISE EXCEPTION 'Some other rule' USING ERRCODE='23514', CONSTRAINT='schedules_test_rule';`)
        response=await request(`/bookings/${booking.id}/schedule`,'officer',body(),422)
        assert.deepEqual(response.details,[{code:'DATABASE_RULE',rule:'schedules_test_rule'}])
        assert.equal(JSON.stringify(response).includes('Synthetic'),false,'no patient data in the reply')
      } finally { await drop() }
      // Plain server checks name their reason too (here an old depot sent as the origin).
      const old=await request(`/bookings/${booking.id}/schedule`,'officer',{...body(),originLocationId:ids.depot},422)
      assert.equal(old.error,'Origin is not the booking depot snapshot')
      const scheduled=await request(`/bookings/${booking.id}/schedule`,'officer',body())
      assert.equal(scheduled.status,'SCHEDULED')
    })
    await t.test('Section 3.1: administrators list trips with reference, village, hospital, resources and status, never patient details',async()=>{
      now=stamp('12','06:00')
      for(const role of ['officer','office','citizen']) await request('/admin/trips?month=2030-01',role,undefined,403)
      for(const bad of ['','?month=2030-13','?month=2030-01&status=LOST','?month=2030-01&cursor=bad','?month=2030-01&limit=0','?month=2030-01&limit=101']) await request(`/admin/trips${bad}`,'admin',undefined,400)
      const all=[];let cursor=null
      let pages=0
      do { const page=await request(`/admin/trips?month=2030-01&limit=3${cursor?`&cursor=${cursor}`:''}`,'admin');all.push(...page.trips);cursor=page.nextCursor;pages++ } while(cursor)
      const {rows:[{n}]}=await pool.query("SELECT count(*)::int AS n FROM patient_transfer.bookings WHERE to_char(appointment_at AT TIME ZONE 'Asia/Bangkok','YYYY-MM')='2030-01'")
      assert.equal(all.length,n);assert.ok(pages>1,'pages are followed')
      assert.deepEqual(all.map(row=>row.id),(await request('/admin/trips?month=2030-01&limit=100','admin')).trips.map(row=>row.id),'paging keeps the newest-first order')
      assert.equal(new Set(all.map(row=>row.id)).size,all.length)
      const allowed=['id','reference','direction','status','appointmentAt','startedAt','handoverAt','villageNumber','villageName','hospitalName','vehicleName','vehiclePlate','driverName','endReason']
      for(const row of all) assert.deepEqual(Object.keys(row).sort(),[...allowed].sort())
      const text=JSON.stringify(all)
      for(const secret of ['Synthetic patient','0800000000','Synthetic address','18.59']) assert.equal(text.includes(secret),false,secret)
      const completed=all.find(row=>row.status==='COMPLETED')
      assert.ok(completed.handoverAt&&completed.vehicleName&&completed.driverName&&completed.villageNumber>=1)
      const first=await request('/admin/trips?month=2030-01&limit=1&status=CANCELLED,REJECTED','admin')
      assert.equal(Object.values(first.counts).reduce((sum,count)=>sum+count,0),n,'month totals ignore the filter and page size')
      for(const [status,count] of Object.entries(first.counts)) assert.equal(count,all.filter(row=>row.status===status).length,status)
      assert.deepEqual((await request('/admin/trips?month=2030-01&limit=100&status=CANCELLED,REJECTED','admin')).trips.map(row=>row.id),all.filter(row=>['CANCELLED','REJECTED'].includes(row.status)).map(row=>row.id),'several statuses')
      await request('/admin/trips?month=2030-01&status=CANCELLED,LOST','admin',undefined,400)
      const cancelled=(await request('/admin/trips?month=2030-01&status=CANCELLED','admin')).trips
      assert.ok(cancelled.length&&cancelled.every(row=>row.status==='CANCELLED'&&['requester_cancelled','staff_cancelled','pickup_failed'].includes(row.endReason)))
      for(const status of ['REJECTED','ABORTED']) for(const row of (await request(`/admin/trips?month=2030-01&status=${status}`,'admin')).trips)
        assert.ok(['no_capacity','not_eligible','pickup_failed','incident'].includes(row.endReason))
    })

    await t.test('FR-056 a dispatcher closes a booking whose appointment day passed as เลยวันนัด, with no notification',async()=>{
      const expired={reason:'เลยวันนัด',expired:true}
      // An earlier test moved the depot after these resources were last confirmed at the old one.
      const {rows:[{depot}]}=await pool.query('SELECT depot_location_id AS depot FROM patient_transfer.service_settings')
      now=stamp('26','04:00')
      for(const [kind,id] of [['vehicles',ids.vehicle],['drivers',ids.roster]]) await request(`/resources/${kind}/${id}/readiness`,'officer',{locationId:depot,reason:'Synthetic readiness at the current depot'})
      const requested=await intake('26')
      const approved=await command(await intake('26',{appointmentAt:stamp('26','11:00')}),'APPROVE')
      const scheduled=await assigned('26')
      const notices=async id=>(await pool.query('SELECT count(*)::int AS n FROM patient_transfer.notifications WHERE booking_id=$1',[id])).rows[0].n
      const before=await notices(scheduled.id)
      now=stamp('26','23:59')
      await command(requested,'CANCEL',expired,'officer',409)
      now=stamp('27','00:01')
      // Earlier account changes revoked the first driver session.
      tokens.driver=(await request('/auth/login',null,{username:'synthetic-driver',password})).token
      await command(requested,'CANCEL',expired,'citizen',403)
      await command(requested,'CANCEL',expired,'driver',403)
      await command(requested,'CANCEL',{...expired,reason:'other'},'officer',400)
      await command(requested,'CANCEL',{...expired,expired:false},'officer',400)
      // The driver sees the missed trip (minimal fields) until it is closed; other roles cannot read the list.
      const missed=(await request('/driver/missed','driver')).trips
      const mine=missed.find(row=>row.id===scheduled.id)
      assert.ok(mine,'missed trip listed')
      const {rows:[{village_id:missedVillage}]}=await pool.query('SELECT village_id FROM patient_transfer.bookings WHERE id=$1',[scheduled.id])
      await pool.query('UPDATE patient_transfer.bookings SET village_id=NULL WHERE id=$1',[scheduled.id])
      assert.equal((await request('/driver/missed','driver')).trips.find(row=>row.id===scheduled.id)?.villageName,null)
      await pool.query('UPDATE patient_transfer.bookings SET village_id=$2 WHERE id=$1',[scheduled.id,missedVillage])
      assert.deepEqual(Object.keys(mine).sort(),['appointmentAt','departureAt','direction','hospitalName','id','pickupAt','reference','villageName','villageNumber'])
      await request('/driver/missed','officer',undefined,403)
      for(const booking of [requested,approved,scheduled]) {
        const closed=await command(booking,'CANCEL',expired)
        assert.equal(closed.status,'CANCELLED');assert.equal(closed.expired,true)
        // Closed while still waiting: it never had a vehicle.
        assert.equal(closed.noVehicle===true,booking!==scheduled)
      }
      assert.equal(await notices(scheduled.id),before,'no message to requester or driver')
      assert.equal((await request('/driver/missed','driver')).trips.some(row=>row.id===scheduled.id),false)
      const {rows:[schedule]}=await pool.query('SELECT released_at FROM patient_transfer.schedules WHERE booking_id=$1 AND committed ORDER BY created_at DESC LIMIT 1',[scheduled.id])
      assert.ok(schedule.released_at,'reservation released')
      assert.equal((await request(`/bookings/${requested.id}`,'citizen')).expired,true)
      assert.equal((await request(`/bookings/${requested.id}`,'citizen')).noVehicle,true)
      const trips=(await request('/admin/trips?month=2030-01&status=CANCELLED&limit=100','admin')).trips
      assert.equal(trips.find(row=>row.id===scheduled.id).endReason,'expired')
      for(const booking of [requested,approved]) assert.equal(trips.find(row=>row.id===booking.id).endReason,'no_vehicle')
      const month=await monthlyReport(pool,{role:'admin'},'2030-01',now)
      assert.equal(month.summary.noVehicle,2);assert.ok(month.summary.other_cancelled>=3,'still counted once, in other_cancelled')
      // Minimized audit: booking number, status change and fixed outcome, never the typed reason or patient details.
      const audit=(await auditEvents())
      const closure=audit.find(row=>row.entityType==='booking'&&row.action==='CANCEL'&&row.reference===scheduled.reference)
      assert.ok(closure,'closure audited')
      assert.equal(closure.fromStatus,'ASSIGNED');assert.equal(closure.toStatus,'CANCELLED');assert.equal(closure.endReason,'expired');assert.equal(closure.actorRole,'dispatcher')
      assert.equal(closure.reason??null,null)
      assert.equal(audit.find(row=>row.action==='CANCEL'&&row.reference===approved.reference).endReason,'no_vehicle')
      // Driver records are left out: they hold the driver's own phone, which is the same synthetic number.
      const audited=JSON.stringify(audit.filter(row=>row.entityType!=='drivers'))
      for(const secret of ['Synthetic patient','0800000000','Synthetic address']) assert.equal(audited.includes(secret),false,secret)
      await request('/admin/audit','officer',undefined,403)
    })
    await t.test('FR-058 hospital-to-home bookings use the same flow, worked forward from the collection time',async()=>{
      // Earlier tests end these accounts' sessions; sign them in again.
      for(const role of ['driver','other']) {
        await pool.query('UPDATE patient_transfer.users SET active=true WHERE id=$1',[ids[role]])
        tokens[role]=newToken()
        await pool.query(`INSERT INTO patient_transfer.auth_sessions(user_id,token_hash,access_version,created_at,expires_at)
          SELECT id,$1,access_version,'2029-01-01T00:00:00Z','2031-01-01T00:00:00Z' FROM patient_transfer.users WHERE id=$2`,[tokenHash(tokens[role]),ids[role]])
      }
      const limit=async bookingsPerHour=>request('/admin/booking-limit','admin',{bookingsPerHour,expectedRevision:(await request('/admin/service-data','admin')).settings.revision})
      const at=clock=>({appointmentAt:`2030-03-19T${clock}:00+07:00`}),home={direction:'TO_HOME'}
      const same=(actual,clock)=>assert.equal(new Date(actual).toISOString(),new Date(at(clock).appointmentAt).toISOString())
      const plan=async(booking,extra={})=>{
        const body=()=>({...scheduleBody(booking),originLocationId:booking.depotLocationId,...extra})
        booking=await command(booking,'APPROVE')
        booking=await request(`/bookings/${booking.id}/schedule`,'officer',body())
        return request(`/bookings/${booking.id}/assignment`,'officer',body())
      }
      try {
        // One hourly limit for both directions together (owner decision 23 December 2026).
        await limit(1)
        const outbound=await intake('19',at('09:00'))
        assert.equal(outbound.direction,'TO_HOSPITAL')
        assert.equal((await intake('19',{...at('09:00'),...home},422)).details.code,'BOOKING_HOUR_FULL')
        let trip=await intake('19',{...at('14:00'),...home})
        assert.equal(trip.direction,'TO_HOME')
        assert.equal((await intake('19',at('14:00'),422)).details.code,'BOOKING_HOUR_FULL')
        assert.deepEqual((await request('/booking-slots?date=2030-03-19','citizen')).fullHours,[9,14])
        for(const direction of ['HOME','',null]) assert.equal((await intake('19',{...at('11:00'),direction},400)).details.field,'direction')

        // Neither another citizen nor a driver it is not assigned to can open it.
        for(const role of ['other','driver']) await request(`/bookings/${trip.id}`,role,undefined,403)
        routed.length=0
        trip=await plan(trip)
        const {rows:[place]}=await pool.query('SELECT hospital_location_snapshot AS hospital FROM patient_transfer.bookings WHERE id=$1',[trip.id])
        assert.deepEqual(routed.slice(-2),[[trip.depotLocationId,place.hospital],[place.hospital,trip.id]])
        same(trip.schedule.pickupAt,'14:00');same(trip.schedule.departureAt,'13:45');same(trip.schedule.arrivalAt,'14:15')
        assert.ok(Number.isFinite(trip.hospitalLatitude)&&Number.isFinite(trip.hospitalLongitude))
        assert.equal((await pool.query('SELECT direction FROM patient_transfer.schedules WHERE booking_id=$1 AND committed',[trip.id])).rows[0].direction,'TO_HOME')

        // A dispatcher's time change moves the collection with it.
        const change=clock=>request(`/bookings/${trip.id}/modification`,'officer',{...scheduleBody(trip),originLocationId:trip.depotLocationId,reason:'Synthetic time change',bookingChanges:at(clock)})
        trip=await change('15:00');same(trip.schedule.pickupAt,'15:00')
        trip=await change('14:00');same(trip.schedule.pickupAt,'14:00')

        // The vehicle ends at the patient's home, so no later trip can start "from that hospital".
        let later=await command(await intake('19',at('16:00')),'APPROVE')
        const chained=await request(`/bookings/${later.id}/schedule`,'officer',{...scheduleBody(later),originLocationId:place.hospital,originKind:'previous_hospital',previousBookingId:trip.id},409)
        assert.ok(chained.details.some(issue=>issue.code==='LOCATION'))

        // Same patient, time and hospital the other way is a different trip, not a duplicate.
        await limit(20)
        const opposite=await intake('19',at('14:00')),twin=await intake('19',{...at('14:00'),...home})
        const duplicates=(await request(`/bookings/${trip.id}/review`)).duplicates.map(row=>row.id)
        assert.ok(duplicates.includes(twin.id));assert.ok(!duplicates.includes(opposite.id))

        now=at('13:40').appointmentAt
        trip=await command(trip,'START_TRIP',{},'driver');trip=await command(trip,'DEPART_ORIGIN',{},'driver')
        now=at('14:00').appointmentAt;trip=await command(trip,'CONFIRM_PICKUP',{},'driver')
        assert.equal(trip.direction,'TO_HOME')
        const refused=await request(`/bookings/${trip.id}/destination-preview`,'officer',{expectedRevision:trip.revision,expectedExecutionVersion:trip.executionVersion,hospitalId:ids.hospital,reason:'Synthetic',
          currentLocation:{latitude:18.6,longitude:99,label:'Synthetic'},confirmedAt:now,confirmedPhase:'PICKED_UP'},409)
        assert.match(refused.error,/not available for trips home/)
        trip=await command(trip,'DEPART_FOR_HOSPITAL',{},'driver')
        now=at('14:20').appointmentAt;trip=await command(trip,'CONFIRM_HANDOVER',{},'driver')
        assert.equal(trip.status,'COMPLETED');assert.equal(trip.resourceHold,true)
        assert.equal((await request('/driver/history','driver')).bookings.find(row=>row.id===trip.id).direction,'TO_HOME')
        assert.equal((await request('/admin/trips?month=2030-03&status=COMPLETED','admin')).trips.find(row=>row.id===trip.id).direction,'TO_HOME')
        // The driver's next Start Trip still confirms readiness after a normal trip home.
        later=await request(`/bookings/${later.id}`)
        const body=()=>({...scheduleBody(later),originLocationId:later.depotLocationId})
        later=await request(`/bookings/${later.id}/schedule`,'officer',body());later=await request(`/bookings/${later.id}/assignment`,'officer',body())
        now=at('15:00').appointmentAt;later=await command(later,'START_TRIP',{},'driver')
        assert.ok(later.startedAt)
        const {rows:messages}=await pool.query('SELECT message_data FROM patient_transfer.notifications WHERE booking_id=ANY($1::uuid[])',[[trip.id,outbound.id]])
        assert.ok(messages.length>3)
        for(const {message_data:data} of messages) assert.equal(data.direction,data.reference===trip.reference?'TO_HOME':undefined)
        later=await command(later,'UNDO_START',{reason:'Synthetic correction'});await command(later,'CANCEL',{reason:'Synthetic cleanup'})
      } finally {await limit(20)}
    })
    await t.test('FR-061 a dispatcher gets suitable vehicles and drivers for one trip, best first, without changing anything',async()=>{
      now=stamp('12','06:00')
      const path=booking=>`/bookings/${booking.id}/resource-options`
      let trip=await intake('12',{appointmentAt:'2030-04-02T11:00:00+07:00',mobility:'stretcher'})
      await request(path(trip),'officer',undefined,409)
      trip=await command(trip,'APPROVE')
      for(const role of ['citizen','driver','admin']) await request(path(trip),role,undefined,403)
      const count=async()=>(await pool.query('SELECT (SELECT count(*) FROM patient_transfer.schedules)::int AS schedules,(SELECT count(*) FROM patient_transfer.audit_logs)::int AS audits')).rows[0]
      const before=await count(),options=await request(path(trip),'officer')
      assert.deepEqual(await count(),before)
      const capable=(await pool.query("SELECT id FROM patient_transfer.vehicles WHERE active AND deleted_at IS NULL AND 'stretcher'=ANY(capabilities)")).rows.map(row=>row.id)
      const statuses=new Map(options.vehicles.map(row=>[row.id,row.status]))
      for(const [id,status] of statuses) if(status==='FREE') assert.ok(capable.includes(id))
      const {rows:deleted}=await pool.query('SELECT id FROM patient_transfer.vehicles WHERE deleted_at IS NOT NULL UNION SELECT id FROM patient_transfer.drivers WHERE deleted_at IS NOT NULL')
      for(const row of deleted) assert.ok(![...options.vehicles,...options.drivers].some(option=>option.id===row.id))
      const roster=()=>options.drivers.find(row=>row.id===ids.roster)
      assert.equal(roster().status,'FREE');assert.equal(options.timesKnown,true)
      assert.ok(!JSON.stringify(options).includes('Synthetic patient'))
      // A day off shows at once, and a routing outage still returns everything except overlaps.
      await pool.query("UPDATE patient_transfer.availability_windows SET retired_at=now() WHERE driver_id=$1 AND starts_at<='2030-04-02T11:00:00+07:00' AND ends_at>='2030-04-02T11:00:00+07:00'",[ids.roster])
      routingUnavailable=true
      const offline=await request(path(trip),'officer')
      routingUnavailable=false
      assert.equal(offline.timesKnown,false);assert.equal(offline.drivers.find(row=>row.id===ids.roster).status,'DAY_OFF')
      await command(trip,'CANCEL',{reason:'Synthetic cleanup'})
    })
  } finally {
    if(server) {server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
    if(pool) await pool.end()
    if(created) await admin.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`)
    await admin.end()
  }
})
