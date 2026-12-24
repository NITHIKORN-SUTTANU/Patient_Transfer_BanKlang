import {test} from 'node:test'
import assert from 'node:assert/strict'
import {messageSnapshot,renderNotification,approvedAppOrigin} from '../server/notification-messages.mjs'
import {enqueue} from '../server/repository.mjs'

const row={id:'00000000-0000-4000-8000-000000000001',reference:'BK-synthetic',requester_id:'owner',status:'ASSIGNED',pickup_at:new Date('2030-01-15T01:05:00Z'),arrival_at:new Date('2030-01-15T01:40:00Z'),ready_at:new Date('2030-01-15T02:10:00Z'),appointment_at:new Date('2030-01-15T02:00:00Z'),hospital_name_snapshot:'โรงพยาบาลสังเคราะห์'}
const now='2030-01-12T00:00:00Z',origin='https://municipality.example'
const card=(data,profile={name:'เทศบาลสังเคราะห์'})=>JSON.parse(renderNotification(data,origin,profile))
// Every visible string of a card, top to bottom.
const words=node=>Array.isArray(node)?node.flatMap(words):node&&typeof node==='object'?[...(node.type==='text'?[node.text]:[]),...(node.type==='button'?[node.action.label]:[]),...Object.values(node).filter(value=>typeof value==='object').flatMap(words)]:[]
const nodes=node=>Array.isArray(node)?node.flatMap(nodes):node&&typeof node==='object'?[node,...Object.values(node).flatMap(nodes)]:[]
test('notification snapshot/rendering allowlists content and requires an approved HTTPS origin',()=>{
 const data=messageSnapshot({...row,patient_name:'PRIVATE PATIENT',contact_phone:'0800000000',pickup_address:'PRIVATE ADDRESS'},'ASSIGNED','citizen',now)
 const text=renderNotification(data,origin)
 assert.match(text,/รถจะมารับ/);assert.match(text,/BK-synthetic/);assert.match(text,/https:\/\/municipality.example\/booking\/status\//)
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
const announced=['REQUEST_RECEIVED','TRIP_APPROVE','TRIP_UNDO_APPROVE','ASSIGNED','ASSIGNMENT_CHANGED','DESTINATION_CHANGED','TRIP_REJECT','TRIP_CANCEL','TRIP_FAILED_PICKUP',
 'TRIP_REPORT_INCIDENT','TRIP_RESOLVE_INCIDENT','TRIP_DEPART_ORIGIN','TRIP_CONFIRM_HANDOVER','TRIP_ABORT','TRIP_CORRECT_MILESTONE']
test('FR-040 every citizen message is a valid LINE card in plain Thai with one button to the booking',()=>{
 const titles=new Set()
 for(const event of announced) for(const direction of ['TO_HOSPITAL','TO_HOME']) {
  const message=card(messageSnapshot({...row,direction,reference:'BK-00000000-0000-4000-8000-000000000001'},event,'citizen',now))
  const seen=words(message.contents),all=seen.join('\n')
  assert.equal(message.type,'flex');assert.equal(message.contents.type,'bubble')
  assert.ok(message.altText.startsWith(seen[0])&&message.altText.length<=400,event)
  assert.doesNotMatch(`${all}${message.altText}`,/[A-Z_]{5,}|undefined|null|ลิงก์ด้านล่าง|เรียน /,event)
  assert.match(all,/เลขที่ BK-00000000…0001/,event);assert.match(all,/เทศบาลสังเคราะห์/,event)
  // LINE refuses a whole message for one empty text, so none may be empty.
  assert.ok(seen.every(value=>typeof value==='string'&&value.trim()),event)
  const buttons=nodes(message.contents).filter(node=>node.type==='button')
  assert.deepEqual(buttons.map(node=>node.action),[{type:'uri',label:'ดูรายละเอียด',uri:`${origin}/booking/status/${row.id}`}])
  assert.match(message.contents.header.backgroundColor,/^#[0-9a-f]{6}$/)
  if(direction==='TO_HOSPITAL') titles.add(seen[0])
 }
 assert.equal(titles.size,announced.length,'each event has its own heading, so colour is never the only signal')
})
test('FR-040 the card names the appointment and pickup time, never the patient, phone or address',()=>{
 const message=card(messageSnapshot({...row,patient_name:'PRIVATE PATIENT',contact_phone:'0800000000',pickup_address:'PRIVATE ADDRESS'},'ASSIGNED','citizen',now))
 const seen=words(message.contents)
 assert.deepEqual(seen.slice(0,8),['จัดรถและคนขับแล้ว','บ้าน → โรงพยาบาล','โรงพยาบาลสังเคราะห์','วันนัด','15 ม.ค. 2573 09:00 น.','รถจะมารับ','08:05 น.','คาดว่าจะถึงโรงพยาบาล 08:40 น.'])
 assert.equal(message.altText,'จัดรถและคนขับแล้ว · รถจะมารับ 08:05 น.')
 assert.doesNotMatch(JSON.stringify(message),/PRIVATE|0800000000/)
 // A pickup on another day shows its date.
 const early=card(messageSnapshot({...row,pickup_at:new Date('2030-01-14T01:05:00Z')},'ASSIGNED','citizen',now))
 assert.ok(words(early.contents).includes('14 ม.ค. 2573 08:05 น.'))
 // No time yet: the card and the phone notification show the appointment only.
 const received=card(messageSnapshot(row,'REQUEST_RECEIVED','citizen',now))
 assert.ok(!words(received.contents).includes('รถจะมารับ'))
 assert.equal(received.altText,'ได้รับคำขอแล้ว · วันนัด 15 ม.ค. 2573 09:00 น.')
 // The patient is already on board when the hospital changes.
 const moved=card(messageSnapshot({...row,destination_history:[{hospitalName:'โรงพยาบาลปลายทางใหม่'}]},'DESTINATION_CHANGED','citizen',now))
 assert.ok(!words(moved.contents).includes('รถจะมารับ'));assert.ok(words(moved.contents).includes('โรงพยาบาลปลายทางใหม่'));assert.ok(words(moved.contents).includes('08:40 น.'))
})
test('a booking without hospital name, appointment or municipality name still gives a valid card',()=>{
 const message=card(messageSnapshot({...row,hospital_name_snapshot:null,appointment_at:null,pickup_at:null,arrival_at:null},'TRIP_CANCEL','citizen',now),null)
 assert.ok(words(message.contents).every(value=>typeof value==='string'&&value.trim()))
 assert.equal(message.altText,'ยกเลิกการจองแล้ว')
 assert.ok(nodes(message.contents).every(node=>!Array.isArray(node.contents)||node.contents.length>0))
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
test('FR-040 steps the citizen follows on the status page create a staff alert but no LINE message',async()=>{
 for(const [event,messages] of [['TRIP_START_TRIP',0],['TRIP_UNDO_START',0],['TRIP_CONFIRM_PICKUP',0],['TRIP_DEPART_FOR_HOSPITAL',0],['TRIP_CONFIRM_READY',0],...announced.map(name=>[name,1])]) {
  const written=[]
  const client={query:async sql=>{
   if(sql.startsWith('SELECT b.*'))return {rows:[row]}
   written.push(sql.includes('INSERT INTO patient_transfer.notifications')?'line':'alert')
   return {rows:[],rowCount:1}
  }}
  await enqueue(client,row,[{recipient:'citizen',recipientId:'owner',event}],'event',now)
  assert.equal(written.filter(kind=>kind==='line').length,messages,event)
  assert.equal(written.filter(kind=>kind==='alert').length,1,event)
 }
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
 const assigned=words(card(messageSnapshot(home,'ASSIGNED','citizen',now)).contents)
 assert.ok(assigned.includes('โรงพยาบาล → บ้าน'));assert.ok(assigned.includes('วันเดินทางกลับ'));assert.ok(assigned.includes('คาดว่าจะถึงบ้าน 08:40 น.'))
 assert.equal(words(card(messageSnapshot(home,'TRIP_CONFIRM_HANDOVER','citizen',now)).contents)[0],'ถึงบ้านแล้ว')
 assert.equal(words(card(messageSnapshot(row,'TRIP_CONFIRM_HANDOVER','citizen',now)).contents)[0],'ถึงโรงพยาบาลแล้ว')
})
