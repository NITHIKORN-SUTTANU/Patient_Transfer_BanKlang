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
const dayPart = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', ...options }).format(new Date(`${day}T12:00:00+07:00`))
const shortWeekday = (day: string) => ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'][new Date(`${day}T00:00:00Z`).getUTCDay()]
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000)
type DayOffGroup = { key: string; dates: string[]; reason: string | null; label: string }
// Consecutive days off with the same reason read as one leave (e.g. 19–21 ธ.ค., 3 วัน).
function groupDaysOff(days: DayOff[]): DayOffGroup[] {
  const groups: DayOffGroup[] = []
  for (const day of [...days].sort((a, b) => a.date.localeCompare(b.date))) {
    const previous = groups.at(-1)
    if (previous && previous.reason === day.reason && addDays(previous.dates.at(-1)!, 1) === day.date) previous.dates.push(day.date)
    else groups.push({ key: day.id, dates: [day.date], reason: day.reason, label: '' })
  }
  return groups.map(group => ({ ...group, label: group.dates.length > 1 ? `${dayOffLabel(group.dates[0])} – ${dayOffLabel(group.dates.at(-1)!)}` : dayOffLabel(group.dates[0]) }))
}
const CalendarIcon = () => <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
const TrashIcon = () => <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12.5A1.5 1.5 0 0 0 8.5 21h7a1.5 1.5 0 0 0 1.5-1.5L18 7M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7" /></svg>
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
  async function removeDayOff(group: DayOffGroup) {
    const saved = await send<{ removed: string[]; blocked: string[] }>('off', `/admin/resources/${kind}/${resource.id}/days-off/remove`, { dates: group.dates, reason: 'ยกเลิกวันหยุด' })
    setRemoving('')
    if (saved?.removed.length) { setResult(saved.blocked.length ? `${days(saved.blocked)} ยกเลิกวันหยุดไม่ได้` : ''); onChanged(`ยกเลิกวันหยุด ${saved.removed.length} วันแล้ว คนขับทำงานตามเวลาประจำวัน`) }
    else if (saved) setResult(`${group.label} ยกเลิกวันหยุดไม่ได้ กรุณาโหลดข้อมูลล่าสุด`)
  }
  const when = (day: string) => { const n = daysBetween(today, day); return n === 0 ? 'วันนี้' : n === 1 ? 'พรุ่งนี้' : `อีก ${n} วัน` }
  const groups = groupDaysOff(own)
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
      <div className="admin-day-off-header">
        <div><h3 id="day-off-heading">วันหยุด / วันลา{own.length > 0 && <span className="admin-day-off-count">{own.length} วัน</span>}</h3>
          <p className="admin-muted">วันที่กำหนดไว้ ระบบจะไม่มอบหมายงานให้คนขับ (ล่วงหน้าไม่เกิน {HORIZON_DAYS} วัน)</p></div>
        <button type="button" className="admin-day-off-add" disabled={busy} onClick={() => { setError(null); setResult(''); setRemoving(''); setPicking(true) }}><span aria-hidden="true">＋</span>เพิ่มวันหยุด</button>
      </div>
      {result && <p role="status" className="admin-warning">{result}</p>}
      {groups.length ? <ul className="admin-day-off-list" aria-label="วันหยุดที่กำหนดไว้">{groups.map(group => {
        const first = group.dates[0], last = group.dates.at(-1)!, many = group.dates.length > 1
        const sameMonth = first.slice(0, 7) === last.slice(0, 7)
        return <li key={group.key} className={removing === group.key ? 'is-confirming' : ''}>
          <span className="admin-day-off-date" aria-hidden="true">
            <span className="month">{dayPart(first, { month: 'short' })}{many && !sameMonth ? `–${dayPart(last, { month: 'short' })}` : ''}</span>
            <span className="day">{Number(first.slice(8))}{many ? `–${Number(last.slice(8))}` : ''}</span>
            <span className="weekday">{shortWeekday(first)}{many ? `–${shortWeekday(last)}` : ''}</span>
          </span>
          <span className="admin-day-off-info">
            <strong>{group.label}</strong>
            <span className="admin-day-off-meta"><span className="admin-day-off-when">{when(first)}</span>{many && <span>{group.dates.length} วัน</span>}{group.reason && <span>{group.reason}</span>}</span>
            {removing === group.key && <span className="admin-day-off-confirm" role="group" aria-label="ยืนยันการยกเลิกวันหยุด">
              <span>ยกเลิกวันหยุดนี้? คนขับจะกลับมาทำงานตามเวลาประจำวัน</span>
              <span className="admin-day-off-confirm-actions">
                <button type="button" className="admin-day-off-keep" disabled={busy} onClick={() => setRemoving('')}>ไม่ยกเลิก</button>
                <button type="button" className="admin-day-off-remove-confirm" disabled={busy} aria-label={`ยืนยันยกเลิกวันหยุด ${group.label}`} onClick={() => void removeDayOff(group)}>{busy ? 'กำลังยกเลิก…' : 'ยืนยันยกเลิก'}</button>
              </span>
            </span>}
          </span>
          {removing !== group.key && <button type="button" className="admin-day-off-remove" disabled={busy} aria-label={`ยกเลิกวันหยุด ${group.label}`} title="ยกเลิกวันหยุด" onClick={() => setRemoving(group.key)}><TrashIcon /></button>}
        </li>
      })}</ul> : <div className="admin-day-off-empty"><CalendarIcon /><span><strong>ยังไม่มีวันหยุดที่กำหนดไว้</strong><span className="admin-muted">กด “เพิ่มวันหยุด” แล้วแตะวันที่บนปฏิทิน เลือกได้หลายวัน</span></span></div>}
      {message('off')}
    </section>
    {picking && <DayOffPicker today={today} last={last} existing={own.map(day => day.date)} busy={busy} error={error?.part === 'picker' ? error.text : ''} onClose={() => { setPicking(false); setError(null) }} onConfirm={(dates, dayReason) => void addDaysOff(dates, dayReason)} />}
  </BookingModal>
}
