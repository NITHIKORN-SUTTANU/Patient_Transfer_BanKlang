import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { AdminResource, DayOff } from '../services/adminApi'
import { adminError } from '../services/adminApi'
import { staffRequest } from '../services/staffSession'
import { AdminButton, AdminField } from './AdminForms'
import { BookingModal } from './BookingUI'
import { TimeField } from './TimeField'
import { DayOffPicker } from './DayOffPicker'
import { dayOffLabel } from '../services/booking'

const thai = (value: string) => new Date(Date.parse(value) + 7 * 3600000).toISOString()
const thaiDay = (value: string) => thai(value).slice(0, 10)
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10)
const HORIZON_DAYS = 60
const section = { border: 0, padding: 0, margin: 0, minWidth: 0 }
const heading = { fontWeight: 700, padding: 0, marginBottom: 8 }

// FR-055: drivers have standing daily hours (top part). Days off are chosen by date on a
// calendar (several at once) and listed below; removing one makes the driver work that day again.
export function AdminAvailability({ kind, resource, daysOff, onClose, onSaved, onChanged }: {
  kind: 'vehicles' | 'drivers'; resource: AdminResource; daysOff: DayOff[]; onClose: () => void; onSaved: () => void; onChanged: (message: string) => void;
}) {
  const [openedAt] = useState(() => Date.now())
  const [startTime, setStartTime] = useState(resource.dailyStartTime ?? '')
  const [endTime, setEndTime] = useState(resource.dailyEndTime ?? '')
  const [reason, setReason] = useState('')
  const [picking, setPicking] = useState(false)
  const [removing, setRemoving] = useState('')
  const [result, setResult] = useState('')
  const [error, setError] = useState<{ part: 'daily' | 'off' | 'picker'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const standing = resource.dailyStartTime && resource.dailyEndTime ? `${resource.dailyStartTime}–${resource.dailyEndTime} น.` : ''
  const today = thaiDay(new Date(openedAt).toISOString())
  const last = addDays(today, HORIZON_DAYS - 1)
  const own = daysOff.filter(day => day.driverId === resource.id && day.date >= today)
  async function send<T>(part: 'daily' | 'off' | 'picker', path: string, body: Record<string, unknown>) {
    if (pending.current) return null
    pending.current = true; setBusy(true); setError(null)
    try { return await staffRequest<T>(path, { expectedResourceRevision: resource.revision, ...body }) }
    catch (error) { setError({ part, text: adminError(error) }); return null }
    finally { pending.current = false; setBusy(false) }
  }
  async function saveDaily(clear = false) {
    if (!reason.trim()) { setError({ part: 'daily', text: 'กรุณาระบุเหตุผลในการเปลี่ยนแปลง' }); return }
    if (!clear && !(endTime > startTime)) { setError({ part: 'daily', text: 'เวลาเลิกงานต้องหลังเวลาเริ่มงานในวันเดียวกัน' }); return }
    if (await send('daily', `/admin/resources/${kind}/${resource.id}/daily-hours`, { reason, ...(clear ? { clear: true } : { startTime, endTime }) })) onSaved()
  }
  const days = (list: string[]) => list.map(dayOffLabel).join(', ')
  async function addDaysOff(dates: string[], dayReason: string) {
    const saved = await send<{ added: string[]; blocked: string[]; skipped: string[] }>('picker', `/admin/resources/${kind}/${resource.id}/days-off`, { dates, reason: dayReason })
    if (!saved) return
    setPicking(false)
    setResult([
      saved.blocked.length ? `${days(saved.blocked)} มีงานที่ยืนยันแล้ว จึงยังไม่เป็นวันหยุด กรุณาย้ายงานก่อน` : '',
      saved.skipped.length ? `${days(saved.skipped)} คนขับไม่มีเวลาทำงานอยู่แล้ว` : '',
    ].filter(Boolean).join(' · '))
    if (saved.added.length) onChanged(`เพิ่มวันหยุด ${saved.added.length} วันแล้ว`)
  }
  async function removeDayOff(day: string) {
    if (removing !== day) { setRemoving(day); return }
    const saved = await send<{ removed: string[]; blocked: string[] }>('off', `/admin/resources/${kind}/${resource.id}/days-off/remove`, { dates: [day], reason: 'ยกเลิกวันหยุด' })
    setRemoving('')
    if (saved?.removed.length) { setResult(''); onChanged(`ยกเลิกวันหยุด ${dayOffLabel(day)} แล้ว คนขับทำงานวันนั้นตามเวลาประจำวัน`) }
    else if (saved) setResult(`${dayOffLabel(day)} ยกเลิกวันหยุดไม่ได้ กรุณาโหลดข้อมูลล่าสุด`)
  }
  const message = (part: 'daily' | 'off') => error?.part === part && <p role="alert" className="admin-error">{error.text}</p>
  return <BookingModal title="ช่วงเวลาปฏิบัติงาน" className="admin-modal admin-editor-modal" onClose={() => { if (!pending.current) onClose() }}>
    <p>{resource.name}</p><p className="admin-muted">เวลาไทย ช่วงเวลาต้องครอบคลุมการเดินทางจนพร้อมใช้งานครั้งถัดไป</p>
    <form className="admin-form" aria-busy={busy} onSubmit={(event: FormEvent) => { event.preventDefault(); void saveDaily() }}>
      <fieldset disabled={busy} style={section}>
        <legend style={heading}>เวลาทำงานประจำวัน (ทุกวัน)</legend>
        <p className="admin-muted">{standing ? `เวลาทำงานประจำวันปัจจุบัน ${standing}` : 'ยังไม่ได้กำหนดเวลาทำงานประจำวัน'}</p>
        <TimeField label="เวลาเริ่มงาน (เวลาไทย)" required value={startTime} onChange={setStartTime} />
        <TimeField label="เวลาเลิกงาน (เวลาไทย)" required value={endTime} onChange={setEndTime} />
        <p className="admin-muted">ใช้ทุกวันโดยไม่มีวันสิ้นสุด ยกเว้นวันหยุดด้านล่าง การเปลี่ยนเวลามีผลกับวันที่ยังไม่เริ่มงาน</p>
        <AdminField label="เหตุผลในการเปลี่ยนแปลง"><input maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} /></AdminField>
        {message('daily')}
        <div className="admin-form-actions"><AdminButton secondary onClick={onClose}>ยกเลิก</AdminButton><AdminButton type="submit">{busy ? 'กำลังบันทึก…' : 'บันทึกเวลาประจำวัน'}</AdminButton></div>
        {standing && <AdminButton secondary danger onClick={() => void saveDaily(true)}>ยกเลิกเวลาทำงานประจำวัน</AdminButton>}
      </fieldset>
    </form>
    <section className="admin-day-off" aria-labelledby="day-off-heading">
      <h3 id="day-off-heading" style={heading}>วันหยุด / วันลา</h3>
      <p className="admin-muted">คนขับไม่ทำงานในวันที่กำหนด ระบบจะไม่มอบหมายงานในวันนั้น กำหนดล่วงหน้าได้ไม่เกิน {HORIZON_DAYS} วัน</p>
      {result && <p role="status" className="admin-warning">{result}</p>}
      {own.length ? <ul className="admin-day-off-list" aria-label="วันหยุดที่กำหนดไว้">{own.map(day => <li key={day.id}>
        <span><strong>{dayOffLabel(day.date)}</strong>{day.reason && <span className="admin-muted"> · {day.reason}</span>}</span>
        <AdminButton secondary danger disabled={busy} aria-label={removing === day.date ? `ยืนยันยกเลิกวันหยุด ${dayOffLabel(day.date)}` : `ยกเลิกวันหยุด ${dayOffLabel(day.date)}`} onClick={() => void removeDayOff(day.date)}>{removing === day.date ? 'ยืนยันยกเลิก' : 'ยกเลิก'}</AdminButton>
      </li>)}</ul> : <p className="admin-muted">ยังไม่มีวันหยุดที่กำหนดไว้</p>}
      {message('off')}
      <AdminButton disabled={busy} onClick={() => { setError(null); setResult(''); setPicking(true) }}>+ เพิ่มวันหยุด</AdminButton>
    </section>
    {picking && <DayOffPicker today={today} last={last} existing={own.map(day => day.date)} busy={busy} error={error?.part === 'picker' ? error.text : ''} onClose={() => { setPicking(false); setError(null) }} onConfirm={(dates, dayReason) => void addDaysOff(dates, dayReason)} />}
  </BookingModal>
}
