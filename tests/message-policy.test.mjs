import {test} from 'node:test'
import assert from 'node:assert/strict'
import {messageSnapshot,renderNotification,approvedAppOrigin} from '../server/notification-messages.mjs'
import {enqueue} from '../server/repository.mjs'

const row={id:'00000000-0000-4000-8000-000000000001',reference:'BK-synthetic',requester_id:'owner',status:'ASSIGNED',pickup_at:new Date('2030-01-15T01:05:00Z'),arrival_at:new Date('2030-01-15T01:40:00Z'),ready_at:new Date('2030-01-15T02:10:00Z'),appointment_at:new Date('2030-01-15T02:00:00Z'),hospital_name_snapshot:'โรงพยาบาลสังเคราะห์'}
const now='2030-01-12T00:00:00Z',origin='https://municipality.example'
test('notification snapshot/rendering allowlists content and requires an approved HTTPS origin',()=>{
 const data=messageSnapshot({...row,patient_name:'PRIVATE PATIENT',contact_phone:'0800000000',pickup_address:'PRIVATE ADDRESS'},'ASSIGNED','citizen',now)
 const text=renderNotification(data,origin)
 assert.match(text,/^เรียน ท่านผู้ใช้บริการ/);assert.match(text,/รถจะมารับ: /);assert.match(text,/หมายเลขการจอง: BK-synthetic/);assert.match(text,/https:\/\/municipality.example\/booking\/status\//)
 // Citizens never see status codes or system terms.
 assert.doesNotMatch(text,/ASSIGNED|REQUESTED|SCHEDULED|สถานะงานเมื่อบันทึก|ทรัพยากร/)
 for(const value of ['PRIVATE PATIENT','0800000000','PRIVATE ADDRESS'])assert.ok(!text.includes(value))
 for(const value of [undefined,'http://municipality.example','javascript:alert(1)','https://user:pass@municipality.example','https://municipality.example/path','https://municipality.example?query=1']) {
  assert.equal(approvedAppOrigin(value),null);assert.equal(renderNotification(data,value),null)
 }
 const removed=messageSnapshot(row,'ASSIGNMENT_CHANGED','driver',now,'removed')
 assert.equal(removed.pickupAt,null);assert.equal(new URLSearchParams(removed.linkPath.split('?')[1]).get('next'),'/driver')
 assert.match(renderNotification(removed,origin),/REMOVED/)
})
test('citizen messages are plain formal Thai for every citizen event and sign with the municipality',()=>{
 const events=['REQUEST_RECEIVED','TRIP_APPROVE','SCHEDULE_CONFIRMED','ASSIGNED','ASSIGNMENT_CHANGED','DESTINATION_CHANGED','TRIP_REJECT','TRIP_CANCEL','TRIP_FAILED_PICKUP','TRIP_START_TRIP','TRIP_CONFIRM_HANDOVER','TRIP_ABORT']
 for(const event of events) {
  const text=renderNotification(messageSnapshot({...row,reference:'BK-00000000-0000-4000-8000-000000000001'},event,'citizen',now),origin,{name:'เทศบาลสังเคราะห์'})
  assert.doesNotMatch(text,/REQUESTED|APPROVED|SCHEDULED|ASSIGNED|PICKED_UP|IN_TRANSIT|COMPLETED|CANCELLED|REJECTED|ABORTED|REMOVED|TRIP_/,event)
  assert.match(text,/หมายเลขการจอง: BK-00000000…0001/,event)
  assert.match(text,/เทศบาลสังเคราะห์$/,event)
 }
})
test('citizen messages greet the LINE recipient by name and name the appointment, never the patient',()=>{
 const data=messageSnapshot({...row,patient_name:'PRIVATE PATIENT'},'ASSIGNED','citizen',now)
 assert.equal(data.hospitalName,'โรงพยาบาลสังเคราะห์');assert.equal(data.appointmentAt,'2030-01-15T02:00:00.000Z')
 const text=renderNotification(data,origin,{name:'เทศบาลสังเคราะห์'},'สมชาย')
 assert.match(text,/^เรียน คุณสมชาย\n/)
 assert.match(text,/โรงพยาบาล: โรงพยาบาลสังเคราะห์/);assert.match(text,/วันนัด: 15 มกราคม 2573 เวลา 09:00 น\./)
 assert.match(text,/รถจะมารับ: 08:05 น\./);assert.match(text,/คาดว่าจะถึงโรงพยาบาล: 08:40 น\./)
 assert.ok(!text.includes('PRIVATE PATIENT'))
 assert.match(renderNotification(data,origin,null,'คุณสมหญิง'),/^เรียน คุณสมหญิง\n/)
 assert.match(renderNotification(data,origin,null,' ​\n '),/^เรียน ท่านผู้ใช้บริการ\n/)
 assert.match(renderNotification(data,origin,null,'ชื่อ\nปลอม‮'),/^เรียน คุณชื่อ ปลอม\n/)
 assert.equal(messageSnapshot(row,'ASSIGNED','driver',now).hospitalName,undefined)
 assert.equal(messageSnapshot({...row,destination_history:[{hospitalName:'โรงพยาบาลปลายทางใหม่'}]},'DESTINATION_CHANGED','citizen',now).hospitalName,'โรงพยาบาลปลายทางใหม่')
})
test('enqueue sends one message to the requester and refuses a driver audience',async()=>{
 const notifications=[],alerts=[]
 const client={query:async(sql,values)=>{
  if(sql.startsWith('SELECT b.*'))return {rows:[row]}
  if(sql.includes('INSERT INTO patient_transfer.notifications'))notifications.push(values)
  else if(sql.includes('INSERT INTO patient_transfer.dispatcher_alerts'))alerts.push(values)
  else throw new Error('Unexpected query')
  return {rows:[],rowCount:1}
 }}
 await enqueue(client,row,[{recipient:'citizen',recipientId:'owner',event:'ASSIGNED'},{recipient:'citizen',recipientId:'owner',event:'ASSIGNED'}],'event',now)
 assert.equal(notifications.length,1);assert.equal(notifications[0][1],'owner');assert.equal(notifications[0][6].audience,'citizen')
 assert.equal(notifications[0][3],'event:recipient:owner');assert.equal(alerts.length,1)
 await assert.rejects(enqueue(client,row,[{recipient:'driver',recipientId:'roster',event:'ASSIGNED'}],'event',now),/audience/)
 assert.equal(notifications.length,1)
})
test('FR-058 a trip home reads as a trip home in every message; other messages are unchanged',()=>{
 const events=['REQUEST_RECEIVED','TRIP_APPROVE','TRIP_UNDO_APPROVE','SCHEDULE_CONFIRMED','ASSIGNED','ASSIGNMENT_CHANGED','TRIP_REJECT','TRIP_CANCEL','TRIP_FAILED_PICKUP','TRIP_REPORT_INCIDENT','TRIP_RESOLVE_INCIDENT',
  'TRIP_START_TRIP','TRIP_UNDO_START','TRIP_DEPART_ORIGIN','TRIP_CONFIRM_PICKUP','TRIP_DEPART_FOR_HOSPITAL','TRIP_CONFIRM_HANDOVER','TRIP_ABORT','TRIP_CORRECT_MILESTONE']
 const home={...row,direction:'TO_HOME'}
 for(const audience of ['citizen','driver']) for(const event of events) {
  const text=renderNotification(messageSnapshot(home,event,audience,now),origin)
  assert.doesNotMatch(text,/ไปโรงพยาบาล|ถึงโรงพยาบาล|วันนัด/,`${audience} ${event}`)
  const outbound=messageSnapshot(row,event,audience,now)
  assert.ok(!Object.hasOwn(outbound,'direction'))
  assert.equal(renderNotification(messageSnapshot({...row,direction:'TO_HOSPITAL'},event,audience,now),origin),renderNotification(outbound,origin))
 }
 const assigned=renderNotification(messageSnapshot(home,'ASSIGNED','citizen',now),origin)
 assert.match(assigned,/วันเดินทางกลับ: 15 มกราคม 2573 เวลา 09:00 น\./);assert.match(assigned,/คาดว่าจะถึงบ้าน: 08:40 น\./);assert.match(assigned,/ที่โรงพยาบาล/)
 assert.match(renderNotification(messageSnapshot(home,'TRIP_CONFIRM_HANDOVER','citizen',now),origin),/ผู้ป่วยเดินทางถึงบ้านเรียบร้อยแล้ว ขอบคุณที่ใช้บริการ/)
 assert.match(renderNotification(messageSnapshot(home,'TRIP_DEPART_FOR_HOSPITAL','citizen',now),origin),/รถกำลังเดินทางกลับบ้าน/)
})
