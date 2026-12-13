import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { AdminResource, AvailabilityWindow } from '../services/adminApi'
import { adminError } from '../services/adminApi'
import { staffRequest } from '../services/staffSession'
import { AdminButton, AdminField } from './AdminForms'
import { BookingModal } from './BookingUI'

const thaiInput = (value: string) => new Date(Date.parse(value) + 7 * 3600000).toISOString().slice(0, 16)
const thaiDate = (offsetDays = 0) => new Date(Date.now() + 7 * 3600000 + offsetDays * 86400000).toISOString().slice(0, 10)
const MAX_DAILY_DAYS = 366
export function AdminAvailability({ kind, resource, windows, onClose, onSaved }: {
  kind: 'vehicles' | 'drivers'; resource: AdminResource; windows: AvailabilityWindow[]; onClose: () => void; onSaved: () => void;
}) {
  const [selected, setSelected] = useState<AvailabilityWindow | null>(null)
  const [startsAt, setStartsAt] = useState('')
  const [endsAt, setEndsAt] = useState('')
  const [openedAt] = useState(() => Date.now())
  const [daily, setDaily] = useState(true)
  const [fromDate, setFromDate] = useState(() => thaiDate())
  const [toDate, setToDate] = useState(() => thaiDate(MAX_DAILY_DAYS - 1))
  const [startTime, setStartTime] = useState('')
  const [endTime, setEndTime] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  // Past windows stay on record but are not offered for editing, so daily windows do not flood the list.
  const own = windows.filter(window => (kind === 'vehicles' ? window.vehicleId === resource.id : window.driverId === resource.id) && Date.parse(window.endsAt) > openedAt)
  const dailyMode = daily && !selected
  async function write(retire = false) {
    if (pending.current) return
    if (!reason.trim()) { setError('กรุณาระบุเหตุผลในการเปลี่ยนแปลง'); return }
    if (dailyMode && !retire) {
      const days = (Date.parse(toDate) - Date.parse(fromDate)) / 86400000 + 1
      if (!(days >= 1 && days <= MAX_DAILY_DAYS)) { setError('วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่ม และกำหนดได้ไม่เกิน 366 วันต่อครั้ง'); return }
      if (!(endTime > startTime)) { setError('เวลาเลิกงานต้องหลังเวลาเริ่มงานในวันเดียวกัน'); return }
    }
    pending.current = true; setBusy(true); setError('')
    try {
      if (dailyMode && !retire) await staffRequest(`/admin/resources/${kind}/${resource.id}/windows/daily`, {
        expectedResourceRevision: resource.revision, fromDate, toDate, startTime, endTime, reason,
      })
      else await staffRequest(selected ? `/admin/availability/${selected.id}${retire ? '/retire' : ''}` : `/admin/resources/${kind}/${resource.id}/windows`, {
        expectedResourceRevision: resource.revision, ...(selected ? { expectedRevision: selected.revision } : {}), reason,
        ...(!retire ? { startsAt: `${startsAt}:00+07:00`, endsAt: `${endsAt}:00+07:00` } : {}),
      })
      onSaved()
    } catch (error) { setError(adminError(error)) }
    finally { pending.current = false; setBusy(false) }
  }
  function submit(event: FormEvent) { event.preventDefault(); void write() }
  return <BookingModal title="ช่วงเวลาปฏิบัติงาน" className="admin-modal admin-editor-modal" onClose={() => { if (!pending.current) onClose() }}>
    <p>{resource.name}</p><p className="admin-muted">เวลาไทย ช่วงเวลาต้องครอบคลุมการเดินทางจนพร้อมใช้งานครั้งถัดไป การปิดช่วงเวลาจะเก็บประวัติไว้</p>
    <form className="admin-form" onSubmit={submit} aria-busy={busy}>
      <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <AdminField label="ช่วงเวลาที่บันทึกไว้"><select value={selected?.id ?? ''} onChange={event => { const window = own.find(window => window.id === event.target.value) ?? null; setSelected(window); setStartsAt(window ? thaiInput(window.startsAt) : ''); setEndsAt(window ? thaiInput(window.endsAt) : ''); setError('') }}><option value="">เพิ่มช่วงเวลาใหม่</option>{own.map(window => <option key={window.id} value={window.id}>{thaiInput(window.startsAt).replace('T', ' ')} – {thaiInput(window.endsAt).replace('T', ' ')}</option>)}</select></AdminField>
        {!selected && <AdminField label="รูปแบบช่วงเวลา"><select value={daily ? 'daily' : 'single'} onChange={event => { setDaily(event.target.value === 'daily'); setError('') }}><option value="daily">เวลาทำงานประจำวัน (ทุกวันในช่วงวันที่)</option><option value="single">ช่วงเวลาเดียว</option></select></AdminField>}
        {dailyMode ? <>
          <AdminField label="ตั้งแต่วันที่"><input type="date" required value={fromDate} onChange={event => setFromDate(event.target.value)} /></AdminField>
          <AdminField label="ถึงวันที่"><input type="date" required value={toDate} onChange={event => setToDate(event.target.value)} /></AdminField>
          <AdminField label="เวลาเริ่มงาน (เวลาไทย)"><input type="time" required value={startTime} onChange={event => setStartTime(event.target.value)} /></AdminField>
          <AdminField label="เวลาเลิกงาน (เวลาไทย)"><input type="time" required value={endTime} onChange={event => setEndTime(event.target.value)} /></AdminField>
          <p className="admin-muted">ระบบจะสร้างช่วงเวลาแยกทีละวัน (ไม่เกิน 366 วันต่อครั้ง) วันที่มีช่วงเวลาครอบคลุมอยู่แล้วจะข้ามไป หากคนขับหยุดงานวันใด ให้เลือกช่วงเวลาของวันนั้นแล้วกดปิดช่วงเวลานี้</p>
        </> : <>
          <AdminField label="เริ่มช่วงเวลา (เวลาไทย)"><input type="datetime-local" required value={startsAt} onChange={event => setStartsAt(event.target.value)} /></AdminField>
          <AdminField label="สิ้นสุดช่วงเวลา (เวลาไทย)"><input type="datetime-local" required value={endsAt} onChange={event => setEndsAt(event.target.value)} /></AdminField>
        </>}
        <AdminField label="เหตุผลในการเปลี่ยนแปลง"><input required maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} /></AdminField>
        {error && <p role="alert" className="admin-error">{error}</p>}
        <div className="admin-form-actions"><AdminButton secondary onClick={onClose}>ยกเลิก</AdminButton><AdminButton type="submit">{busy ? 'กำลังบันทึก…' : 'บันทึกช่วงเวลา'}</AdminButton></div>
        {selected && <AdminButton secondary danger onClick={() => void write(true)}>ปิดช่วงเวลานี้</AdminButton>}
      </fieldset>
    </form>
  </BookingModal>
}
