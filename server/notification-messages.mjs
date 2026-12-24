import { municipalityProfile } from './municipality.mjs'

const names={
 REQUEST_RECEIVED:'รับคำขอแล้ว (REQUESTED) รอเจ้าหน้าที่พิจารณา',
 ASSIGNED:'มอบหมายรถและคนขับแล้ว (ASSIGNED)',
 ASSIGNMENT_CHANGED:'มีการเปลี่ยนตารางหรือการมอบหมาย',
 SCHEDULE_CONFIRMED:'ยืนยันตารางเสนอแล้ว (SCHEDULED) ยังไม่มอบหมายรถหรือคนขับ',
 DESTINATION_CHANGED:'ปรับโรงพยาบาลปลายทางระหว่างเดินทางแล้ว',
 TRIP_APPROVE:'อนุมัติคำขอแล้ว รอจัดตารางและมอบหมาย',
 TRIP_UNDO_APPROVE:'แก้ไขสถานะ: คำขอกลับไปรอเจ้าหน้าที่ตรวจสอบ (REQUESTED)',
 TRIP_REJECT:'ไม่อนุมัติคำขอ (REJECTED) เปิดดูเหตุผลในระบบ',
 TRIP_CANCEL:'ยกเลิกคำขอแล้ว (CANCELLED) เปิดดูรายละเอียดในระบบ',
 TRIP_FAILED_PICKUP:'รับผู้ป่วยไม่สำเร็จ ยกเลิกการรับ (CANCELLED) รถและคนขับยังต้องยืนยันความพร้อม',
 TRIP_REPORT_INCIDENT:'มีเหตุขัดข้อง กรุณาตรวจสอบและติดต่อเทศบาล สถานะระงับความพร้อมยังมีผล',
 TRIP_RESOLVE_INCIDENT:'ยืนยันคลี่คลายเหตุขัดข้องแล้ว กรุณาตรวจสถานะและขั้นตอนเดินทางล่าสุด',
 TRIP_CONFIRM_HANDOVER:'ส่งถึงโรงพยาบาลแล้ว (COMPLETED)',
 TRIP_ABORT:'ยุติการเดินทางโดยไม่ส่งถึงโรงพยาบาล (ABORTED) ติดต่อเทศบาลเพื่อทราบการจัดการต่อ ทรัพยากรยังรอยืนยันความพร้อม',
 TRIP_START_TRIP:'คนขับเริ่มงานแล้ว ยังไม่ออกจากต้นทาง',TRIP_UNDO_START:'แก้ไขการเริ่มงานแล้ว กรุณาตรวจสถานะล่าสุด',
 TRIP_DEPART_ORIGIN:'ออกจากต้นทางไปรับผู้ป่วยแล้ว',TRIP_CONFIRM_PICKUP:'รับผู้ป่วยขึ้นรถแล้ว (PICKED_UP)',
 TRIP_DEPART_FOR_HOSPITAL:'กำลังเดินทางไปโรงพยาบาล (IN_TRANSIT)',TRIP_CONFIRM_READY:'ยืนยันความพร้อมทรัพยากรหลังจบงานแล้ว',
 TRIP_CORRECT_MILESTONE:'แก้ไขสถานะที่บันทึกคลาดเคลื่อนแล้ว กรุณาตรวจสถานะล่าสุด',
}
// FR-058: wording that differs on a trip home; every other text fits both directions.
const homeNames={
 TRIP_CONFIRM_HANDOVER:'ส่งผู้ป่วยถึงบ้านแล้ว (COMPLETED)',
 TRIP_ABORT:'ยุติการเดินทางโดยไม่ส่งถึงบ้าน (ABORTED) ติดต่อเทศบาลเพื่อทราบการจัดการต่อ ทรัพยากรยังรอยืนยันความพร้อม',
 TRIP_DEPART_ORIGIN:'ออกจากต้นทางไปรับผู้ป่วยที่โรงพยาบาลแล้ว',TRIP_DEPART_FOR_HOSPITAL:'กำลังเดินทางกลับบ้าน (IN_TRANSIT)',
}
const terminal=['COMPLETED','CANCELLED','REJECTED','ABORTED']
const stamp=value=>value instanceof Date?value.toISOString():value??null
// The current destination: the latest revised route leg, else the booked hospital.
function currentHospitalName(row) {
 const legs=Array.isArray(row.destination_history)?row.destination_history:[]
 const name=legs.at(-1)?.hospitalName??row.hospital_name_snapshot??row.hospital_name
 return typeof name==='string'&&name.trim()?name.trim():null
}
export function messageSnapshot(row,event,audience,now,meaning='changed') {
 if(!Object.hasOwn(names,event)) throw new Error('Supported notification event required')
 const schedule=row.proposed_schedule&&row.status==='SCHEDULED'?row.proposed_schedule:null
 let path=audience==='citizen'?`/booking/status/${row.id}`:audience==='dispatcher'
  ?`/dispatcher${row.status==='REQUESTED'?'':'/tracking'}?booking=${row.id}&dialog=${row.status==='REQUESTED'?'details':'tracking'}`
  :meaning==='removed'?'/driver':terminal.includes(row.status)?'/driver/history':`/driver/details?booking=${row.id}`
 if(audience==='driver') path=`/staff/login?next=${encodeURIComponent(path)}`
 const timing=['ASSIGNED','ASSIGNMENT_CHANGED','SCHEDULE_CONFIRMED','DESTINATION_CHANGED'].includes(event)&&meaning!=='removed'
 return {version:1,event,audience,...(row.direction==='TO_HOME'?{direction:'TO_HOME'}:{}),reference:row.reference,status:row.status,meaning,recordedAt:now,linkPath:path,
  pickupAt:timing?stamp(schedule?.pickupAt??row.pickup_at):null,
  arrivalAt:timing?stamp(schedule?.arrivalAt??row.arrival_at):null,
  readyAt:null,
  // Citizens recognise a booking by its appointment, not its reference (migration 026).
  ...(audience==='citizen'?{appointmentAt:stamp(row.appointment_at),hospitalName:currentHospitalName(row)}:{})}
}
export function eventDescription(data) {
 if(data.event==='ASSIGNMENT_CHANGED'&&data.audience==='driver') {
  if(data.meaning==='removed') return 'ยกเลิกการมอบหมายงานนี้จากคุณแล้ว (REMOVED) ไม่สามารถเปิดรายละเอียดงานเดิมได้ กรุณาตรวจรายการงานปัจจุบัน'
  if(data.meaning==='assigned') return 'คุณได้รับมอบหมายงานแทนทีมเดิมแล้ว (ASSIGNED) กรุณาตรวจงานและยืนยันก่อนเริ่ม'
 }
 return (data.direction==='TO_HOME'?homeNames[data.event]:undefined)??names[data.event]??'มีการอัปเดตคำขอรับส่ง กรุณาตรวจสอบสถานะล่าสุด'
}
export function approvedAppOrigin(value) {
 try {
  const url=new URL(value)
  return url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash&&url.pathname==='/'?url.origin:null
 } catch {return null}
}
const localTime=value=>new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'short',timeStyle:'short',hourCycle:'h23'}).format(new Date(value))
// FR-040: steps the citizen follows on the status page, and staff-only corrections,
// send no LINE message. The dispatcher alert is still recorded.
const withoutLine=new Set(['TRIP_START_TRIP','TRIP_UNDO_START','TRIP_CONFIRM_PICKUP','TRIP_DEPART_FOR_HOSPITAL','TRIP_CONFIRM_READY'])
export const sendsLine=event=>!withoutLine.has(event)
// Citizen LINE cards: formal, plain Thai without status codes or system terms.
// Content stays minimized (no patient name, phone or address); details open
// through the authenticated link. White header text keeps 4.5:1 on every colour.
const colours={good:'#065a53',info:'#1d4f91',changed:'#8a5200',problem:'#a92b39'}
const citizenCards={
 REQUEST_RECEIVED:['info','ได้รับคำขอแล้ว','เจ้าหน้าที่จะตรวจสอบและแจ้งผลให้ทราบ'],
 TRIP_APPROVE:['good','อนุมัติคำขอแล้ว','เจ้าหน้าที่กำลังจัดรถและคนขับ และจะแจ้งเวลารับให้ทราบ'],
 TRIP_UNDO_APPROVE:['changed','กลับไปรอตรวจสอบ','ขออภัย คำขอของท่านต้องตรวจสอบเพิ่มเติม เจ้าหน้าที่จะแจ้งผลให้ทราบอีกครั้ง'],
 SCHEDULE_CONFIRMED:['info','กำหนดเวลารับเบื้องต้นแล้ว','เจ้าหน้าที่กำลังยืนยันรถและคนขับ'],
 ASSIGNED:['good','จัดรถและคนขับแล้ว','กรุณาเตรียมผู้ป่วยให้พร้อม ณ จุดรับก่อนเวลารับ'],
 ASSIGNMENT_CHANGED:['changed','เปลี่ยนเวลารับหรือรถที่ไปรับ','กรุณาตรวจสอบเวลารับล่าสุด'],
 DESTINATION_CHANGED:['changed','เปลี่ยนโรงพยาบาลปลายทาง','เจ้าหน้าที่ได้ปรับโรงพยาบาลปลายทางระหว่างการเดินทาง'],
 TRIP_REJECT:['problem','ไม่สามารถให้บริการได้','ขออภัย เทศบาลไม่สามารถให้บริการตามคำขอนี้ได้ กดดูรายละเอียดเพื่ออ่านเหตุผล หากมีข้อสงสัยกรุณาติดต่อเทศบาล'],
 TRIP_CANCEL:['problem','ยกเลิกการจองแล้ว','หากยังต้องการเดินทาง ท่านสามารถจองใหม่ผ่าน LINE หรือติดต่อเทศบาล'],
 TRIP_FAILED_PICKUP:['problem','รับผู้ป่วยไม่สำเร็จ','คนขับไปถึงจุดรับแล้วแต่ไม่สามารถรับผู้ป่วยได้ การเดินทางครั้งนี้จึงถูกยกเลิก หากยังต้องการเดินทาง กรุณาติดต่อเทศบาล'],
 TRIP_REPORT_INCIDENT:['problem','การเดินทางมีเหตุขัดข้อง','เจ้าหน้าที่กำลังดำเนินการแก้ไข หากต้องการสอบถามกรุณาติดต่อเทศบาล'],
 TRIP_RESOLVE_INCIDENT:['good','แก้ไขเหตุขัดข้องแล้ว','กรุณาตรวจสอบสถานะล่าสุด'],
 TRIP_DEPART_ORIGIN:['info','รถกำลังไปรับผู้ป่วย','กรุณาเตรียมผู้ป่วยให้พร้อม ณ จุดรับ'],
 TRIP_CONFIRM_HANDOVER:['good','ถึงโรงพยาบาลแล้ว','ผู้ป่วยเดินทางถึงโรงพยาบาลเรียบร้อยแล้ว ขอบคุณที่ใช้บริการ'],
 TRIP_ABORT:['problem','การเดินทางสิ้นสุดก่อนกำหนด','การเดินทางครั้งนี้สิ้นสุดลงก่อนถึงโรงพยาบาล กรุณาติดต่อเทศบาลเพื่อสอบถามรายละเอียด'],
 TRIP_CORRECT_MILESTONE:['changed','แก้ไขสถานะการเดินทาง','มีการแก้ไขข้อมูลสถานะการเดินทางให้ถูกต้อง กรุณาตรวจสอบสถานะล่าสุด'],
}
const homeCitizenCards={
 ASSIGNED:['good','จัดรถและคนขับแล้ว','กรุณาเตรียมผู้ป่วยให้พร้อมที่โรงพยาบาลก่อนเวลารับ'],
 TRIP_FAILED_PICKUP:['problem','รับผู้ป่วยไม่สำเร็จ','คนขับไปรับที่โรงพยาบาลแล้วแต่ไม่สามารถรับผู้ป่วยได้ การเดินทางครั้งนี้จึงถูกยกเลิก หากยังต้องการเดินทาง กรุณาติดต่อเทศบาล'],
 TRIP_DEPART_ORIGIN:['info','รถกำลังไปรับผู้ป่วย','กรุณาเตรียมผู้ป่วยให้พร้อมที่โรงพยาบาล'],
 TRIP_CONFIRM_HANDOVER:['good','ถึงบ้านแล้ว','ผู้ป่วยเดินทางถึงบ้านเรียบร้อยแล้ว ขอบคุณที่ใช้บริการ'],
 TRIP_ABORT:['problem','การเดินทางสิ้นสุดก่อนกำหนด','การเดินทางครั้งนี้สิ้นสุดลงก่อนถึงบ้าน กรุณาติดต่อเทศบาลเพื่อสอบถามรายละเอียด'],
}
// Also covers messages queued before their event stopped sending LINE.
const otherCard=['info','อัปเดตการเดินทาง','กรุณาตรวจสอบสถานะล่าสุด']
const bangkokDay=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok'}).format(new Date(value))
const thaiTime=value=>`${new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value))} น.`
const thaiDateTime=value=>`${new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',day:'numeric',month:'short',year:'numeric'}).format(new Date(value))} ${thaiTime(value)}`
const shortReference=reference=>typeof reference==='string'&&reference.length>20?`${reference.slice(0,11)}…${reference.slice(-4)}`:reference
const line=(text,style={})=>({type:'text',text,wrap:true,size:'sm',color:'#122a29',...style})
function citizenCard(data,link,profile) {
 const home=data.direction==='TO_HOME'
 const [tone,title,advice]=(home?homeCitizenCards[data.event]:undefined)??citizenCards[data.event]??otherCard
 // Same-day pickup/arrival show the time only, so the date is not repeated.
 const when=value=>data.appointmentAt&&bangkokDay(value)===bangkokDay(data.appointmentAt)?thaiTime(value):thaiDateTime(value)
 const arrivalLabel=`คาดว่าจะถึง${home?'บ้าน':'โรงพยาบาล'}`
 const appointmentLabel=home?'วันเดินทางกลับ':'วันนัด'
 // After a destination change the patient is already on board: only the arrival matters.
 const pickup=data.pickupAt&&data.event!=='DESTINATION_CHANGED'
 const main=pickup?[data.event==='SCHEDULE_CONFIRMED'?'เวลารับเบื้องต้น':'รถจะมารับ',when(data.pickupAt)]:data.arrivalAt?[arrivalLabel,when(data.arrivalAt)]:null
 const muted='#46605c'
 const body=[{type:'box',layout:'vertical',spacing:'xs',contents:[
  line(home?'โรงพยาบาล → บ้าน':'บ้าน → โรงพยาบาล',{color:muted}),
  ...(data.hospitalName?[line(data.hospitalName,{size:'md',weight:'bold'})]:[]),
  ...(data.appointmentAt?[{type:'box',layout:'horizontal',spacing:'sm',contents:[line(appointmentLabel,{color:muted,flex:2}),line(thaiDateTime(data.appointmentAt),{flex:4,align:'end'})]}]:[]),
 ]}]
 if(main) body.push({type:'separator',color:'#d8e4e0'},{type:'box',layout:'vertical',spacing:'xs',contents:[
  line(main[0],{color:muted}),line(main[1],{size:'xl',weight:'bold',color:colours[tone]}),
  ...(pickup&&data.arrivalAt?[line(`${arrivalLabel} ${when(data.arrivalAt)}`)]:[]),
 ]})
 body.push(line(advice))
 const summary=main?`${main[0]} ${main[1]}`:data.appointmentAt?`${appointmentLabel} ${thaiDateTime(data.appointmentAt)}`:null
 return {type:'flex',altText:summary?`${title} · ${summary}`:title,contents:{type:'bubble',
  header:{type:'box',layout:'vertical',backgroundColor:colours[tone],paddingAll:'16px',contents:[line(title,{size:'lg',weight:'bold',color:'#ffffff'})]},
  body:{type:'box',layout:'vertical',spacing:'lg',backgroundColor:'#ffffff',paddingAll:'16px',contents:body},
  footer:{type:'box',layout:'vertical',spacing:'md',backgroundColor:'#ffffff',paddingAll:'16px',paddingTop:'none',contents:[
   {type:'button',style:'primary',color:'#065a53',action:{type:'uri',label:'ดูรายละเอียด',uri:link}},
   line([`เลขที่ ${shortReference(data.reference)}`,profile?.name].filter(Boolean).join(' · '),{size:'xs',color:muted,align:'center'}),
  ]},
 }}
}
// Returns the exact stored payload: a serialized LINE card for citizens, plain text for older staff rows.
export function renderNotification(data,publicAppUrl,profile) {
 const origin=approvedAppOrigin(publicAppUrl)
 if(!origin) return null
 // These paths originate from trusted server snapshots, never notification text,
 // user-provided callbacks, tokens or arbitrary redirect URLs.
 if(!/^\/(?:booking\/status\/|staff\/login\?next=)/.test(data.linkPath??'')) return null
 if(data.audience==='citizen') {
  let municipality=profile
  if(municipality===undefined) {try {municipality=municipalityProfile()} catch {municipality=null}}
  return JSON.stringify(citizenCard(data,new URL(data.linkPath,origin).href,municipality))
 }
 const lines=[`คำขอรับส่ง ${data.reference}`,eventDescription(data),`สถานะงานเมื่อบันทึก: ${data.status}`]
 if(data.pickupAt) lines.push(`${data.event==='SCHEDULE_CONFIRMED'?'เวลารับตามตารางเสนอ':'เวลารับที่ยืนยัน'} ${localTime(data.pickupAt)} น.`)
 if(data.arrivalAt) lines.push(`คาดถึง${data.direction==='TO_HOME'?'บ้าน':'โรงพยาบาล'} ${localTime(data.arrivalAt)} น.`)
 lines.push(`ข้อมูลเหตุการณ์ ${localTime(data.recordedAt)} น. เปิดดูข้อมูลล่าสุดในระบบ`,new URL(data.linkPath,origin).href)
 return lines.join('\n')
}
