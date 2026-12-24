import { Busy } from './Loading'
import { FieldNeed } from './BookingUI'
import { useRef, useState } from 'react'
import type { ApiBooking, Catalog, ResourceHold } from '../services/dispatcherApi'
import { HoldEvent } from './ResourceReady'
import { dispatcherError } from '../services/dispatcherApi'
import { staffRequest } from '../services/staffSession'
import { DispatchButton } from './DispatcherUI'
import { DateField } from './DatePicker'
import { TimeField } from './TimeField'
import { ApiDispatchAssignment } from './ApiDispatchAssignment'
import { DestinationRevisionForm } from './DestinationRevisionForm'
import { DestinationRevisionSummary } from './DestinationRevisionSummary'
import { dispatchDate, dispatchTime } from '../services/dispatch'

export function DispatcherOperations({ booking, catalog, bookings, onSaved, onBusyChange, onReady }: { booking: ApiBooking; catalog: Catalog; bookings: ApiBooking[]; onSaved: () => void; onReady?: (hold: ResourceHold) => void; onBusyChange: (busy: boolean) => void }) {
  const [action, setAction] = useState('')
  const [reason, setReason] = useState('')
  const [endedDate, setEndedDate] = useState('')
  const [endedTime, setEndedTime] = useState('')
  const [location, setLocation] = useState('')
  const [disposition, setDisposition] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const active = ['ASSIGNED', 'PICKING_UP', 'PICKED_UP', 'IN_TRANSIT'].includes(booking.status)
  const correction = booking.status === 'PICKING_UP' ? 'ASSIGNED' : booking.status === 'IN_TRANSIT' ? 'PICKED_UP' : ''
  // FR-062: a booking nobody has collected yet can still be cancelled for a stated reason.
  const waiting = ['APPROVED', 'SCHEDULED'].includes(booking.status)
  const cancellable = waiting || ['ASSIGNED', 'PICKING_UP'].includes(booking.status)
  const actions = [
    ...(['PICKED_UP','IN_TRANSIT'].includes(booking.status)&&booking.direction!=='TO_HOME'?[{value:'destination',label:'เปลี่ยนโรงพยาบาลหลังรับผู้ป่วย'}]:[]),
    ...(['ASSIGNED', 'PICKING_UP'].includes(booking.status) ? [{ value: 'modify', label: 'เปลี่ยนรถ คนขับ หรือตารางก่อนรับผู้ป่วย' }] : []),
    ...(cancellable ? [{ value: 'CANCEL', label: 'ยกเลิกการจอง' }] : []),
    ...(active && !booking.incidentOpen ? [{ value: 'REPORT_INCIDENT', label: 'รายงานเหตุขัดข้อง' }] : []),
    ...(active && booking.incidentOpen ? [{ value: 'RESOLVE_INCIDENT', label: 'ยืนยันคลี่คลายเหตุขัดข้องและพร้อมเดินทางต่อ' }] : []),
    ...(['PICKED_UP', 'IN_TRANSIT'].includes(booking.status) ? [{ value: 'ABORT', label: booking.direction === 'TO_HOME' ? 'ยุติการเดินทางโดยไม่ส่งถึงบ้าน' : 'ยุติการเดินทางโดยไม่ส่งถึงโรงพยาบาล' }] : []),
    ...(correction && !booking.incidentOpen ? [{ value: 'CORRECT_MILESTONE', label: 'แก้สถานะที่บันทึกผิดกลับหนึ่งขั้น' }] : []),
  ]
  async function submit() {
    if (pending.current || !reason.trim() || !confirmed || !actions.some(item => item.value === action)) return
    pending.current = true; setBusy(true); onBusyChange(true); setError('')
    try {
      const command = { type: action, reason: reason.trim(),
        ...(action === 'CORRECT_MILESTONE' ? { target: correction, physicalStateConfirmed: confirmed } : {}),
        ...(action === 'ABORT' ? { endedAt: new Date(`${endedDate}T${endedTime}:00+07:00`).toISOString(), location: location.trim(), disposition: disposition.trim() } : {}),
      }
      await staffRequest(`/bookings/${encodeURIComponent(booking.id)}/commands`, { eventId: crypto.randomUUID(), expectedRevision: booking.revision, expectedExecutionVersion: booking.executionVersion, command })
      onSaved()
    } catch (error) { setError(dispatcherError(error)) }
    finally { pending.current = false; setBusy(false); onBusyChange(false) }
  }
  const hold = catalog.holds?.find(item => item.bookingId === booking.id)
  if (!actions.length) return booking.resourceHold ? <section className="dispatch-detail-section"><h3>รอยืนยันความพร้อม</h3>
    <p className="dispatch-alert">งานจบแล้ว รถและคนขับยังไม่รับงานใหม่จนกว่าจะยืนยันว่ากลับถึงศูนย์รถและพร้อมแล้ว</p>
    {hold && <HoldEvent hold={hold} />}
    {hold && onReady && <DispatchButton onClick={() => onReady(hold)}>ยืนยันพร้อมรับงาน</DispatchButton>}</section> : null
  return <section className="dispatch-detail-section"><h3>ดำเนินการโดยเจ้าหน้าที่จัดรถ</h3><DestinationRevisionSummary revision={booking.destinationRevision} />
    {!!booking.destinationHistory?.length && <details><summary>ประวัติการเปลี่ยนโรงพยาบาล</summary>{booking.destinationHistory.map(leg=><p key={leg.version}>ครั้งที่ {leg.version} · {leg.hospitalName} · คาดถึง {dispatchDate(leg.arrivalAt)} {dispatchTime(leg.arrivalAt)} น. · {leg.reason}</p>)}</details>}
    {waiting ? !action && <DispatchButton secondary danger onClick={() => setAction('CANCEL')}>ยกเลิกการจอง</DispatchButton> : <label className="booking-field">การดำเนินการ<select disabled={busy} value={action} onChange={event => { setAction(event.target.value); setConfirmed(false); setError('') }}><option value="">เลือกการดำเนินการ</option>{actions.map(item => <option value={item.value} key={item.value}>{item.label}</option>)}</select></label>}
    {action === 'destination' ? <DestinationRevisionForm key={booking.revision} booking={booking} catalog={catalog} onSaved={onSaved} onBusyChange={onBusyChange} /> : action === 'modify' ? <ApiDispatchAssignment key={booking.revision} booking={booking} catalog={catalog} bookings={bookings} reload={onSaved} onAssigned={onSaved} onBusyChange={onBusyChange} /> : action && <form onSubmit={event => { event.preventDefault(); void submit() }}>
      <fieldset disabled={busy}><label className="booking-field">เหตุผล<FieldNeed /><textarea required maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} /></label>
      {action === 'ABORT' && <><p className="dispatch-alert">ผลลัพธ์นี้คือ ABORTED ไม่ใช่ส่ง{booking.direction === 'TO_HOME' ? 'ถึงบ้าน' : 'ถึงโรงพยาบาล'} และยังไม่ปล่อยความพร้อมรถหรือคนขับ</p><div className="dispatch-ended-at"><DateField label="วันที่จบการเดินทางจริง" required value={endedDate} onChange={setEndedDate} /><TimeField variant="booking" label="เวลาจบการเดินทางจริง (เวลาไทย)" required value={endedTime} onChange={setEndedTime} /></div><label className="booking-field">สถานที่จบการเดินทาง<input required maxLength={1000} value={location} onChange={event => setLocation(event.target.value)} /></label><label className="booking-field">การส่งมอบผู้ป่วยหรือแผนรับช่วงต่อ<textarea required maxLength={1000} value={disposition} onChange={event => setDisposition(event.target.value)} /></label></>}
      {action === 'CANCEL' && <p className="dispatch-alert">ยกเลิกแล้วย้อนกลับไม่ได้ ผู้จองจะได้รับแจ้งทาง LINE และเห็นเหตุผลนี้ในหน้าสถานะ{booking.driverId ? ' ระบบไม่ส่งข้อความให้คนขับ กรุณาโทรแจ้งคนขับ' : ''}{booking.startedAt ? ' คนขับเริ่มงานแล้ว ต้องยืนยันความพร้อมของรถและคนขับก่อนรับงานใหม่' : ''}</p>}
      {action === 'CORRECT_MILESTONE' && <p>แก้เฉพาะสถานะที่บันทึกผิดหนึ่งขั้น ไม่ย้อนการรับผู้ป่วยจริง และไม่ลบประวัติเดิม</p>}
      <label className="booking-checkbox"><input required type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /><span>ตรวจสอบสถานการณ์จริงและยืนยันการดำเนินการนี้แล้ว</span></label></fieldset>
      {error && <p role="alert" className="dispatch-alert">{error}</p>}<div className="dispatch-dialog-actions"><DispatchButton danger={action === 'CANCEL'} type="submit" disabled={busy || !reason.trim() || !confirmed}>{busy ? <Busy>กำลังบันทึก…</Busy> : action === 'CANCEL' ? 'ยืนยันยกเลิกการจอง' : 'ยืนยันการดำเนินการ'}</DispatchButton>
      {waiting && <DispatchButton secondary disabled={busy} onClick={() => { setAction(''); setReason(''); setConfirmed(false); setError('') }}>ไม่ยกเลิก</DispatchButton>}</div>
    </form>}
  </section>
}

