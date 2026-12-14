import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { AdminResource, AvailabilityWindow } from '../services/adminApi'
import { adminError } from '../services/adminApi'
import { staffRequest } from '../services/staffSession'
import { AdminButton, AdminField } from './AdminForms'
import { BookingModal } from './BookingUI'

const thai = (value: string) => new Date(Date.parse(value) + 7 * 3600000).toISOString()
const thaiDay = (value: string) => thai(value).slice(0, 10)
const thaiTime = (value: string) => thai(value).slice(11, 16)
const section = { border: 0, padding: 0, margin: 0, minWidth: 0 }
const heading = { fontWeight: 700, padding: 0, marginBottom: 8 }

// FR-055: drivers have standing daily hours (top part). A single day can be adjusted,
// closed for leave or opened again by date (bottom part); there is no free date range.
export function AdminAvailability({ kind, resource, windows, onClose, onSaved }: {
  kind: 'vehicles' | 'drivers'; resource: AdminResource; windows: AvailabilityWindow[]; onClose: () => void; onSaved: () => void;
}) {
  const [openedAt] = useState(() => Date.now())
  const [startTime, setStartTime] = useState(resource.dailyStartTime ?? '')
  const [endTime, setEndTime] = useState(resource.dailyEndTime ?? '')
  const [reason, setReason] = useState('')
  const [day, setDay] = useState('')
  const [dayStart, setDayStart] = useState('')
  const [dayEnd, setDayEnd] = useState('')
  const [dayReason, setDayReason] = useState('')
  const [error, setError] = useState<{ part: 'daily' | 'day'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const own = windows.filter(window => (kind === 'vehicles' ? window.vehicleId === resource.id : window.driverId === resource.id) && Date.parse(window.endsAt) > openedAt)
  const standing = resource.dailyStartTime && resource.dailyEndTime ? `${resource.dailyStartTime}–${resource.dailyEndTime} น.` : ''
  const today = thaiDay(new Date(openedAt).toISOString())
  const dayWindow = day ? own.find(window => (window.dailyOn ?? thaiDay(window.startsAt)) === day) ?? null : null
  function chooseDay(value: string) {
    setDay(value); setError(null)
    const window = own.find(window => (window.dailyOn ?? thaiDay(window.startsAt)) === value)
    setDayStart(window ? thaiTime(window.startsAt) : resource.dailyStartTime ?? '')
    setDayEnd(window ? thaiTime(window.endsAt) : resource.dailyEndTime ?? '')
  }
  async function send(part: 'daily' | 'day', path: string, body: Record<string, unknown>) {
    if (pending.current) return
    pending.current = true; setBusy(true); setError(null)
    try { await staffRequest(path, { expectedResourceRevision: resource.revision, ...body }); onSaved() }
    catch (error) { setError({ part, text: adminError(error) }) }
    finally { pending.current = false; setBusy(false) }
  }
  function saveDaily(clear = false) {
    if (!reason.trim()) { setError({ part: 'daily', text: 'กรุณาระบุเหตุผลในการเปลี่ยนแปลง' }); return }
    if (!clear && !(endTime > startTime)) { setError({ part: 'daily', text: 'เวลาเลิกงานต้องหลังเวลาเริ่มงานในวันเดียวกัน' }); return }
    void send('daily', `/admin/resources/${kind}/${resource.id}/daily-hours`, { reason, ...(clear ? { clear: true } : { startTime, endTime }) })
  }
  function saveDay(close = false) {
    if (!dayReason.trim()) { setError({ part: 'day', text: 'กรุณาระบุเหตุผลของวันนี้' }); return }
    if (!close && !(dayEnd > dayStart)) { setError({ part: 'day', text: 'เวลาเลิกงานต้องหลังเวลาเริ่มงานในวันเดียวกัน' }); return }
    const times = { startsAt: `${day}T${dayStart}:00+07:00`, endsAt: `${day}T${dayEnd}:00+07:00` }
    if (dayWindow) void send('day', `/admin/availability/${dayWindow.id}${close ? '/retire' : ''}`, { expectedRevision: dayWindow.revision, reason: dayReason, ...(close ? {} : times) })
    else void send('day', `/admin/resources/${kind}/${resource.id}/windows`, { reason: dayReason, ...times })
  }
  const message = (part: 'daily' | 'day') => error?.part === part && <p role="alert" className="admin-error">{error.text}</p>
  return <BookingModal title="ช่วงเวลาปฏิบัติงาน" className="admin-modal admin-editor-modal" onClose={() => { if (!pending.current) onClose() }}>
    <p>{resource.name}</p><p className="admin-muted">เวลาไทย ช่วงเวลาต้องครอบคลุมการเดินทางจนพร้อมใช้งานครั้งถัดไป การปิดช่วงเวลาจะเก็บประวัติไว้</p>
    <form className="admin-form" aria-busy={busy} onSubmit={(event: FormEvent) => { event.preventDefault(); saveDaily() }}>
      <fieldset disabled={busy} style={section}>
        <legend style={heading}>เวลาทำงานประจำวัน (ทุกวัน)</legend>
        <p className="admin-muted">{standing ? `เวลาทำงานประจำวันปัจจุบัน ${standing}` : 'ยังไม่ได้กำหนดเวลาทำงานประจำวัน'}</p>
        <AdminField label="เวลาเริ่มงาน (เวลาไทย)"><input type="time" required value={startTime} onChange={event => setStartTime(event.target.value)} /></AdminField>
        <AdminField label="เวลาเลิกงาน (เวลาไทย)"><input type="time" required value={endTime} onChange={event => setEndTime(event.target.value)} /></AdminField>
        <p className="admin-muted">ใช้ทุกวันโดยไม่มีวันสิ้นสุด ระบบสร้างเวลาของแต่ละวันล่วงหน้าให้เอง การเปลี่ยนเวลามีผลกับวันที่ยังไม่เริ่มงาน</p>
        <AdminField label="เหตุผลในการเปลี่ยนแปลง"><input maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} /></AdminField>
        {message('daily')}
        <div className="admin-form-actions"><AdminButton secondary onClick={onClose}>ยกเลิก</AdminButton><AdminButton type="submit">{busy ? 'กำลังบันทึก…' : 'บันทึกเวลาประจำวัน'}</AdminButton></div>
        {standing && <AdminButton secondary danger onClick={() => saveDaily(true)}>ยกเลิกเวลาทำงานประจำวัน</AdminButton>}
      </fieldset>
    </form>
    <form className="admin-form" aria-busy={busy} onSubmit={(event: FormEvent) => { event.preventDefault(); saveDay() }} style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid #e5e7eb' }}>
      <fieldset disabled={busy} style={section}>
        <legend style={heading}>วันลา / ปรับเวลารายวัน</legend>
        <AdminField label="วันที่"><input type="date" min={today} value={day} onChange={event => chooseDay(event.target.value)} /></AdminField>
        {day && <>
          <p className="admin-muted">{dayWindow ? `วันนั้นทำงาน ${thaiTime(dayWindow.startsAt)}–${thaiTime(dayWindow.endsAt)} น.` : 'วันนั้นไม่มีเวลาทำงาน (ปิดหรือลาแล้ว หรือยังไม่ได้กำหนด)'}</p>
          <AdminField label="เวลาเริ่มงานของวันนี้"><input type="time" required value={dayStart} onChange={event => setDayStart(event.target.value)} /></AdminField>
          <AdminField label="เวลาเลิกงานของวันนี้"><input type="time" required value={dayEnd} onChange={event => setDayEnd(event.target.value)} /></AdminField>
          <AdminField label="เหตุผลของวันนี้"><input maxLength={1000} value={dayReason} onChange={event => setDayReason(event.target.value)} /></AdminField>
          {message('day')}
          <div className="admin-form-actions">
            {dayWindow && <AdminButton secondary danger onClick={() => saveDay(true)}>ปิดวันนี้ (ลา)</AdminButton>}
            <AdminButton type="submit">{dayWindow ? 'บันทึกเวลาวันนี้' : 'เปิดวันนี้ให้ทำงาน'}</AdminButton>
          </div>
        </>}
      </fieldset>
    </form>
  </BookingModal>
}
