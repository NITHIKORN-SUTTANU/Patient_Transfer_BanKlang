import ExcelJS from 'exceljs'
import {PDFDocument} from 'pdfkit'
import {openSync} from 'fontkit'
import {createRequire} from 'node:module'
import {directionLabels,tripDirection} from '../src/domain/direction.ts'
import {assistanceLabels,clock,dateTime,eventLabels,fitHeight,longDate,mobilityLabels,outcomeLabels,reportFont,styleBody,styleHeader,styleTitle,verificationLabels} from './report-format.mjs'

const require=createRequire(import.meta.url)
const value=input=>input===null||input===undefined?'':String(input)
const scopeThai='เฉพาะงานที่เคยมอบหมายรถแล้วตามวันนัดหมาย (เวลาไทย) รวมงานที่จบ ยกเลิก หรือยุติ ไม่ใช่จำนวนคำขอทั้งหมดของวัน'
const privacyThai='มีข้อมูลส่วนบุคคล เฉพาะเจ้าหน้าที่จัดรถที่ได้รับอนุญาต เก็บรักษาตามระเบียบเทศบาล'
const ended=new Set(['aborted','failed_pickup','other_cancelled','rejected'])
// On one trip there is no other cancellation to tell it apart from.
const statusOf=entry=>entry.outcome==='other_cancelled'?'ยกเลิก':outcomeLabels[entry.outcome]??entry.outcome
const toHome=entry=>tripDirection(entry.direction)==='TO_HOME'
const eventAt=(entry,type)=>entry.events.findLast(e=>e.type===type)?.at
const byDeparture=entries=>[...entries].sort((a,b)=>Date.parse(a.assignment.departureAt)-Date.parse(b.assignment.departureAt)||a.reference.localeCompare(b.reference))
const helpText=entry=>[mobilityLabels[entry.mobility]??entry.mobility,...entry.assistance.map(code=>assistanceLabels[code]??code)]
const villageText=entry=>[entry.villageNumber?`หมู่ ${entry.villageNumber}`:'',entry.villageName].filter(Boolean).join(' ')
const pointText=(latitude,longitude)=>latitude==null||longitude==null?'':`${Number(latitude).toFixed(6)}, ${Number(longitude).toFixed(6)}`
const crewText=a=>`${a.vehicleName} (${a.vehiclePlate}) คนขับ ${a.driverName}`
/** Notes staff should read with the trip: incidents and reasons, earlier crews, changed destinations, old call checks. */
function notes(entry){
 return [
  ...entry.events.filter(e=>e.reason).map(e=>`${eventLabels[e.type]??e.type} ${dateTime(e.at)}: ${e.reason}`),
  ...entry.assignments.slice(0,-1).map(a=>`เดิมจัด ${crewText(a)} จาก ${a.originName} ออกรถ ${clock(a.departureAt)} น.`),
  ...entry.routeLegs.filter(r=>r.version>1).map(r=>`ปลายทางที่ปรับ ${r.hospitalName} คาดถึง ${clock(r.arrivalAt)} น.`),
  ...entry.verification.map(v=>`ผลโทรยืนยันเดิม ${dateTime(v.at)}: ${verificationLabels[v.outcome]??v.outcome}${v.note?` (${v.note})`:''}`),
 ]
}

const verificationFull=entry=>entry.verification.map(v=>`${verificationLabels[v.outcome]??v.outcome} | ${dateTime(v.at)} | ${v.actorId} | ${v.note}${v.correctsId?' | แก้ไขรายการ '+v.correctsId+' (เก็บประวัติเดิม)':''}`).join('\n')
const historyFull=entry=>entry.assignments.map(a=>`${a.scheduleId} | ${a.vehicleId} | ${a.vehicleName} ${a.vehiclePlate} | ${a.driverId} | ${a.driverName} | ${a.originLocationId} ${a.originName} | ${dateTime(a.departureAt)} → ${dateTime(a.pickupAt)} → ${dateTime(a.arrivalAt)} | ${a.releasedAt?'สิ้นผล '+dateTime(a.releasedAt):'ยังมีผล'}${a.changeReason?' | '+a.changeReason:''}`).join('\n')
// The working sheet: what a dispatcher reads or filters.
const workColumns=[
 ['ลำดับ',7,(e,i)=>i+1],['เวลานัด / เวลารับที่ รพ.',12,e=>clock(e.appointmentAt)],['ออกรถ',9,e=>clock(e.assignment.departureAt)],['รับผู้ป่วย',9,e=>clock(e.assignment.pickupAt)],['ถึงปลายทาง',10,e=>clock(e.estimatedArrivalAt)],
 ['ทิศทาง',20,e=>directionLabels[tripDirection(e.direction)]],['ผู้ป่วย',24,e=>e.patientName],['เบอร์ติดต่อ',14,e=>e.contactPhone],
 ['ที่อยู่บ้านผู้ป่วย',42,e=>[villageText(e),e.pickupAddress,e.landmark?`จุดสังเกต: ${e.landmark}`:''].filter(Boolean).join('\n')],['โรงพยาบาล',24,e=>e.hospitalName],
 ['การเดินทาง',20,e=>helpText(e).join('\n')],['รถ',22,e=>`${e.assignment.vehicleName}\n${e.assignment.vehiclePlate}`],['คนขับ',20,e=>e.assignment.driverName],
 ['สถานะ',18,e=>statusOf(e)],['หมายเหตุ',42,e=>notes(e).join('\n')],['หมายเลขคำขอ',24,e=>e.reference],
]
// Every recorded field, for checking and audit.
const fullColumns=[
 ['หมายเลขคำขอ',26,e=>e.reference],['ทิศทาง',22,e=>directionLabels[tripDirection(e.direction)]],['สถานะ',18,e=>statusOf(e)],['ผู้ป่วย',26,e=>e.patientName],['ผู้ขอ',26,e=>e.requesterName],['เบอร์ติดต่อ',16,e=>e.contactPhone],
 ['ที่อยู่บ้านผู้ป่วย',42,e=>e.pickupAddress],['หมู่ที่',8,e=>e.villageNumber],['หมู่บ้าน (ชื่อปัจจุบัน)',22,e=>e.villageName],['จุดสังเกต',30,e=>e.landmark],['ละติจูดบ้าน',14,e=>e.latitude],['ลองจิจูดบ้าน',14,e=>e.longitude],
 ['โรงพยาบาล',28,e=>e.hospitalName],['เวลานัด / เวลารับที่โรงพยาบาล',22,e=>dateTime(e.appointmentAt)],['ออกรถตามตาราง',22,e=>dateTime(e.assignment.departureAt)],['รับตามตาราง',22,e=>dateTime(e.assignment.pickupAt)],['ถึงตามตารางเดิม',22,e=>dateTime(e.assignment.arrivalAt)],
 ['คาดถึงล่าสุด',22,e=>dateTime(e.estimatedArrivalAt)],['คาดว่าพร้อมล่าสุด',22,e=>dateTime(e.estimatedReadyAt)],['รับผู้ป่วยจริง',22,e=>dateTime(eventAt(e,'CONFIRM_PICKUP'))],['ส่งถึงปลายทางจริง',22,e=>dateTime(eventAt(e,'CONFIRM_HANDOVER'))],
 ['รถ',24,e=>e.assignment.vehicleName],['ทะเบียน',18,e=>e.assignment.vehiclePlate],['คนขับ',24,e=>e.assignment.driverName],['ต้นทาง',30,e=>e.assignment.originName],['ประเภทต้นทาง',14,e=>({depot:'ศูนย์รถ',hospital:'โรงพยาบาล'})[e.assignment.originKind]??e.assignment.originKind],
 ['ละติจูดต้นทาง',14,e=>e.assignment.originLatitude],['ลองจิจูดต้นทาง',14,e=>e.assignment.originLongitude],['ลักษณะการเดินทาง',18,e=>mobilityLabels[e.mobility]??e.mobility],['ความช่วยเหลือ',26,e=>e.assistance.map(code=>assistanceLabels[code]??code).join(', ')],
 ['เหตุผลที่บันทึก',44,e=>e.events.filter(x=>x.reason).map(x=>`${eventLabels[x.type]??x.type} | ${dateTime(x.at)} | ${x.reason}`).join('\n')],['ผลโทรยืนยันเดิม',44,verificationFull],
 ['ประวัติการมอบหมาย',80,historyFull],['ประวัติปลายทาง',60,e=>e.routeLegs.map(r=>`${r.version} | ${r.hospitalName} | คาดถึง ${dateTime(r.arrivalAt)} | พร้อม ${dateTime(r.readyAt)} | ${r.reason}`).join('\n')],
 ['รหัสรถ',38,e=>e.assignment.vehicleId],['รหัสคนขับ',38,e=>e.assignment.driverId],['บัญชีคนขับ ณ มอบหมาย',38,e=>e.assignment.driverUserId??'ไม่ทราบบัญชีเดิม'],['รหัสต้นทาง',38,e=>e.assignment.originLocationId],
]
// All user-entered values are string cells, never formulas or hyperlinks.
const cellValue=input=>typeof input==='number'?input:value(input)
function summary(report){
 const count=test=>report.entries.filter(e=>test(e.outcome)).length,done=count(o=>o==='completed'),stopped=count(o=>ended.has(o))
 return `ทั้งหมด ${report.entries.length} งาน  ·  ส่งสำเร็จ ${done}  ·  ยังไม่เสร็จ ${report.entries.length-done-stopped}  ·  ยกเลิก/ยุติ ${stopped}`
}
export async function manifestXlsx(report,municipality) {
 const workbook=new ExcelJS.Workbook(),entries=byDeparture(report.entries),made=report.generatedAt??report.asOf
 workbook.creator='Municipal transport service';workbook.created=new Date(made)
 function table(name,columns,titles){
  const top=titles.length+1,sheet=workbook.addWorksheet(name,{views:[{state:'frozen',ySplit:top}],pageSetup:{paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:`${top}:${top}`,margins:{left:.3,right:.3,top:.4,bottom:.5,header:.2,footer:.2}},headerFooter:{oddFooter:'&R&P / &N'}})
  sheet.columns=columns.map(([,width])=>({width}))
  titles.forEach((text,i)=>{const row=sheet.addRow([text]);if(i){row.font={...reportFont,color:{argb:'FF52685F'}};row.height=20}else styleTitle(row)})
  styleHeader(sheet.addRow(columns.map(([label])=>label)))
  entries.forEach((entry,i)=>{const row=sheet.addRow(columns.map(([,,read])=>cellValue(read(entry,i))));styleBody(row,{shade:ended.has(entry.outcome)?'FFF3F4F6':undefined});fitHeight(row,columns.map(([,width])=>width))})
  if(!entries.length)sheet.addRow(['ไม่มีงานที่มอบหมายรถในวันนี้']).font=reportFont
  sheet.autoFilter={from:{row:top,column:1},to:{row:Math.max(top,sheet.rowCount),column:columns.length}}
 }
 table('ใบงานรายวัน',workColumns,[`ใบงานรับส่งผู้ป่วย${municipality?.name?` ${municipality.name}`:''}`,`${longDate(report.date)}  ·  ${summary(report)}  ·  ข้อมูล ณ ${dateTime(report.asOf)}`])
 table('ข้อมูลทุกช่อง',fullColumns,[`ข้อมูลทุกช่อง ${longDate(report.date)}`])
 const about=workbook.addWorksheet('ข้อมูลรายงาน');about.columns=[{width:26},{width:95}]
 for(const row of [['รายงาน','ใบงานรับส่งรายวัน'],['วันนัดหมาย',longDate(report.date)],['ช่วงเวลา',`${dateTime(report.periodStart)} ถึงก่อน ${dateTime(report.periodEnd)} (${report.timezone})`],['ข้อมูล ณ',dateTime(report.asOf)],['สร้างไฟล์เมื่อ',dateTime(made)],
  ['จำนวนงาน',report.entries.length],['งานที่รวมอยู่',scopeThai],['ชื่อรถและคนขับ','ใช้ชื่อที่บันทึกตอนมอบหมาย ถ้าไม่เคยบันทึกจะระบุว่าเป็นชื่อปัจจุบัน'],['เวลา','เป็นเวลาตามแผนหรือโดยประมาณ ไม่ใช่การยืนยันว่ารถพร้อมรับงาน'],['การใช้ข้อมูล',privacyThai],['รหัสรายงาน',report.id]]){
  const added=about.addRow(row);styleBody(added);added.getCell(1).font={...reportFont,bold:true}
 }
 return Buffer.from(await workbook.xlsx.writeBuffer())
}

let fonts
function reportFonts() {
 if(!fonts)fonts=['thai','latin','latin-ext'].flatMap(name=>[400,700].map(weight=>{
  const path=require.resolve(`@fontsource/noto-sans-thai/files/noto-sans-thai-${name}-${weight}-normal.woff`)
  return {name,key:`${name}-${weight}`,path,font:weight===400?openSync(path):null}
 }))
 return fonts
}
const ink='#152d2e',muted='#52685f',green='#065a53',red='#9f1d2c',rule='#c9d8d2'
/** A4 landscape. Trips are grouped by vehicle and driver in departure order; ended trips come last. */
export async function manifestPdf(report,municipality) {
 const left=28,right=814,bottom=556,full=right-left
 const doc=new PDFDocument({size:'A4',layout:'landscape',margin:0,autoFirstPage:false,bufferPages:true,info:{Title:`Daily dispatch ${report.date}`,Author:'Municipal transport service'}})
 const chunks=[],completed=new Promise((resolve,reject)=>{doc.on('data',chunk=>chunks.push(chunk));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject)})
 const fontList=reportFonts();fontList.forEach(f=>doc.registerFont(f.key,f.path))
 const regular=fontList.filter(f=>f.font),graphemes=new Intl.Segmenter('th',{granularity:'grapheme'}),words=new Intl.Segmenter('th',{granularity:'word'}),coverage=new Map(),widths=new Map()
 let y=0,escaped=false,group=''
 // A character no report font can draw is shown by its code, never silently dropped.
 function parts(text) {
  const result=[]
  for(const {segment} of graphemes.segment(value(text))) {
   let font=coverage.get(segment)
   if(!font){font=regular.find(f=>[...segment].every(c=>f.font.hasGlyphForCodePoint(c.codePointAt(0))))?.name??'unsupported';coverage.set(segment,font)}
   const label=font==='unsupported'?[...segment].map(c=>`[U+${c.codePointAt(0).toString(16).toUpperCase()}]`).join(''):segment
   if(font==='unsupported')escaped=true
   const name=font==='unsupported'?'latin':font
   if(result.at(-1)?.font===name)result.at(-1).text+=label
   else result.push({font:name,text:label})
  }
  return result
 }
 const use=(run,size,bold)=>doc.font(`${run.font}-${bold?700:400}`).fontSize(size)
 function width(text,size,bold=false){
  const key=`${size}|${bold}|${text}`
  if(!widths.has(key))widths.set(key,parts(text).reduce((sum,run)=>sum+use(run,size,bold).widthOfString(run.text),0))
  return widths.get(key)
 }
 function paint(text,x,at,{size=9,bold=false,color=ink}={}) {
  for(const run of parts(text)){use(run,size,bold).fillColor(color).text(run.text,x,at,{lineBreak:false});x+=doc.widthOfString(run.text)}
 }
 const lineHeight=size=>size*1.55
 /** Wraps at Thai word boundaries; a word wider than the column breaks between characters. */
 function wrap(items,max) {
  const lines=[]
  for(const {text,...style} of items.filter(item=>value(item.text)))for(const source of value(text).split(/\r?\n/)) {
   let current='',used=0
   const push=()=>{if(current.trim())lines.push({...style,text:current.trimEnd(),height:lineHeight(style.size??9)});current='';used=0}
   const put=(piece)=>{const w=width(piece,style.size??9,style.bold);if(current&&used+w>max)push();if(!current&&!piece.trim())return;current+=piece;used+=w}
   for(const {segment} of words.segment(parts(source).map(run=>run.text).join(''))) {
    if(width(segment,style.size??9,style.bold)>max)for(const {segment:letter} of graphemes.segment(segment))put(letter)
    else put(segment)
   }
   push()
  }
  return lines
 }
 const columns=[['เวลา',104],['ผู้ป่วย',158],['รับ–ส่ง',306],['การเดินทาง',104],['สถานะ',114]]
 function newPage(repeat=true) {
  doc.addPage();y=22
  if(doc.bufferedPageRange().count===1) {
   paint('ใบงานรับส่งผู้ป่วย',left,y,{size:17,bold:true,color:green})
   const name=value(municipality?.name);if(name)paint(name,right-width(name,11,true),y+6,{size:11,bold:true})
   y+=30;paint(longDate(report.date),left,y,{size:12,bold:true})
   const asOf=`ข้อมูล ณ ${dateTime(report.asOf)}`;paint(asOf,right-width(asOf,9),y+3,{color:muted})
   y+=22;paint(summary(report),left,y,{size:10.5});y+=19
   for(const text of wrap([{text:scopeThai,size:8,color:muted}],full)){paint(text.text,left,y,text);y+=text.height}
   y+=6
  } else {
   paint('ใบงานรับส่งผู้ป่วย',left,y,{size:10,bold:true,color:green});const date=longDate(report.date);paint(date,right-width(date,9),y+1,{color:muted});y+=22
   if(repeat&&group){groupHeading(`${group} (ต่อ)`);tableHeader()}
  }
 }
 const room=height=>{if(y+height>bottom)newPage(false)}
 function groupHeading(text){doc.rect(left,y,full,21).fill('#e6f4f1');paint(text,left+8,y+3,{size:10.5,bold:true,color:green});y+=21}
 function tableHeader(){
  let x=left;doc.rect(left,y,full,17).fill(green)
  for(const [label,w] of columns){paint(label,x+6,y+2,{size:8.5,bold:true,color:'#ffffff'});x+=w}
  y+=17
 }
 function drawRow(cells,extra) {
  const height=lines=>lines.reduce((sum,l)=>sum+l.height,0),queues=cells.map((items,i)=>wrap(items,columns[i][1]-12)),after=wrap(extra,full-12)
  const total=Math.max(...queues.map(height))+(after.length?height(after)+4:0)+10
  if(y+total>bottom&&total<bottom-130)newPage()
  // Only an exceptionally long row is split across pages.
  y+=5
  while(queues.some(q=>q.length)) {
   if(y+16>bottom)newPage()
   let deepest=y,x=left
   queues.forEach((queue,i)=>{let at=y;while(queue.length&&at+queue[0].height<=bottom){const l=queue.shift();paint(l.text,x+6,at,l);at+=l.height}deepest=Math.max(deepest,at);x+=columns[i][1]})
   y=deepest;if(queues.some(q=>q.length))newPage()
  }
  if(after.length)y+=4
  for(const l of after){if(y+l.height>bottom)newPage();paint(l.text,left+6,y,l);y+=l.height}
  y+=5;doc.moveTo(left,y).lineTo(right,y).lineWidth(.6).strokeColor(rule).stroke()
 }
 function trip(entry,withCrew) {
  const home=toHome(entry),a=entry.assignment,small={size:8,color:muted},picked=eventAt(entry,'CONFIRM_PICKUP'),handed=eventAt(entry,'CONFIRM_HANDOVER')
  const homePlace=label=>[{text:`${label}: บ้านผู้ป่วย ${villageText(entry)}`,bold:true},{text:entry.pickupAddress},{text:entry.landmark?`จุดสังเกต: ${entry.landmark}`:''},{text:pointText(entry.latitude,entry.longitude)?`พิกัด ${pointText(entry.latitude,entry.longitude)}`:'ไม่มีพิกัด',...small}]
  const hospital=label=>[{text:`${label}: ${entry.hospitalName}`,bold:true}]
  const changed=clock(entry.estimatedArrivalAt)!==clock(a.arrivalAt)
  drawRow([
   [{text:`${home?'รับที่ รพ.':'นัด'} ${clock(entry.appointmentAt)} น.`,size:10.5,bold:true},{text:`ออกรถ ${clock(a.departureAt)} น.`},{text:home?'':`รับ ${clock(a.pickupAt)} น.`},{text:`ถึง ${clock(entry.estimatedArrivalAt)} น.${changed?` (เดิม ${clock(a.arrivalAt)})`:''}`},{text:`จาก ${a.originName}`,...small}],
   [{text:entry.patientName,size:10.5,bold:true},{text:`โทร ${entry.contactPhone}`},{text:entry.requesterName&&entry.requesterName!==entry.patientName?`ผู้ขอ: ${entry.requesterName}`:''},{text:entry.reference,...small}],
   home?[...hospital('รับ'),...homePlace('ส่ง')]:[...homePlace('รับ'),...hospital('ส่ง')],
   helpText(entry).map((text,i)=>({text,bold:!i})),
   [{text:statusOf(entry),bold:true,color:ended.has(entry.outcome)?red:green},{text:picked?`รับจริง ${clock(picked)} น.`:''},{text:handed?`ส่งจริง ${clock(handed)} น.`:''},{text:withCrew?`${a.vehicleName} ${a.vehiclePlate}`:'',...small},{text:withCrew?`คนขับ ${a.driverName}`:'',...small}],
  ],notes(entry).map(text=>({text:`หมายเหตุ: ${text}`,size:8.5,color:muted})))
 }
 function section(heading,entries,withCrew=false) {
  group='';room(110);group=heading;groupHeading(heading);tableHeader()
  for(const entry of entries)trip(entry,withCrew)
  y+=12
 }
 newPage(false)
 if(!report.entries.length)paint('ไม่มีงานที่มอบหมายรถในวันนี้',left,y+10,{size:12})
 const groups=new Map(),stopped=[]
 for(const entry of byDeparture(report.entries)) {
  if(ended.has(entry.outcome)){stopped.push(entry);continue}
  const a=entry.assignment,key=`${a.vehicleId}|${a.driverId}`;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(entry)
 }
 for(const entries of groups.values())section(`${entries[0].assignment.vehicleName}  ·  ${entries[0].assignment.vehiclePlate}  ·  คนขับ ${entries[0].assignment.driverName}  ·  ${entries.length} งาน`,entries)
 if(stopped.length)section(`งานที่ยกเลิกหรือยุติ  ·  ${stopped.length} งาน`,stopped,true)
 group=''
 if(escaped){room(16);paint('หมายเหตุ: อักขระที่ฟอนต์ไม่รองรับแสดงเป็น [U+รหัส] ข้อความเต็มอยู่ในไฟล์ Excel',left,y,{size:8,color:muted})}
 const {count}=doc.bufferedPageRange()
 for(let page=0;page<count;page++) {
  doc.switchToPage(page);doc.moveTo(left,564).lineTo(right,564).lineWidth(.6).strokeColor(rule).stroke()
  paint(`${privacyThai}  ·  เวลาเป็นเวลาตามแผน  ·  รหัสรายงาน ${report.id}`,left,568,{size:7,color:muted})
  const number=`หน้า ${page+1} / ${count}`;paint(number,right-width(number,8),567,{size:8,color:muted})
 }
 doc.end()
 return completed
}
export async function manifestFile(report,format,municipality) {
 return {buffer:format==='xlsx'?await manifestXlsx(report,municipality):await manifestPdf(report,municipality),
  contentType:format==='xlsx'?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'application/pdf',filename:`dispatch-${report.date}.${format}`}
}
