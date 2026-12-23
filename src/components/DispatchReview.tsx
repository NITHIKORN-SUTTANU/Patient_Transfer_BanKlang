import { Busy, Loading } from './Loading'
import {useRef,useState} from 'react'
import {Link} from 'react-router'
import {staffRequest} from '../services/staffSession'
import {dispatcherError} from '../services/dispatcherApi'
import {dispatchDate,dispatchTime} from '../services/dispatch'
import {DispatchButton} from './DispatcherUI'

interface Entry {id:string;outcome:string;notes:string;recordedAt:string;actor:string;correctsId:string|null}
interface Review {latestId:string|null;duplicates:{id:string;reference:string;status:string;reasons:string[]}[];history:Entry[];nextCursor:string|null;capacityDecision?:{id:string;recordedAt:string;explanation:string;alternatives:{selection:{vehicleId:string;driverId:string;originLocationId:string};result:string}[]}|null}
const labels:Record<string,string>={confirmed:'ยืนยันข้อมูลแล้ว',correction_needed:'ต้องแก้ไขข้อมูล',unreachable:'ติดต่อไม่ได้',requester_declined:'ผู้ขอไม่ประสงค์ให้ตรวจสอบ'}
export function DispatchReview({bookingId,onBusyChange}:{bookingId:string;onBusyChange:(value:boolean)=>void}){
 const [data,setData]=useState<Review|null>(null),[checkedAt,setCheckedAt]=useState(''),[outcome,setOutcome]=useState('confirmed'),[notes,setNotes]=useState(''),[correcting,setCorrecting]=useState(false),[doing,setDoing]=useState<''|'load'|'more'|'save'>(''),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const busy=!!doing
 const pending=useRef(false),event=useRef(crypto.randomUUID())
 async function load(more=false){
  if(pending.current)return
  pending.current=true;setDoing(more?'more':'load');onBusyChange(true);setError('')
  try{
   const result=await staffRequest<Review>(`/bookings/${bookingId}/review${more&&data?.nextCursor?'?cursor='+encodeURIComponent(data.nextCursor):''}`)
   setData(previous=>more&&previous?{...result,latestId:previous.latestId,history:[...previous.history,...result.history]}:result)
   setCheckedAt(new Date().toISOString())
   setCorrecting(false)
  }
  catch(error){setError(dispatcherError(error))}
  finally{pending.current=false;setDoing('');onBusyChange(false)}
 }
 async function save(){
  if(pending.current||!data)return
  pending.current=true;setDoing('save');onBusyChange(true);setError('');setNotice('')
  try{
   await staffRequest(`/bookings/${bookingId}/verification`,{eventId:event.current,expectedLatestId:data.latestId,outcome,notes,correctsId:correcting?data.latestId:null})
   event.current=crypto.randomUUID();setNotes('');setCorrecting(false);setNotice('บันทึกผลตรวจสอบแล้ว สถานะคำขอไม่เปลี่ยน')
   setData(await staffRequest<Review>(`/bookings/${bookingId}/review`))
   setCheckedAt(new Date().toISOString())
  }catch(error){setError(dispatcherError(error))}
  finally{pending.current=false;setDoing('');onBusyChange(false)}
 }
 return <section className="dispatch-detail-section dispatch-review-section"><h3>ตรวจสอบคำขอและประวัติการติดต่อ</h3>
  <p className="dispatch-small">คำเตือนอาจซ้ำและผลติดต่อไม่เปลี่ยนสถานะ ไม่ปฏิเสธ รวม หรือยกเลิกคำขอโดยอัตโนมัติ</p>
  <DispatchButton secondary disabled={busy} aria-busy={busy} onClick={()=>void load()}>{doing==='load'?<Busy>กำลังตรวจสอบรายการอาจซ้ำ…</Busy>:'ตรวจรายการอาจซ้ำ / โหลดประวัติล่าสุด'}</DispatchButton>
  {doing==='load'&&!data&&<Loading>กำลังตรวจสอบรายการอาจซ้ำและดึงประวัติล่าสุด…</Loading>}
  {data&&<>
   {data.duplicates.length ? (
    <div role="status" className="dispatch-dup-found">
     <strong>⚠ พบรายการที่อาจซ้ำ {data.duplicates.length} รายการ{checkedAt?` (อัปเดต ${dispatchTime(checkedAt)} น.)`:''}</strong>
     <ul className="dispatch-dup-list">{data.duplicates.map(row=><li key={row.id}><Link aria-disabled={busy} onClick={e=>{if(pending.current)e.preventDefault()}} to={`/dispatcher?booking=${encodeURIComponent(row.id)}&dialog=details`}>{row.reference}</Link> · <span className="dispatch-dup-status">{row.status}</span> · {row.reasons.map(reason=>reason==='same_profile_appointment'?'โปรไฟล์เดียวกันและนัดเวลาเดียวกัน':'ชื่อ/เบอร์/โรงพยาบาล/เวลานัดตรงกัน').join(' · ')}</li>)}</ul>
    </div>
   ) : (
    <div role="status" className="dispatch-dup-clear">
     <strong>✓ ตรวจสอบแล้ว: ไม่พบรายการซ้ำ (อัปเดตประวัติล่าสุดแล้ว{checkedAt?` · ${dispatchTime(checkedAt)} น.`:''})</strong>
     <p>ไม่พบรายการตรงตามเกณฑ์ ไม่ใช่การยืนยันตัวบุคคล</p>
    </div>
   )}
   {data.capacityDecision&&<section><h4>หลักฐานกำลังรถที่ใช้ปฏิเสธ</h4><p>{data.capacityDecision.id} · {dispatchDate(data.capacityDecision.recordedAt)} {dispatchTime(data.capacityDecision.recordedAt)}</p><p>{data.capacityDecision.explanation}</p><ul>{data.capacityDecision.alternatives.map((a,i)=><li key={i}>{a.selection.vehicleId} · {a.selection.driverId} · {a.selection.originLocationId} · {a.result}</li>)}</ul></section>}
   <label className="booking-field">ผลการตรวจสอบ<select value={outcome} disabled={busy} onChange={e=>{setOutcome(e.target.value);event.current=crypto.randomUUID()}}>{Object.entries(labels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
   <label className="booking-field">หมายเหตุการติดต่อ (เฉพาะงานรับส่ง ไม่บันทึกข้อมูลทางคลินิก)<textarea value={notes} maxLength={1000} disabled={busy} onChange={e=>{setNotes(e.target.value);event.current=crypto.randomUUID()}} /></label>
   {data.latestId&&<label><input type="checkbox" checked={correcting} disabled={busy} onChange={e=>{setCorrecting(e.target.checked);event.current=crypto.randomUUID()}} />แก้ไขผลรายการล่าสุดโดยเพิ่มประวัติใหม่ (ระบุคำอธิบาย)</label>}
   <DispatchButton disabled={busy||(correcting&&!notes.trim())} aria-busy={busy} onClick={()=>void save()}>{doing==='save'?<Busy>กำลังบันทึก…</Busy>:'บันทึกผลการตรวจสอบ'}</DispatchButton>
   <ol>{data.history.map(row=><li key={row.id}>{labels[row.outcome]??`ผลเดิม: ${row.outcome}`} · {dispatchDate(row.recordedAt)} {dispatchTime(row.recordedAt)} · {row.actor}{row.correctsId&&<p>แก้ไขรายการ {row.correctsId} โดยเก็บประวัติเดิมไว้</p>}<p>{row.notes}</p><small>รหัสรายการ {row.id}</small></li>)}</ol>
   {data.nextCursor&&<DispatchButton secondary disabled={busy} onClick={()=>void load(true)}>{doing==='more'?<Busy>กำลังโหลดประวัติก่อนหน้า…</Busy>:'ประวัติก่อนหน้า'}</DispatchButton>}
  </>}{error&&<p role="alert" className="dispatch-alert">{error} โหลดประวัติล่าสุดก่อนลองอีกครั้ง</p>}{notice&&<p role="status" className="dispatch-dup-clear">{notice}</p>}
 </section>
}
