import { Busy } from './Loading'
import { useRef, useState } from 'react'
import type { Catalog, ResourceHold } from '../services/dispatcherApi'
import { combinedStatusLabels, readyError } from '../services/dispatcherApi'
import { staffRequest } from '../services/staffSession'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import { DispatchButton, DispatchModal } from './DispatcherUI'

// FR-019/FR-020 (revised 17 December 2026): one press confirms that the held vehicle and driver
// of a trip are back at the depot and ready. No position or typed reason; the message written when
// the problem was reported is shown so the dispatcher knows what happened.
const eventLabels: Record<string, string> = {
  REPORT_INCIDENT: 'เหตุขัดข้อง', FAILED_PICKUP: 'รับผู้ป่วยไม่สำเร็จ', CANCEL: 'ยกเลิกงาน', ABORT: 'ยุติการเดินทาง', CONFIRM_HANDOVER: 'ส่งถึงปลายทางแล้ว',
}
const roleLabels: Record<string, string> = { driver: 'คนขับ', dispatcher: 'เจ้าหน้าที่จัดรถ', citizen: 'ผู้จอง', admin: 'ผู้ดูแลระบบ' }

function holdNames(hold: ResourceHold, catalog: Catalog) {
  const vehicles = hold.vehicleIds.map(id => catalog.vehicles.find(v => v.id === id)).map((v, index) => v ? `รถ ${v.name} (${v.plate})` : `รถ ${hold.vehicleIds[index].slice(0, 8)}`)
  const drivers = hold.driverIds.map(id => catalog.drivers.find(d => d.id === id)).map((d, index) => d ? `คนขับ ${d.name}` : `คนขับ ${hold.driverIds[index].slice(0, 8)}`)
  return [...vehicles, ...drivers]
}

export function HoldEvent({ hold }: { hold: ResourceHold }) {
  const event = hold.event
  if (!event) return null
  return <p className="dispatch-hold-event">
    <strong>{eventLabels[event.command] ?? event.command}{event.reason ? ':' : ''}</strong>{event.reason ? ` “${event.reason}”` : ''}
    <small> — {roleLabels[event.role] ?? event.role} {event.name} · {dispatchDate(event.at)} {dispatchTime(event.at)} น.</small>
  </p>
}

export function ResourceReadyDialog({ hold, catalog, onClose, onSaved }: { hold: ResourceHold; catalog: Catalog; onClose: () => void; onSaved: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const names = holdNames(hold, catalog)
  async function confirm() {
    if (pending.current) return
    pending.current = true; setBusy(true); setError('')
    try {
      await staffRequest('/resources/ready', { resources: [...hold.vehicleIds.map(id => ({ kind: 'vehicles', id })), ...hold.driverIds.map(id => ({ kind: 'drivers', id }))] })
      onSaved()
    } catch (failure) { setError(readyError(failure)) }
    finally { pending.current = false; setBusy(false) }
  }
  const vehicles = hold.vehicleIds.map(id => catalog.vehicles.find(v => v.id === id)).filter(Boolean).map(v => `${v!.name} (${v!.plate})`)
  const drivers = hold.driverIds.map(id => catalog.drivers.find(d => d.id === id)?.name).filter(Boolean)
  const event = hold.event
  return <DispatchModal title="ยืนยันพร้อมรับงาน" kind="dispatch-release-modal" onClose={() => { if (!pending.current) onClose() }}
    footer={<div className="dispatch-dialog-actions">
      <DispatchButton secondary disabled={busy} onClick={onClose}>ยกเลิก</DispatchButton>
      <DispatchButton disabled={busy} onClick={() => void confirm()}>{busy ? <Busy>กำลังบันทึก…</Busy> : 'ยืนยันพร้อมรับงาน'}</DispatchButton>
    </div>}>
    <div className="dispatch-ready-body">
    <p className="dispatch-ready-question">{names.length > 1 ? 'รถและคนขับต่อไปนี้พร้อมรับงานต่อ?' : `${names[0]} พร้อมรับงานต่อ?`}</p>
    <dl className="dispatch-ready-facts">
      {vehicles.length > 0 && <div><dt>รถ</dt><dd>{vehicles.join(', ')}</dd></div>}
      {drivers.length > 0 && <div><dt>คนขับ</dt><dd>{drivers.join(', ')}</dd></div>}
      {hold.reference && <div><dt>งาน</dt><dd>{hold.reference}{hold.status ? <small>{combinedStatusLabels[hold.status] ?? hold.status}</small> : null}</dd></div>}
    </dl>
    {event && <div className={`dispatch-ready-event ${event.command === 'CONFIRM_HANDOVER' ? 'is-done' : ''}`}>
      <strong>{eventLabels[event.command] ?? event.command}</strong>
      {event.reason && <p>“{event.reason}”</p>}
      <small>{roleLabels[event.role] ?? event.role} {event.name} · {dispatchDate(event.at)} {dispatchTime(event.at)} น.</small>
    </div>}
    <p className="dispatch-ready-note">ยืนยันเมื่อรถและคนขับกลับถึงศูนย์รถแล้ว ระบบจะวางแผนงานถัดไปโดยเริ่มจากศูนย์รถ</p>
    {error && <p role="alert" className="dispatch-alert">{error}</p>}
    </div>
  </DispatchModal>
}

// Tracking page: every trip that still holds a vehicle or driver, each with its own button.
export function HeldTrips({ catalog, onOpen }: { catalog: Catalog; onOpen: (hold: ResourceHold) => void }) {
  const holds = catalog.holds ?? []
  if (!holds.length) return null
  return <section className="dispatch-panel dispatch-held" aria-labelledby="held-trips-heading">
    <h2 id="held-trips-heading">รอยืนยันความพร้อม</h2>
    <ul className="dispatch-held-list">{holds.map(hold => <li key={hold.bookingId ?? hold.since}>
      <div><strong>{holdNames(hold, catalog).join(' · ')}</strong>{hold.reference && <small> งาน {hold.reference}</small>}<HoldEvent hold={hold} /></div>
      <DispatchButton onClick={() => onOpen(hold)}>ยืนยันพร้อมรับงาน</DispatchButton>
    </li>)}</ul>
  </section>
}
