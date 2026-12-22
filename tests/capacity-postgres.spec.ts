import {randomUUID} from 'node:crypto'
import {test,expect} from '@playwright/test'
import {startOperationalTestApi} from './helpers/operational-postgres'
import {syntheticPassword} from './helpers/admin-postgres.mjs'

test.use({actionTimeout:10000})
test.beforeEach(()=>test.skip(!process.env.DATABASE_TEST_ADMIN_URL,'Local PostgreSQL required'))

test('dispatcher rejects for no free vehicle with one choice and a reason, and reports count it (FR-028)',async({page})=>{
 test.setTimeout(60000)
 const f=await startOperationalTestApi()
 try{
  const booking=await f.requested(),reason='รถและคนขับติดงานอื่นในช่วงเวลานัด'
  await page.route('**/api/**',async route=>{const u=new URL(route.request().url());await route.fulfill({response:await route.fetch({url:`${f.base}${u.pathname}${u.search}`})})})
  await page.route(/https:\/\/.*(?:map|tile|openstreetmap|arcgis).*/,route=>route.abort())
  await page.goto(`/staff/login?next=${encodeURIComponent(`/dispatcher?booking=${booking.id}&dialog=details`)}`)
  await page.getByLabel('ชื่อผู้ใช้',{exact:true}).fill('synthetic-dispatcher');await page.getByLabel('รหัสผ่าน',{exact:true}).fill(syntheticPassword)
  await page.getByRole('button',{name:'เข้าสู่ระบบ',exact:true}).click();await page.locator('#dispatcher-main').waitFor()
  await page.getByRole('button',{name:'ปฏิเสธคำขอ',exact:true}).click()
  await expect(page.getByRole('button',{name:'ตรวจสอบกำลังรถ'})).toHaveCount(0)
  await page.getByRole('radio',{name:'ไม่มีรถหรือคนขับว่าง',exact:true}).check()
  await page.getByLabel('เหตุผลการปฏิเสธ (ต้องระบุ)',{exact:true}).fill(reason)
  await page.getByRole('button',{name:'ยืนยันปฏิเสธคำขอ',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0)
  expect((await f.get(booking.id)).status).toBe('REJECTED')
  const {rows:[event]}=await f.pool.query("SELECT command_data FROM patient_transfer.trip_events WHERE booking_id=$1 AND command='REJECT'",[booking.id])
  expect(event.command_data).toEqual({type:'REJECT',reason,rejectionKind:'capacity'})
  const month=new Date(Date.parse(booking.appointmentAt)+7*3600000).toISOString().slice(0,7)
  const {trips}=await f.request(`/admin/trips?month=${month}`,'admin')
  expect(trips.find((trip:{id:string})=>trip.id===booking.id).endReason).toBe('no_capacity')
  expect(JSON.stringify(await f.request(`/bookings/${booking.id}`,'citizen'))).toContain(reason)
 }finally{await f.close()}
})

test('a rejection needs a cause and a reason; earlier capacity evidence stays readable and append-only',async()=>{
 test.setTimeout(60000)
 const f=await startOperationalTestApi()
 try{
  const booking=await f.requested()
  await f.command(booking,'REJECT',{reason:'Not enough vehicles'},'dispatcher',400)
  await f.command(booking,'REJECT',{reason:'Not enough vehicles',rejectionKind:'busy'},'dispatcher',400)
  await f.command(booking,'REJECT',{reason:' ',rejectionKind:'capacity'},'dispatcher',400)
  await f.command(booking,'REJECT',{reason:'Not enough vehicles',rejectionKind:'capacity'},'driver',403)
  expect((await f.get(booking.id)).status).toBe('REQUESTED')
  await f.request(`/bookings/${booking.id}/capacity-checks`,'dispatcher',{expectedRevision:booking.revision,alternatives:[],explanation:'x'},404)
  await f.command(booking,'REJECT',{reason:'Not enough vehicles',rejectionKind:'capacity'})
  // Evidence recorded before 22 December 2026 is still shown to dispatchers.
  const id=randomUUID()
  await f.pool.query(`INSERT INTO patient_transfer.capacity_checks(id,booking_id,actor_id,recorded_at,booking_revision,fingerprint,alternatives,explanation,rejectable)
   SELECT $1,e.booking_id,e.actor_id,e.recorded_at,1,repeat('a',64),'[{"result":"unavailable"}]'::jsonb,'Earlier evidence',true FROM patient_transfer.trip_events e WHERE e.booking_id=$2 AND e.command='REJECT'`,[id,booking.id])
  await f.pool.query(`INSERT INTO patient_transfer.capacity_rejections(event_id,source_check_id,validated_check_id) SELECT id,$1,$1 FROM patient_transfer.trip_events WHERE booking_id=$2 AND command='REJECT'`,[id,booking.id])
  expect((await f.request(`/bookings/${booking.id}/review`)).capacityDecision.explanation).toBe('Earlier evidence')
  await expect(f.pool.query("UPDATE patient_transfer.capacity_checks SET explanation='rewrite' WHERE id=$1",[id])).rejects.toThrow('append-only')
 }finally{await f.close()}
})
