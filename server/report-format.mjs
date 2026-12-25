// Thai wording, dates and Excel styling shared by the daily manifest and the monthly report (FR-047).
const bangkok=(options,at)=>new Intl.DateTimeFormat('th-TH-u-ca-buddhist',{timeZone:'Asia/Bangkok',...options}).format(new Date(at))
export const clock=at=>at?new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Bangkok',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(at)):''
export const longDate=date=>bangkok({weekday:'long',day:'numeric',month:'long',year:'numeric'},`${date}T12:00:00+07:00`)
export const monthName=month=>bangkok({month:'long',year:'numeric'},`${month}-15T12:00:00+07:00`)
export const dateTime=at=>at?`${bangkok({day:'numeric',month:'short',year:'numeric'},at)} ${clock(at)} น.`:''
export const mobilityLabels={standard:'เดินได้',wheelchair:'รถเข็น',stretcher:'เปลนอน'}
export const assistanceLabels={boarding_support:'ผู้ช่วยพยุงขึ้น-ลงรถ',caregiver_accompanies:'ผู้ดูแลเดินทางด้วย'}
export const outcomeLabels={completed:'ส่งสำเร็จ',aborted:'ยุติการเดินทาง',failed_pickup:'รับผู้ป่วยไม่สำเร็จ',other_cancelled:'ยกเลิกอื่น ๆ',rejected:'ปฏิเสธคำขอ',
 requested:'รอตรวจสอบ',approved:'รอจัดตาราง',scheduled:'รอมอบหมาย',assigned:'มอบหมายแล้ว',picking_up:'กำลังไปรับ',picked_up:'รับผู้ป่วยแล้ว',in_transit:'กำลังนำส่ง'}
export const eventLabels={REPORT_INCIDENT:'รายงานเหตุขัดข้อง',RESOLVE_INCIDENT:'แก้ไขเหตุขัดข้อง',FAILED_PICKUP:'รับผู้ป่วยไม่สำเร็จ',CANCEL:'ยกเลิก',ABORT:'ยุติการเดินทาง',
 MODIFY_ASSIGNMENT:'เปลี่ยนรถ/คนขับ',REVISE_DESTINATION:'เปลี่ยนปลายทาง',CORRECT_MILESTONE:'แก้ไขขั้นตอน'}
export const verificationLabels={confirmed:'ยืนยันแล้ว',correction_needed:'ต้องแก้ไขข้อมูล',unreachable:'ติดต่อไม่ได้',requester_declined:'ผู้ขอปฏิเสธ'}

const line={style:'thin',color:{argb:'FFD0DDD8'}},border={top:line,left:line,bottom:line,right:line}
const fill=argb=>({type:'pattern',pattern:'solid',fgColor:{argb}})
export const reportFont={name:'Tahoma',size:10}
export function styleTitle(row,size=15){row.font={...reportFont,size,bold:true,color:{argb:'FF065A53'}};row.height=size*1.9}
export function styleHeader(row,height=34){
 row.height=height
 row.eachCell({includeEmpty:true},cell=>{cell.font={...reportFont,bold:true,color:{argb:'FFFFFFFF'}};cell.fill=fill('FF065A53');cell.border=border;cell.alignment={wrapText:true,vertical:'middle',horizontal:'center'}})
}
export function styleBody(row,{bold=false,shade}={}){
 row.eachCell({includeEmpty:true},cell=>{cell.font={...reportFont,bold};cell.border=border;if(shade)cell.fill=fill(shade);cell.alignment={wrapText:true,vertical:'top',horizontal:typeof cell.value==='number'||cell.value==='N/A'?'right':'left'}})
}
/** Excel guesses wrapped Thai row heights too low, so set them from the text and column widths. */
export function fitHeight(row,widths){
 const lines=widths.map((width,i)=>String(row.getCell(i+1).value??'').split('\n').reduce((sum,text)=>sum+Math.max(1,Math.ceil(text.replace(/\p{Mn}/gu,'').length*1.1/width)),0))
 row.height=Math.min(400,Math.max(...lines)*14+6)
}
