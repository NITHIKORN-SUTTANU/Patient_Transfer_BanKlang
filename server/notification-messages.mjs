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
// Citizen LINE messages: formal, plain Thai without status codes or system terms.
// Content stays minimized (no patient name, phone or address); details open
// through the authenticated link.
const citizenText={
 REQUEST_RECEIVED:'เทศบาลได้รับคำขอรถรับส่งผู้ป่วยของท่านแล้ว เจ้าหน้าที่จะตรวจสอบและแจ้งผลให้ทราบอีกครั้ง',
 TRIP_APPROVE:'คำขอของท่านได้รับการอนุมัติแล้ว ขณะนี้เจ้าหน้าที่กำลังจัดรถและคนขับ และจะแจ้งเวลารับให้ทราบอีกครั้ง',
 TRIP_UNDO_APPROVE:'ขออภัย คำขอของท่านต้องได้รับการตรวจสอบเพิ่มเติม และกลับไปอยู่ระหว่างการพิจารณา เจ้าหน้าที่จะแจ้งผลให้ทราบอีกครั้ง',
 SCHEDULE_CONFIRMED:'เจ้าหน้าที่ได้กำหนดเวลารับเบื้องต้นแล้ว และกำลังยืนยันรถและคนขับ',
 ASSIGNED:'เทศบาลได้จัดรถและคนขับสำหรับการเดินทางของท่านเรียบร้อยแล้ว กรุณาเตรียมผู้ป่วยให้พร้อม ณ จุดรับก่อนเวลารับ',
 ASSIGNMENT_CHANGED:'มีการปรับเวลารับหรือรถที่จะไปรับ กรุณาตรวจสอบเวลารับล่าสุด',
 DESTINATION_CHANGED:'ระหว่างการเดินทาง เจ้าหน้าที่ได้ปรับโรงพยาบาลปลายทาง กรุณาดูรายละเอียดล่าสุดจากลิงก์ด้านล่าง',
 TRIP_REJECT:'ขออภัย เทศบาลไม่สามารถให้บริการตามคำขอนี้ได้ ท่านสามารถดูเหตุผลได้จากลิงก์ด้านล่าง หากมีข้อสงสัยกรุณาติดต่อเทศบาล',
 TRIP_CANCEL:'การจองนี้ถูกยกเลิกแล้ว หากยังต้องการเดินทาง ท่านสามารถจองใหม่ผ่าน LINE หรือติดต่อเทศบาล',
 TRIP_FAILED_PICKUP:'คนขับไปถึงจุดรับแล้วแต่ไม่สามารถรับผู้ป่วยได้ การเดินทางครั้งนี้จึงถูกยกเลิก หากยังต้องการเดินทาง กรุณาติดต่อเทศบาล',
 TRIP_REPORT_INCIDENT:'การเดินทางมีเหตุขัดข้อง เจ้าหน้าที่กำลังดำเนินการแก้ไข หากต้องการสอบถามกรุณาติดต่อเทศบาล',
 TRIP_RESOLVE_INCIDENT:'เหตุขัดข้องได้รับการแก้ไขแล้ว กรุณาดูสถานะล่าสุดจากลิงก์ด้านล่าง',
 TRIP_START_TRIP:'คนขับเริ่มงานแล้วและกำลังเตรียมออกเดินทางไปรับผู้ป่วย กรุณาเตรียมพร้อม ณ จุดรับ',
 TRIP_UNDO_START:'มีการแก้ไขสถานะการเริ่มงานของคนขับ กรุณาดูสถานะล่าสุดจากลิงก์ด้านล่าง',
 TRIP_DEPART_ORIGIN:'คนขับกำลังเดินทางไปยังจุดรับ กรุณาเตรียมผู้ป่วยให้พร้อม',
 TRIP_CONFIRM_PICKUP:'ผู้ป่วยขึ้นรถเรียบร้อยแล้ว',
 TRIP_DEPART_FOR_HOSPITAL:'รถกำลังเดินทางไปโรงพยาบาล',
 TRIP_CONFIRM_HANDOVER:'ผู้ป่วยเดินทางถึงโรงพยาบาลเรียบร้อยแล้ว ขอบคุณที่ใช้บริการ',
 TRIP_ABORT:'การเดินทางครั้งนี้สิ้นสุดลงก่อนถึงโรงพยาบาล กรุณาติดต่อเทศบาลเพื่อสอบถามรายละเอียด',
 TRIP_CONFIRM_READY:'มีการปรับปรุงข้อมูลการเดินทางของท่าน กรุณาดูสถานะล่าสุดจากลิงก์ด้านล่าง',
 TRIP_CORRECT_MILESTONE:'มีการแก้ไขข้อมูลสถานะการเดินทางให้ถูกต้อง กรุณาดูสถานะล่าสุดจากลิงก์ด้านล่าง',
}
const homeCitizenText={
 REQUEST_RECEIVED:'เทศบาลได้รับคำขอรถรับผู้ป่วยจากโรงพยาบาลกลับบ้านของท่านแล้ว เจ้าหน้าที่จะตรวจสอบและแจ้งผลให้ทราบอีกครั้ง',
 ASSIGNED:'เทศบาลได้จัดรถและคนขับสำหรับการเดินทางกลับบ้านของท่านเรียบร้อยแล้ว กรุณาเตรียมผู้ป่วยให้พร้อมที่โรงพยาบาลก่อนเวลารับ',
 TRIP_FAILED_PICKUP:'คนขับไปรับที่โรงพยาบาลแล้วแต่ไม่สามารถรับผู้ป่วยได้ การเดินทางครั้งนี้จึงถูกยกเลิก หากยังต้องการเดินทาง กรุณาติดต่อเทศบาล',
 TRIP_START_TRIP:'คนขับเริ่มงานแล้วและกำลังเตรียมออกเดินทางไปรับผู้ป่วย กรุณาเตรียมพร้อมที่โรงพยาบาล',
 TRIP_DEPART_ORIGIN:'คนขับกำลังเดินทางไปรับที่โรงพยาบาล กรุณาเตรียมผู้ป่วยให้พร้อม',
 TRIP_DEPART_FOR_HOSPITAL:'รถกำลังเดินทางกลับบ้าน',
 TRIP_CONFIRM_HANDOVER:'ผู้ป่วยเดินทางถึงบ้านเรียบร้อยแล้ว ขอบคุณที่ใช้บริการ',
 TRIP_ABORT:'การเดินทางครั้งนี้สิ้นสุดลงก่อนถึงบ้าน กรุณาติดต่อเทศบาลเพื่อสอบถามรายละเอียด',
}
const thaiDateTime=value=>{
 const date=new Date(value)
 const day=new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',day:'numeric',month:'long',year:'numeric'}).format(date)
 const time=new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',hour:'2-digit',minute:'2-digit',hour12:false}).format(date)
 return `${day} เวลา ${time} น.`
}
const bangkokDay=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok'}).format(new Date(value))
const thaiTime=value=>`${new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value))} น.`
// The recipient's own LINE display name (never the patient's name), cleaned for a greeting.
function greeting(name) {
 // Line breaks and control characters become spaces; invisible formatting characters are dropped.
 // eslint-disable-next-line no-control-regex -- stripping control characters is the purpose
 const clean=typeof name==='string'?name.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g,' ').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g,'').replace(/\s+/g,' ').trim().slice(0,30).trim():''
 if(!clean) return 'เรียน ท่านผู้ใช้บริการ'
 return `เรียน ${/^คุณ/.test(clean)?clean:`คุณ${clean}`}`
}
const shortReference=reference=>typeof reference==='string'&&reference.length>20?`${reference.slice(0,11)}…${reference.slice(-4)}`:reference
function citizenMessage(data,link,profile,recipientName) {
 const home=data.direction==='TO_HOME'
 const lines=[greeting(recipientName),'',(home?homeCitizenText[data.event]:undefined)??citizenText[data.event]??'มีการปรับปรุงข้อมูลการจองของท่าน กรุณาดูสถานะล่าสุดจากลิงก์ด้านล่าง']
 const details=[]
 if(data.hospitalName) details.push(`โรงพยาบาล: ${data.hospitalName}`)
 if(data.appointmentAt) details.push(`${home?'วันเดินทางกลับ':'วันนัด'}: ${thaiDateTime(data.appointmentAt)}`)
 // Same-day pickup/arrival show the time only, so the date is not repeated.
 const when=value=>data.appointmentAt&&bangkokDay(value)===bangkokDay(data.appointmentAt)?thaiTime(value):thaiDateTime(value)
 if(data.pickupAt) details.push(`${data.event==='SCHEDULE_CONFIRMED'?'เวลารับเบื้องต้น':'รถจะมารับ'}: ${when(data.pickupAt)}`)
 if(data.arrivalAt) details.push(`คาดว่าจะถึง${home?'บ้าน':'โรงพยาบาล'}: ${when(data.arrivalAt)}`)
 if(details.length) lines.push('',...details)
 lines.push('',`หมายเลขการจอง: ${shortReference(data.reference)}`,`ดูรายละเอียด: ${link}`)
 if(profile?.name) lines.push('',profile.name)
 return lines.join('\n')
}
export function renderNotification(data,publicAppUrl,profile,recipientName) {
 const origin=approvedAppOrigin(publicAppUrl)
 if(!origin) return null
 // These paths originate from trusted server snapshots, never notification text,
 // user-provided callbacks, tokens or arbitrary redirect URLs.
 if(!/^\/(?:booking\/status\/|staff\/login\?next=)/.test(data.linkPath??'')) return null
 if(data.audience==='citizen') {
  let municipality=profile
  if(municipality===undefined) {try {municipality=municipalityProfile()} catch {municipality=null}}
  return citizenMessage(data,new URL(data.linkPath,origin).href,municipality,recipientName)
 }
 const lines=[`คำขอรับส่ง ${data.reference}`,eventDescription(data),`สถานะงานเมื่อบันทึก: ${data.status}`]
 if(data.pickupAt) lines.push(`${data.event==='SCHEDULE_CONFIRMED'?'เวลารับตามตารางเสนอ':'เวลารับที่ยืนยัน'} ${localTime(data.pickupAt)} น.`)
 if(data.arrivalAt) lines.push(`คาดถึง${data.direction==='TO_HOME'?'บ้าน':'โรงพยาบาล'} ${localTime(data.arrivalAt)} น.`)
 lines.push(`ข้อมูลเหตุการณ์ ${localTime(data.recordedAt)} น. เปิดดูข้อมูลล่าสุดในระบบ`,new URL(data.linkPath,origin).href)
 return lines.join('\n')
}
