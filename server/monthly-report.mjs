import {randomUUID} from 'node:crypto'
import ExcelJS from 'exceljs'
import {directionLabels,tripDirection} from '../src/domain/direction.ts'
import {check,fields} from './errors.mjs'
import {dateTime,mobilityLabels,monthName,outcomeLabels,reportFont,styleBody,styleHeader,styleTitle} from './report-format.mjs'

export function monthlyRequest(body) {
 fields(body,['month'],['month'])
 check(typeof body.month==='string'&&/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(body.month)&&Number(body.month.slice(0,4))>=1&&Number(body.month.slice(0,4))<9999,400,'Valid report month required')
 return body
}
export const outcomes=['completed','aborted','failed_pickup','other_cancelled','rejected','requested','approved','scheduled','assigned','picking_up','picked_up','in_transit']
const empty=()=>({requests:0,approvedActivity:0,noVehicle:0,...Object.fromEntries(outcomes.map(key=>[key,0]))})
function add(t,row){check(outcomes.includes(row.outcome),500,'Unknown report state');t.requests++;t.approvedActivity+=Number(row.approved);t.noVehicle+=Number(row.no_vehicle??false);t[row.outcome]++}
function finish(t){return {...t,cancelledCombined:t.failed_pickup+t.other_cancelled,completionRate:t.completed+t.aborted+t.failed_pickup===0?'N/A':(100*t.completed/(t.completed+t.aborted+t.failed_pickup)).toFixed(1)}}

export async function monthlyReport(client,user,month,asOf) {
 check(['admin','dispatcher'].includes(user.role),403,'Monthly aggregate authority required')
 monthlyRequest({month})
 // One MVCC statement captures the full cohort and village catalog together.
 // No patient, contact, pickup, booking-reference or unrestricted note fields.
 const {rows:[data]}=await client.query(`WITH cohort AS (
  SELECT b.village_id,b.mobility,b.direction,
   CASE WHEN b.status='CANCELLED' THEN CASE WHEN EXISTS(SELECT 1 FROM patient_transfer.trip_events e WHERE e.booking_id=b.id AND e.command='FAILED_PICKUP' AND e.recorded_at<=$2) THEN 'failed_pickup' ELSE 'other_cancelled' END ELSE lower(b.status::text) END AS outcome,
   EXISTS(SELECT 1 FROM patient_transfer.trip_events e WHERE e.booking_id=b.id AND e.command='APPROVE' AND e.recorded_at<=$2
     AND NOT EXISTS(SELECT 1 FROM patient_transfer.trip_events u WHERE u.booking_id=b.id AND u.command='UNDO_APPROVE' AND u.sequence>e.sequence AND u.recorded_at<=$2)) AS approved,
   b.status='CANCELLED' AND EXISTS(SELECT 1 FROM patient_transfer.trip_events e WHERE e.booking_id=b.id AND e.command='CANCEL' AND e.command_data->>'expired'='true' AND e.from_status<>'ASSIGNED' AND e.recorded_at<=$2) AS no_vehicle,
   coalesce(leg.hospital_id,b.hospital_id) AS hospital_id,coalesce(leg.hospital_name,b.hospital_name_snapshot,'ไม่ทราบชื่อที่บันทึก') AS hospital_name,
   s.vehicle_id,s.driver_id,s.vehicle_name_snapshot,s.vehicle_plate_snapshot,s.driver_name_snapshot
  FROM patient_transfer.bookings b
  LEFT JOIN LATERAL (SELECT vehicle_id,driver_id,vehicle_name_snapshot,vehicle_plate_snapshot,driver_name_snapshot FROM patient_transfer.schedules WHERE booking_id=b.id AND committed ORDER BY routed_at DESC,created_at DESC,id DESC LIMIT 1) s ON true
  LEFT JOIN LATERAL (SELECT hospital_id,hospital_name FROM patient_transfer.trip_route_legs WHERE booking_id=b.id ORDER BY version DESC LIMIT 1) leg ON true
  WHERE b.appointment_at>=($1::date::timestamp AT TIME ZONE 'Asia/Bangkok')
   AND b.appointment_at<(($1::date::timestamp+interval '1 month') AT TIME ZONE 'Asia/Bangkok')
   AND b.submitted_at<=$2
 ) SELECT coalesce((SELECT json_agg(c) FROM cohort c),'[]'::json) AS cohort,
  (SELECT json_agg(json_build_object('id',id,'number',village_number,'name',name) ORDER BY village_number) FROM patient_transfer.service_villages) AS villages`,[`${month}-01`,asOf])
 const total=empty(),villages=new Map(data.villages.map(v=>[v.id,{key:v.id,label:`หมู่ ${v.number} ${v.name} (ชื่อปัจจุบัน)`,...empty()}])),groups=new Map()
 for(const row of data.cohort){
  add(total,row)
  if(!villages.has(row.village_id))villages.set(row.village_id,{key:row.village_id,label:'ไม่ทราบหมู่บ้าน',...empty()})
  add(villages.get(row.village_id),row)
  for(const [dimension,key,label] of [
   ['hospital',row.hospital_id,row.hospital_name],
   ['vehicle',row.vehicle_id,row.vehicle_id?`${row.vehicle_name_snapshot??'ไม่ทราบชื่อเดิม'} / ${row.vehicle_plate_snapshot??'ไม่ทราบทะเบียนเดิม'}`:'ไม่ได้มอบหมาย/ไม่เกี่ยวข้อง'],
   ['driver',row.driver_id,row.driver_id?(row.driver_name_snapshot??'ไม่ทราบชื่อเดิม'):'ไม่ได้มอบหมาย/ไม่เกี่ยวข้อง'],
   ['direction',tripDirection(row.direction),directionLabels[tripDirection(row.direction)]],['mobility',row.mobility,row.mobility],['outcome',row.outcome,row.outcome]]){
   const groupKey=JSON.stringify([dimension,key])
   if(!groups.has(groupKey))groups.set(groupKey,{dimension,key:key??'unassigned',labels:new Set(),...empty()})
   const group=groups.get(groupKey);group.labels.add(label);add(group,row)
  }
 }
 const [year,m]=month.split('-').map(Number),next=m===12?`${String(year+1).padStart(4,'0')}-01`:`${String(year).padStart(4,'0')}-${String(m+1).padStart(2,'0')}`
 return {id:randomUUID(),month,asOf,timezone:'Asia/Bangkok',periodStart:`${month}-01T00:00:00+07:00`,periodEnd:`${next}-01T00:00:00+07:00`,
  cohort:'All submitted requests by Bangkok appointment month; current outcomes at capture',
  attribution:'One latest committed assignment (including released history) per booking; latest recorded destination; uncommitted proposals are unassigned. Each dimension is a separate partition, never add dimensions together.',
  summary:finish(total),villages:[...villages.values()].map(finish),groups:[...groups.values()].map(({labels,...g})=>finish({...g,label:[...labels].sort().join(' | ')})).sort((a,b)=>a.dimension.localeCompare(b.dimension)||a.key.localeCompare(b.key))}
}
export async function auditMonthlyReport(client,user,report,now) {
 await client.query(`INSERT INTO patient_transfer.audit_logs(actor_id,action,entity_type,entity_id,reason,recorded_at,after_data)
  VALUES($1,'EXPORT_MONTHLY_REPORT','report_export',$2,$3,$4,$5)`,[user.id,report.id,`Monthly xlsx report ${report.month}`,now,
  {kind:'monthly_aggregate',format:'xlsx',month:report.month,timezone:report.timezone,periodStart:report.periodStart,periodEnd:report.periodEnd,asOf:report.asOf,cohort:report.cohort,attribution:report.attribution,rowCount:report.summary.requests}])
}
const open=['requested','approved','scheduled','assigned','picking_up','picked_up','in_transit']
const inProgress=row=>open.reduce((sum,key)=>sum+row[key],0)
const rate=row=>row.completionRate==='N/A'?'N/A':Number(row.completionRate)
// Results add up to คำขอทั้งหมด. The states behind ยังไม่จบ sit in a collapsed column group.
const resultColumns=[['คำขอทั้งหมด',row=>row.requests],...['completed','failed_pickup','aborted','other_cancelled','rejected'].map(key=>[outcomeLabels[key],row=>row[key]]),['ยังไม่จบ',inProgress]]
const stateColumns=open.map(key=>[`ยังไม่จบ: ${outcomeLabels[key]}`,row=>row[key]])
const extraColumns=[['อัตราสำเร็จ (%)',rate],['เคยอนุมัติ *',row=>row.approvedActivity],['ไม่ได้จัดรถจนเลยวันนัด *',row=>row.noVehicle]]
const metrics=[...resultColumns,...stateColumns,...extraColumns]
const dimensions=[['hospital','โรงพยาบาล'],['vehicle','รถ'],['driver','คนขับ'],['mobility','ลักษณะการเดินทาง'],['direction','ทิศทาง'],['outcome','ผลลัพธ์']]
const groupLabel=group=>group.dimension==='mobility'?mobilityLabels[group.key]??group.label:group.dimension==='outcome'?outcomeLabels[group.key]??group.label:group.label
export async function monthlyFile(report,municipality) {
 const workbook=new ExcelJS.Workbook(),made=report.generatedAt??report.asOf;workbook.creator='Municipal transport service';workbook.created=new Date(made)
 const period=`นัดหมายเดือน${monthName(report.month)} (เวลาไทย)  ·  ข้อมูล ณ ${dateTime(report.asOf)}`
 function sheet(name,title,widths) {
  const s=workbook.addWorksheet(name,{pageSetup:{paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0,margins:{left:.4,right:.4,top:.5,bottom:.5,header:.2,footer:.2}},headerFooter:{oddFooter:'&R&P / &N'}})
  s.columns=widths.map(width=>({width}))
  styleTitle(s.addRow([`${title}${municipality?.name?` ${municipality.name}`:''}`]));s.addRow([period]).font={...reportFont,color:{argb:'FF52685F'}};s.addRow([])
  return s
 }
 const text=(s,line,bold=false)=>{s.addRow([line]).font={...reportFont,bold}}
 const footnote='* นับแยกจากผลลัพธ์ ไม่ต้องบวกเพิ่ม'
 // 1. Results first, definitions last.
 const total=report.summary,service=sheet('สรุปบริการ','รายงานสรุปรายเดือน',[46,16,70])
 function block(heading,rows,totalRow) {
  styleHeader(service.addRow([heading,'จำนวน','คำอธิบาย']),24)
  for(const row of rows)styleBody(service.addRow(row))
  if(totalRow)styleBody(service.addRow(totalRow),{bold:true,shade:'FFE6F4F1'})
  service.addRow([])
 }
 block('ภาพรวม',[['คำขอทั้งหมด',total.requests,'ทุกคำขอที่มีวันนัดหมายในเดือนนี้'],['อัตราสำเร็จ (%)',rate(total),'ส่งสำเร็จ ÷ (ส่งสำเร็จ + ยุติการเดินทาง + รับผู้ป่วยไม่สำเร็จ) ไม่มีงานที่จบให้คำนวณ = N/A']])
 service.getCell('B6').numFmt='0.0'
 const explain={completed:'ส่งผู้ป่วยถึงปลายทางแล้ว',failed_pickup:'ไปรับแล้วแต่รับผู้ป่วยไม่ได้',aborted:'รับผู้ป่วยแล้วแต่ไม่ถึงปลายทาง',other_cancelled:'ยกเลิกด้วยเหตุอื่น รวมงานที่เลยวันนัด',rejected:'เจ้าหน้าที่ไม่รับคำขอ'}
 block('ผลลัพธ์ (รวมกันเท่ากับคำขอทั้งหมด)',[...Object.entries(explain).map(([key,note])=>[outcomeLabels[key],total[key],note]),...open.map(key=>[`ยังไม่จบ: ${outcomeLabels[key]}`,total[key],''])],['รวม',outcomes.reduce((sum,key)=>sum+total[key],0),''])
 block('ข้อมูลเพิ่มเติม (นับซ้ำกับผลลัพธ์ ไม่ต้องบวกเพิ่ม)',[['เคยอนุมัติ',total.approvedActivity,'คำขอที่เคยได้รับอนุมัติ ไม่ว่าผลสุดท้ายเป็นอย่างไร'],
  ['ยกเลิกรวม (failed_pickup + other_cancelled)',total.cancelledCombined,'รับผู้ป่วยไม่สำเร็จ + ยกเลิกอื่น ๆ'],['ไม่ได้จัดรถจนเลยวันนัด',total.noVehicle,'อยู่ในยกเลิกอื่น ๆ แล้ว']])
 text(service,'เกี่ยวกับรายงาน',true)
 for(const line of ['ผลลัพธ์เป็นสถานะ ณ เวลาข้อมูลด้านบน หากดาวน์โหลดภายหลังตัวเลขอาจเปลี่ยน','รถและคนขับนับตามการมอบหมายล่าสุด โรงพยาบาลนับตามปลายทางล่าสุด',
  `ช่วงเวลา ${dateTime(report.periodStart)} ถึงก่อน ${dateTime(report.periodEnd)} (${report.timezone})  ·  สร้างไฟล์ ${dateTime(made)}  ·  รหัสรายงาน ${report.id}`,'ไม่มีชื่อผู้ป่วย เบอร์ติดต่อ ที่อยู่ หรือหมายเลขคำขอ'])text(service,line)
 // 2 and 3. One row per village or group, with a total under each table.
 const widths=[42,...resultColumns.map(()=>12),...stateColumns.map(()=>12),...extraColumns.map(()=>14),38]
 function table(s,heading,rows) {
  const header=s.addRow([heading,...metrics.map(([label])=>label),'รหัสอ้างอิง']);styleHeader(header,48)
  for(const row of rows)styleBody(s.addRow([row.name,...metrics.map(([,read])=>read(row)),String(row.key)]))
  styleBody(s.addRow(['รวม',...metrics.map(([,read])=>read(total)),'']),{bold:true,shade:'FFE6F4F1'})
  for(let n=header.number+1;n<=s.rowCount;n++)s.getRow(n).getCell(2+resultColumns.length+stateColumns.length).numFmt='0.0'
  return header.number
 }
 function collapse(s){
  for(let i=0;i<stateColumns.length;i++){const column=s.getColumn(2+resultColumns.length+i);column.outlineLevel=1;column.hidden=true}
  const key=s.getColumn(widths.length);key.outlineLevel=1;key.hidden=true
 }
 const villages=sheet('สรุปตามหมู่บ้าน','สรุปตามหมู่บ้าน',widths),top=table(villages,'หมู่บ้าน (ชื่อปัจจุบัน)',report.villages.map(v=>({...v,name:v.label.replace(' (ชื่อปัจจุบัน)','')})))
 villages.views=[{state:'frozen',xSplit:1,ySplit:top}];collapse(villages);villages.addRow([]);text(villages,footnote)
 const groups=sheet('โรงพยาบาลและกองรถ','สรุปตามโรงพยาบาล รถ และคนขับ',widths)
 text(groups,'แต่ละตารางนับคำขอชุดเดียวกัน ห้ามนำยอดของหลายตารางมาบวกกัน');groups.addRow([])
 for(const [dimension,heading] of dimensions){table(groups,heading,report.groups.filter(g=>g.dimension===dimension).map(g=>({...g,name:groupLabel(g)})).sort((a,b)=>Number(a.key==='unassigned')-Number(b.key==='unassigned')||b.requests-a.requests||a.name.localeCompare(b.name,'th')));groups.addRow([])}
 groups.views=[{state:'frozen',xSplit:1}];collapse(groups);text(groups,footnote)
 return {buffer:Buffer.from(await workbook.xlsx.writeBuffer()),contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',filename:`service-${report.month}.xlsx`}
}
