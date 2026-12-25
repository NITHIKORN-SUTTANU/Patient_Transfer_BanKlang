import { useEffect, useState } from 'react'
import { staffWording } from '../services/bookingWording'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import { dispatcherError } from '../services/dispatcherApi'
import { staffRequest } from '../services/staffSession'
import { DispatchButton } from './DispatcherUI'
import { Busy } from './Loading'
import { ServiceSymbol } from './ServiceSymbol'

interface MissedMessage { id: string; revision: number; event: string; bookingId: string; reference: string; patientName: string; contactPhone: string; appointmentAt: string; direction?: 'TO_HOSPITAL' | 'TO_HOME' }
const SHOWN = 3
/** What the requester has not been told, in a few words. */
const news: Record<string, string> = {
  TRIP_APPROVE: 'อนุมัติแล้ว', TRIP_UNDO_APPROVE: 'กลับไปรอตรวจสอบ', TRIP_REJECT: 'ไม่อนุมัติคำขอ', TRIP_CANCEL: 'ยกเลิกการจอง',
  SCHEDULE_CONFIRMED: 'เวลารับ', ASSIGNED: 'จัดรถและเวลารับแล้ว', ASSIGNMENT_CHANGED: 'เปลี่ยนเวลาหรือรถ', DESTINATION_CHANGED: 'เปลี่ยนโรงพยาบาล',
  TRIP_FAILED_PICKUP: 'รับผู้ป่วยไม่สำเร็จ', TRIP_REPORT_INCIDENT: 'มีเหตุขัดข้อง', TRIP_RESOLVE_INCIDENT: 'เหตุขัดข้องคลี่คลายแล้ว', TRIP_ABORT: 'ยุติการเดินทาง',
}

/** FR-070: requesters whose latest LINE message could not be delivered, to call instead. Nothing is shown when there are none. */
export function MissedMessages({ refreshKey, onOpen }: { refreshKey: number | null; onOpen: (bookingId: string) => void }) {
  const [items, setItems] = useState<MissedMessage[]>([]), [all, setAll] = useState(false)
  const [saving, setSaving] = useState(''), [error, setError] = useState(''), [version, setVersion] = useState(0)
  useEffect(() => {
    let active = true
    // A failed check keeps the last list; the dashboard itself reports a lost connection.
    staffRequest<{ failures: MissedMessage[] }>('/notification-failures?current=1').then(result => { if (active) setItems(result.failures) }).catch(() => {})
    return () => { active = false }
  }, [refreshKey, version])
  async function contacted(item: MissedMessage) {
    if (saving) return
    setSaving(item.id); setError('')
    try {
      await staffRequest(`/notification-failures/${encodeURIComponent(item.id)}`, { action: 'contacted', expectedRevision: item.revision })
      setItems(current => current.filter(other => other.id !== item.id))
    } catch (failure) { setError(dispatcherError(failure)) }
    finally { setSaving(''); setVersion(value => value + 1) }
  }
  if (!items.length && !error) return null
  return <section className="dispatch-urgent" aria-labelledby="dispatch-missed-title">
    <header><h2 id="dispatch-missed-title">ผู้จองไม่ได้รับ LINE</h2><span className="dispatch-queue-count">{items.length} ราย</span></header>
    {error && <p className="dispatch-alert" role="alert">{error}</p>}
    <ul>{(all ? items : items.slice(0, SHOWN)).map(item => <li key={item.id}>
      <div><strong>ยังไม่ทราบ: {news[item.event] ?? 'สถานะล่าสุด'}</strong><span>{item.patientName} · {staffWording(item.direction).when} {dispatchDate(item.appointmentAt)} {dispatchTime(item.appointmentAt)} น.</span></div>
      <div className="dispatch-urgent-actions">
        <a className="dispatch-urgent-call" href={`tel:${item.contactPhone}`}><ServiceSymbol kind="phone" />โทรผู้จอง</a>
        <DispatchButton secondary onClick={() => onOpen(item.bookingId)}>ดูงาน →</DispatchButton>
        <DispatchButton secondary disabled={!!saving} onClick={() => void contacted(item)}>{saving === item.id ? <Busy>กำลังบันทึก…</Busy> : 'โทรแจ้งแล้ว'}</DispatchButton>
      </div>
    </li>)}</ul>
    {items.length > SHOWN && <button type="button" className="dispatch-details-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'แสดงน้อยลง' : `ดูทั้งหมด (อีก ${items.length - SHOWN})`}</button>}
  </section>
}
