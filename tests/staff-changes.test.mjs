import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startAdminTestApi, syntheticPassword } from './helpers/admin-postgres.mjs'
import { newToken, tokenHash } from '../server/auth.mjs'

const ids={citizen:'00000000-0000-4000-8000-000000000001',hospital:'40000000-0000-4000-8000-000000000001',village:'30000000-0000-4000-8000-000000000001',
  depot:'20000000-0000-4000-8000-000000000001',vehicle:'50000000-0000-4000-8000-000000000001',driver:'60000000-0000-4000-8000-000000000001'}
const at=(day,clock)=>`2030-01-${day}T${clock}:00+07:00`
const iso=value=>new Date(value).toISOString()

test('staff can cancel, reschedule and assign late; bookings stay within 90 days',async t=>{
  const control={now:'2030-01-12T00:00:00Z'}
  const f=await startAdminTestApi(process.env.DATABASE_TEST_ADMIN_URL,{clock:()=>control.now,
    route:async from=>({minutes:from.kind?15:35,source:'synthetic-test'})})
  const tokens={}
  async function request(path,role='dispatcher',body,status=200) {
    const response=await fetch(`${f.base}/api${path}`,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${tokens[role]}`,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})})
    const result=await response.json()
    assert.equal(response.status,status,JSON.stringify(result));return result
  }
  const command=(booking,type,extra={},role='dispatcher',status=200)=>request(`/bookings/${booking.id}/commands`,role,
    {eventId:randomUUID(),expectedRevision:booking.revision,expectedExecutionVersion:booking.executionVersion,command:{type,...extra}},status)
  const selection=(booking,extra={})=>({eventId:randomUUID(),expectedRevision:booking.revision,vehicleId:ids.vehicle,driverId:ids.driver,originLocationId:ids.depot,...extra})
  async function book(appointmentAt,status=201,extra={}) {
    const consent=await request('/consents','citizen',{accepted:true,noticeVersion:'development-v1'},201)
    return request('/bookings','citizen',{consentId:consent.id,bookingFor:'self',patientName:'Synthetic patient',requesterName:'Synthetic requester',contactPhone:'0800000000',
      pickupAddress:'Synthetic pickup',latitude:18.59,longitude:99.05,villageId:ids.village,hospitalId:ids.hospital,mobility:'standard',appointmentAt,...extra},status)
  }
  const approved=async(appointmentAt,extra)=>command(await book(appointmentAt,201,extra),'APPROVE')
  async function assigned(appointmentAt,extra) {
    let booking=await approved(appointmentAt,extra)
    booking=await request(`/bookings/${booking.id}/schedule`,'dispatcher',selection(booking))
    return request(`/bookings/${booking.id}/assignment`,'dispatcher',selection(booking))
  }
  const audits=async id=>(await f.pool.query("SELECT reason,before_data,after_data FROM patient_transfer.audit_logs WHERE entity_id=$1 AND action='CHANGE_APPOINTMENT' ORDER BY recorded_at",[id])).rows
  try {
    for(const role of ['citizen','dispatcher','driver']) {
      tokens[role]=newToken()
      await f.pool.query(`INSERT INTO patient_transfer.auth_sessions(user_id,token_hash,access_version,created_at,expires_at)
        SELECT id,$1,access_version,'2030-01-01','2031-01-01' FROM patient_transfer.users WHERE username=$2`,[tokenHash(tokens[role]),`synthetic-${role}`])
    }
    await f.pool.query("UPDATE patient_transfer.drivers SET daily_starts='08:00',daily_ends='16:00'")

    await t.test('FR-006 the 90th day is accepted and the next is refused; an old far booking no longer slows scheduling',async()=>{
      assert.equal((await book('2030-04-12T09:00:00+07:00')).status,'REQUESTED')
      assert.equal((await book('2030-04-13T09:00:00+07:00',422)).details.code,'BOOKING_TOO_FAR')
      const old=await book(at('20','15:00'))
      await f.pool.query("UPDATE patient_transfer.bookings SET appointment_at='2130-01-15T09:00:00+07:00' WHERE id=$1",[old.id])
      const booking=await approved(at('20','14:00')),started=performance.now()
      await request(`/bookings/${booking.id}/schedule`,'dispatcher',selection(booking))
      assert.ok(performance.now()-started<5000)
      const {rows:[last]}=await f.pool.query("SELECT to_char(max(daily_on),'YYYY-MM-DD') AS day FROM patient_transfer.availability_windows")
      assert.equal(last.day,'2030-04-12')
      await f.pool.query("UPDATE patient_transfer.bookings SET appointment_at=$2 WHERE id=$1",[old.id,at('20','15:00')])
    })
    await t.test('FR-062 a dispatcher cancels approved, assigned and under-way trips; the requester sees the reason',async()=>{
      const waiting=await approved(at('16','09:00'))
      await command(waiting,'CANCEL',{reason:'  '},'dispatcher',400)
      await command(waiting,'CANCEL',{reason:'ไม่มีรถว่าง'})
      const seen=await request(`/bookings/${waiting.id}`,'citizen')
      assert.equal(seen.status,'CANCELLED');assert.equal(seen.cancellationReason,'ไม่มีรถว่าง')
      const trip=await assigned(at('16','11:00'))
      await command(trip,'CANCEL',{reason:'ผู้ป่วยโทรมายกเลิก'})
      const {rows}=await f.pool.query('SELECT released_at FROM patient_transfer.schedules WHERE booking_id=$1 AND committed',[trip.id])
      assert.ok(rows.every(row=>row.released_at))
    })
    await t.test('FR-063 the time of an approved booking changes with a reason, is audited and is assigned at the new time',async()=>{
      let booking=await approved(at('17','09:00'))
      const change=(value,extra={})=>selection(booking,{reason:'โรงพยาบาลเลื่อนนัด',bookingChanges:{appointmentAt:value},...extra})
      const path=`/bookings/${booking.id}/schedule`
      await request(path,'dispatcher',change(at('17','13:30'),{reason:' '}),400)
      assert.equal((await request(path,'dispatcher',change(at('17','18:00')),422)).details.code,'BOOKING_OUTSIDE_HOURS')
      assert.equal((await request(path,'dispatcher',change(at('13','09:00')),422)).details.code,'APPOINTMENT_TOO_SOON')
      assert.equal((await request(path,'dispatcher',change('2030-04-13T09:00:00+07:00'),422)).details.code,'BOOKING_TOO_FAR')
      await request(path,'dispatcher',selection(booking,{reason:'x',bookingChanges:{hospitalId:ids.hospital}}),400)
      assert.equal(iso((await request(`/bookings/${booking.id}`)).appointmentAt),iso(at('17','09:00')))
      const options=await request(`/bookings/${booking.id}/resource-options?appointmentAt=${encodeURIComponent(at('17','13:30'))}`)
      assert.ok(options.drivers.some(item=>item.status==='FREE'))
      booking=await request(path,'dispatcher',change(at('17','13:30')))
      assert.equal(iso(booking.appointmentAt),iso(at('17','13:30')));assert.equal(booking.status,'SCHEDULED')
      booking=await request(`/bookings/${booking.id}/assignment`,'dispatcher',selection(booking))
      assert.equal(iso(booking.schedule.arrivalAt),iso(at('17','13:10')))
      booking=await request(`/bookings/${booking.id}/modification`,'dispatcher',selection(booking,{reason:'เลื่อนอีกครั้ง',bookingChanges:{appointmentAt:at('17','14:30')}}))
      const history=await audits(booking.id)
      assert.deepEqual(history.map(row=>[row.reason,iso(row.before_data.appointmentAt),iso(row.after_data.appointmentAt)]),
        [['โรงพยาบาลเลื่อนนัด',iso(at('17','09:00')),iso(at('17','13:30'))],['เลื่อนอีกครั้ง',iso(at('17','13:30')),iso(at('17','14:30'))]])
    })
    await t.test('FR-019 late work is assigned and replaced until 30 minutes after planned arrival, and the driver can start it',async()=>{
      let late=await approved(at('18','09:00'))
      const trip=await assigned(at('18','11:00'))
      control.now=iso(at('18','08:55'))
      late=await request(`/bookings/${late.id}/schedule`,'dispatcher',selection(late))
      assert.ok(Date.parse(late.proposedSchedule.departureAt)<Date.parse(control.now))
      late=await request(`/bookings/${late.id}/assignment`,'dispatcher',selection(late))
      late=await command(late,'START_TRIP',{},'driver')
      assert.ok(late.startedAt)
      control.now=iso(at('18','11:05'))
      const replaced=await request(`/bookings/${trip.id}/modification`,'dispatcher',selection(trip,{vehicleId:'50000000-0000-4000-8000-000000000002',reason:'รถเสีย'}))
      assert.equal(replaced.vehicleId,'50000000-0000-4000-8000-000000000002')
      // Planned arrival is 10:40: at 11:10 the driver could no longer start, so the time must change first.
      control.now=iso(at('18','11:10'))
      const refused=await request(`/bookings/${trip.id}/modification`,'dispatcher',selection(replaced,{reason:'รถเสีย'}),409)
      assert.equal(refused.details[0].code,'PAST')
      const moved=await request(`/bookings/${trip.id}/modification`,'dispatcher',selection(replaced,{reason:'รถเสีย',bookingChanges:{appointmentAt:at('18','13:00')}}))
      assert.equal(iso(moved.appointmentAt),iso(at('18','13:00')))
      const {rows}=await f.pool.query("SELECT DISTINCT u.role FROM patient_transfer.notifications n JOIN patient_transfer.users u ON u.id=n.recipient_id")
      assert.deepEqual(rows,[{role:'citizen'}])
    })
  } finally {await f.close()}
})

test('failed sign-ins from one person do not block others behind the same proxy',async()=>{
  const f=await startAdminTestApi(process.env.DATABASE_TEST_ADMIN_URL,{liffId:'synthetic-liff',
    verifyLine:async token=>{if(token.startsWith('bad')) throw Object.assign(new Error('x'),{status:401});return {subject:`U${token.padStart(32,'0')}`,name:'x'}}})
  const login=async(address,username,password)=>(await fetch(`${f.base}/api/auth/login`,{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-For':address},body:JSON.stringify({username,password})})).status
  const line=async(address,idToken)=>(await fetch(`${f.base}/api/auth/line`,{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-For':address},body:JSON.stringify({idToken})})).status
  try {
    for(let i=0;i<30;i++) assert.equal(await line('203.0.113.9',String(i)),200)
    for(let i=0;i<10;i++) assert.equal(await login('203.0.113.1',`nobody-${i}`,'wrong'),401)
    assert.equal(await login('203.0.113.1','synthetic-driver',syntheticPassword),429)
    assert.equal(await login('203.0.113.2, 10.0.0.1','synthetic-driver',syntheticPassword),200)
    // A made-up address does not give unlimited guesses at one account.
    const guesses=[]
    for(let i=0;i<31;i++) guesses.push(await login(`198.51.100.${i}`,'synthetic-admin','wrong'))
    assert.deepEqual([guesses[29],guesses[30]],[401,429])
  } finally {await f.close()}
})
