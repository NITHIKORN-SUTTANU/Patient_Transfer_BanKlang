import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { AdminAccount } from '../data/seed'
import type { AdminCatalog, AdminResource } from '../services/adminApi'
import { adminError } from '../services/adminApi'
import { staffRequest } from '../services/staffSession'
import { AdminButton, AdminField, AdminToggle } from './AdminForms'
import { BookingModal } from './BookingUI'
import { TimeField } from './TimeField'

const support = { standard: 'เดินได้', wheelchair: 'รถเข็น', stretcher: 'เปลนอน' }
const typeCapabilities: Record<string, string[]> = { 'ทั่วไป': ['standard'], EMS: ['standard', 'stretcher', 'wheelchair'] }
const vehicleTypes = Object.keys(typeCapabilities)
export function AdminResourceForm({ kind, previous, catalog, accounts, activeTripCount = 0, onGoAccounts, onClose, onSaved }: {
  kind: 'vehicles' | 'drivers'; previous?: AdminResource; catalog: AdminCatalog; accounts: AdminAccount[]; activeTripCount?: number; onGoAccounts?: () => void; onClose: () => void; onSaved: () => void;
}) {
  const [name, setName] = useState(previous?.name ?? '')
  const [plate, setPlate] = useState(previous?.plate ?? '')
  const [vehicleType, setVehicleType] = useState(previous?.vehicleType ?? '')
  const [userId, setUserId] = useState(previous?.accountId ?? '')
  const [phone, setPhone] = useState(previous?.phone ?? '')
  const [sameDriverConfirmed, setSameDriverConfirmed] = useState(false)
  const [active, setActive] = useState(previous?.rosterActive ?? previous?.active ?? true)
  const [capabilities, setCapabilities] = useState(previous?.capabilities ?? ['standard'])
  const [locationId, setLocationId] = useState('')
  const [availableDate, setAvailableDate] = useState('')
  const [availableTime, setAvailableTime] = useState('')
  const [initialConfirmed, setInitialConfirmed] = useState(false)
  const [reason, setReason] = useState('')
  const [confirmation, setConfirmation] = useState(false)
  const [deleteConfirmation, setDeleteConfirmation] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const noun = kind === 'vehicles' ? 'รถ' : 'คนขับ'
  const driverAccounts = accounts.filter(account => account.role === 'Driver')
  const unlinkedDriverAccounts = driverAccounts.filter(account => !catalog.drivers.some(driver => driver.id !== previous?.id && driver.accountId === account.id))
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending.current) return
    if (kind === 'vehicles' && !capabilities.length) { setError('กรุณาเลือกการรองรับอย่างน้อยหนึ่งรายการ'); return }
    if (previous && (previous.rosterActive ?? previous.active) && !active && !confirmation) { setConfirmation(true); return }
    pending.current = true; setBusy(true); setError('')
    try {
      await staffRequest(previous ? `/admin/resources/${kind}/${previous.id}` : `/admin/resources/${kind}`, {
        name, active, reason,
        ...(kind === 'vehicles' ? { plate, vehicleType, capabilities } : { userId, phone }),
        ...(previous ? { expectedRevision: previous.revision } : { locationId, availableAt: `${availableDate}T${availableTime}:00+07:00`, initialPositionConfirmed: initialConfirmed }),
        ...(previous && kind === 'drivers' && userId !== previous.accountId ? { sameDriverConfirmed } : {}),
      })
      onSaved()
    } catch (error) { setError(adminError(error)) }
    finally { pending.current = false; setBusy(false) }
  }
  // FR-044: blocked while it has current or future work; never used → removed; only finished work → hidden, history kept.
  async function remove() {
    if (pending.current || !previous) return
    if (!reason.trim()) { setError('กรุณาระบุเหตุผลในการลบ'); return }
    if (!deleteConfirmation) { setDeleteConfirmation(true); setError(''); return }
    pending.current = true; setBusy(true); setError('')
    try {
      await staffRequest(`/admin/resources/${kind}/${previous.id}/delete`, { expectedRevision: previous.revision, reason })
      onSaved()
    } catch (error) { setError(adminError(error)); setDeleteConfirmation(false) }
    finally { pending.current = false; setBusy(false) }
  }
  return <BookingModal title={`${previous ? 'แก้ไข' : 'เพิ่ม'}${noun}`} className="admin-modal admin-editor-modal" onClose={() => { if (!pending.current) onClose() }}>
    <form className="admin-form" onSubmit={event => void submit(event)} aria-busy={busy}>
      <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        {kind === 'vehicles' && <AdminField label="ชื่อรถ"><input required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></AdminField>}
        {kind === 'vehicles' ? <>
          <AdminField label="ทะเบียนรถ"><input required maxLength={120} value={plate} onChange={event => setPlate(event.target.value)} /></AdminField>
          <AdminField label="ประเภทรถ"><select required value={vehicleType} onChange={event => { setVehicleType(event.target.value); const locked = typeCapabilities[event.target.value]; if (locked) setCapabilities(locked) }}><option value="">เลือกประเภทรถ</option>{(vehicleType && !vehicleTypes.includes(vehicleType) ? [vehicleType, ...vehicleTypes] : vehicleTypes).map(type => <option key={type} value={type}>{type}</option>)}</select></AdminField>
        </> : <>
          <AdminField label="บัญชีผู้ใช้งาน Role: Driver"><select required value={userId} onChange={event => { setUserId(event.target.value); setSameDriverConfirmed(false); const account = accounts.find(account => account.id === event.target.value); if (account) setName(account.name) }}><option value="">เลือกบัญชีคนขับ</option>{driverAccounts.map(account => { const alreadyLinked = catalog.drivers.some(driver => driver.id !== previous?.id && driver.accountId === account.id); return <option key={account.id} value={account.id} disabled={alreadyLinked}>{account.name} · {account.username}{!account.active ? ' (ระงับ)' : ''}{alreadyLinked ? ' (ผูกข้อมูลคนขับแล้ว)' : ''}</option> })}</select></AdminField>
          <p className="admin-field-hint">ต้องสร้างบัญชีผู้ใช้งานสิทธิ์ <strong>พนักงานขับรถ</strong> ในหน้า <strong>ผู้ใช้งานและสิทธิ์</strong> ก่อน จึงจะเลือกผูกเป็นโปรไฟล์คนขับใหม่ได้ (บัญชีที่แสดง "(ผูกข้อมูลคนขับแล้ว)" ถูกใช้งานโดยคนขับรายอื่นแล้ว)</p>
          {!previous && unlinkedDriverAccounts.length === 0 && (
            <div className="admin-empty-driver-callout" role="status">
              <p>ขณะนี้ไม่มีบัญชีพนักงานขับรถที่ว่างสำหรับผูกข้อมูลคนขับใหม่</p>
              {onGoAccounts && <AdminButton secondary onClick={onGoAccounts}>ไปสร้างบัญชีพนักงานขับรถ →</AdminButton>}
            </div>
          )}
          <AdminField label="ชื่อ–นามสกุลคนขับ"><input required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></AdminField>
          <AdminField label="เบอร์ติดต่อ"><input required type="tel" value={phone} onChange={event => setPhone(event.target.value)} /></AdminField>
          {previous && userId !== previous.accountId && <label className="booking-checkbox"><input type="checkbox" required checked={sameDriverConfirmed} onChange={event => setSameDriverConfirmed(event.target.checked)} />ยืนยันว่าเป็นคนขับรายเดิม เปลี่ยนเฉพาะบัญชีเข้าสู่ระบบ</label>}
        </>}
        {kind === 'vehicles' && <div role="group" aria-labelledby="vehicle-support-label" className="admin-check-group"><span id="vehicle-support-label" className="admin-group-label">การรองรับผู้ป่วย</span>{vehicleType && !typeCapabilities[vehicleType]
          ? Object.entries(support).map(([code, label]) => <label className="booking-checkbox" key={code}><input type="checkbox" checked={capabilities.includes(code)} onChange={event => setCapabilities(current => event.target.checked ? [...current, code] : current.filter(value => value !== code))} />{label}</label>)
          : vehicleType
            ? <ul className="admin-support-list">{Object.entries(support).map(([code, label]) => { const yes = typeCapabilities[vehicleType].includes(code); return <li key={code} className={yes ? 'is-supported' : 'is-unsupported'} aria-label={`${label} ${yes ? 'รองรับ' : 'ไม่รองรับ'}`}><span aria-hidden="true">{yes ? '✓' : '✕'}</span>{label}</li> })}</ul>
            : <p className="admin-muted">เลือกประเภทรถเพื่อกำหนดการรองรับผู้ป่วย</p>}</div>}
        <AdminToggle label={kind === 'vehicles' ? 'สถานะรถ' : 'สถานะคนขับ'} checked={active} onChange={value => { setActive(value); setConfirmation(false) }} />
        {!previous ? <>
          <AdminField label="ตำแหน่งเริ่มต้นที่ตรวจสอบแล้ว"><select required value={locationId} onChange={event => setLocationId(event.target.value)}><option value="">เลือกศูนย์รถหรือโรงพยาบาล</option>{catalog.locations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}</select></AdminField>
          <div className="admin-form-grid"><AdminField label="พร้อมตั้งแต่วันที่"><input required type="date" value={availableDate} onChange={event => setAvailableDate(event.target.value)} /></AdminField><TimeField label="พร้อมตั้งแต่เวลา (เวลาไทย)" required value={availableTime} onChange={setAvailableTime} /></div>
          <label className="booking-checkbox"><input type="checkbox" required checked={initialConfirmed} onChange={event => setInitialConfirmed(event.target.checked)} />ตรวจสอบตำแหน่งและความพร้อมเริ่มต้นจริงแล้ว</label>
          {kind === 'drivers' && <p className="admin-muted">เพิ่มช่วงเวลาปฏิบัติงานหลังบันทึก ก่อนนำไปมอบหมายงาน</p>}
        </> : <p className="admin-muted">ตำแหน่งและสถานะรอยืนยันความพร้อมยังคงเดิม เจ้าหน้าที่จัดรถเป็นผู้ยืนยันความพร้อมเดินรถ</p>}
        <AdminField label="เหตุผลในการเปลี่ยนแปลง"><input required maxLength={1000} value={reason} onChange={event => { setReason(event.target.value); setDeleteConfirmation(false) }} /></AdminField>
        {previous && !active && activeTripCount > 0 && <p role="status" className="admin-warning">พบงานมอบหมายที่ยังไม่เสร็จสิ้น {activeTripCount} งาน — กรุณาตรวจสอบและย้ายคิวก่อนปิดใช้งาน</p>}
        {confirmation && <p className="admin-warning">กดบันทึกอีกครั้งเพื่อยืนยันการปิดใช้งาน งานที่ยังไม่เสร็จต้องได้รับการจัดการก่อน</p>}
        {deleteConfirmation && <p className="admin-warning">{previous?.used ? `กดลบอีกครั้งเพื่อยืนยัน ${noun}นี้จะหายจากรายการ ประวัติงานที่เสร็จแล้วยังคงอยู่` : `กดลบอีกครั้งเพื่อยืนยัน ข้อมูล${noun}นี้จะถูกลบออกจากระบบ (ยังเก็บไว้ในบันทึกกิจกรรม)`} ถ้าต้องการแก้{kind === 'vehicles' ? 'ชื่อหรือทะเบียน' : 'ชื่อหรือเบอร์'} ให้แก้ไขแทนการลบ</p>}
        {previous?.busy && <p className="admin-muted">{noun}นี้มีงานที่ยังไม่เสร็จหรืองานล่วงหน้า จึงยังลบไม่ได้ ให้ย้ายงานก่อน</p>}
        {error && <p role="alert" className="admin-error">{error}</p>}
        <div className="admin-form-actions"><AdminButton secondary onClick={onClose}>ยกเลิก</AdminButton><AdminButton type="submit">{busy ? 'กำลังบันทึก…' : 'บันทึก'}</AdminButton></div>
        {previous && previous.busy === false && <button type="button" className="admin-delete-link" onClick={() => void remove()}>{deleteConfirmation ? `ยืนยันลบ${noun}` : `ลบ${noun}`}</button>}
      </fieldset>
    </form>
  </BookingModal>
}
