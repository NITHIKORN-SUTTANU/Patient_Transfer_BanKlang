import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { AdminAccount } from '../data/seed'
import { accountRoleLabels } from '../data/actors'
import { AdminButton, AdminField, AdminToggle } from './AdminForms'
import { BookingModal } from './BookingUI'
import { adminError, type StaffAccount } from '../services/adminApi'
import { staffRequest, staffSession, useStaffSession } from '../services/staffSession'

export function AdminAccountForm({ previous, accounts = [], onClose, onSaved }: { previous?: AdminAccount; accounts?: AdminAccount[]; onClose: () => void; onSaved: () => void }) {
  const session = useStaffSession()
  const [name, setName] = useState(previous?.name ?? '')
  const [username, setUsername] = useState(previous?.username ?? '')
  const [role, setRole] = useState(previous?.role ?? 'Dispatcher')
  const [active, setActive] = useState(previous?.active ?? true)
  const [password, setPassword] = useState('')
  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [deleteConfirmation, setDeleteConfirmation] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const [error, setError] = useState('')
  const activeAdminsCount = accounts.filter(account => account.role === 'Admin' && account.active).length
  const lastActiveAdminBlocked = Boolean(
    previous &&
      previous.role === 'Admin' &&
      previous.active &&
      activeAdminsCount <= 1 &&
      (!active || role !== 'Admin'),
  )
  const accessChange = previous && (previous.role !== role || previous.active && !active || password.length > 0)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending.current || lastActiveAdminBlocked) return
    if (accessChange && !confirmed) { setConfirmed(true); return }
    pending.current = true; setBusy(true); setError('')
    try {
      const result = await staffRequest<StaffAccount>(previous ? `/admin/accounts/${previous.id}` : '/admin/accounts', {
        name, username, role: role.toLowerCase(), active, reason,
        ...(previous ? { expectedRevision: previous.revision } : {}), ...(!previous || password ? { password } : {}) })
      setPassword('')
      if (result.id === session.user?.id) await staffSession.refresh()
      onSaved()
    } catch (error) { setError(adminError(error)) }
    finally { pending.current = false; setBusy(false) }
  }
  const own = previous?.id === session.user?.id
  const deletable = Boolean(previous && previous.used !== undefined && !previous.linkedDriver && !own && !(previous.role === 'Admin' && previous.active && activeAdminsCount <= 1))
  // FR-044: never used → removed; used before → hidden with its history kept and the username freed.
  async function remove() {
    if (pending.current || !previous) return
    if (!reason.trim()) { setError('กรุณาระบุเหตุผลในการลบ'); return }
    if (!deleteConfirmation) { setDeleteConfirmation(true); setError(''); return }
    pending.current = true; setBusy(true); setError('')
    try {
      await staffRequest(`/admin/accounts/${previous.id}/delete`, { expectedRevision: previous.revision, reason })
      onSaved()
    } catch (error) { setError(adminError(error)); setDeleteConfirmation(false) }
    finally { pending.current = false; setBusy(false) }
  }
  return <BookingModal title={previous ? 'แก้ไขบัญชี' : 'เพิ่มบัญชี'} className="admin-modal admin-editor-modal" onClose={() => { if (!pending.current) onClose() }}>
    <p className="admin-muted">ตรวจสอบข้อมูลให้ครบถ้วนก่อนบันทึก</p>
    <form className="admin-form" onSubmit={event => void submit(event)} aria-busy={busy}>
      <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <AdminField label="ชื่อ–นามสกุล"><input required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></AdminField>
        <AdminField label="ชื่อผู้ใช้งาน"><input required autoComplete="off" maxLength={120} value={username} onChange={event => setUsername(event.target.value)} /></AdminField>
        <AdminField label="บทบาทและสิทธิ์"><select value={role} onChange={event => { setRole(event.target.value as AdminAccount['role']); setConfirmed(false) }}>{(['Dispatcher', 'Driver', 'Admin'] as const).map(value => <option key={value} value={value}>{accountRoleLabels[value]}</option>)}</select></AdminField>
        <AdminField label={previous ? 'รหัสผ่านใหม่ (เว้นว่างเพื่อคงเดิม)' : 'รหัสผ่านเริ่มต้น'}><input type="password" autoComplete="new-password" required={!previous} minLength={12} maxLength={512} value={password} onChange={event => { setPassword(event.target.value); setConfirmed(false) }} /></AdminField>
        <AdminToggle label="สถานะบัญชี" checked={active} onChange={value => { setActive(value); setConfirmed(false) }} on="ใช้งานอยู่" off="ระงับการใช้งาน" />
        <AdminField label="เหตุผลในการเปลี่ยนแปลง"><input required maxLength={1000} value={reason} onChange={event => { setReason(event.target.value); setDeleteConfirmation(false) }} /></AdminField>
        {lastActiveAdminBlocked && <p role="status" className="admin-warning">ไม่สามารถปิดใช้งานหรือลดสิทธิ์ผู้ดูแลระบบคนสุดท้ายได้</p>}
        {confirmed && !lastActiveAdminBlocked && <p className="admin-warning">การเปลี่ยนสิทธิ์ ระงับบัญชี หรือเปลี่ยนรหัสผ่าน จะยกเลิกเซสชันเดิม กดบันทึกอีกครั้งเพื่อยืนยัน</p>}
        {deleteConfirmation && <p className="admin-warning">{previous?.used ? 'กดลบอีกครั้งเพื่อยืนยัน บัญชีนี้จะหายจากรายการและเข้าสู่ระบบไม่ได้อีก ประวัติการทำงานยังคงอยู่' : 'กดลบอีกครั้งเพื่อยืนยัน บัญชีนี้จะถูกลบออกจากระบบ (ยังเก็บไว้ในบันทึกกิจกรรม)'} ถ้าต้องการแก้ชื่อหรือรหัสผ่าน ให้แก้ไขแทนการลบ</p>}
        {previous?.linkedDriver && <p className="admin-muted">บัญชีนี้ผูกกับข้อมูลคนขับ ต้องลบข้อมูลคนขับก่อน จึงจะลบบัญชีได้</p>}
        {error && <p role="alert" className="admin-error">{error}</p>}
        <div className="admin-form-actions"><AdminButton secondary onClick={onClose}>ยกเลิก</AdminButton><AdminButton type="submit" disabled={busy || lastActiveAdminBlocked}>{busy ? 'กำลังบันทึก…' : 'บันทึก'}</AdminButton></div>
        {deletable && <button type="button" className="admin-delete-link" onClick={() => void remove()}>{deleteConfirmation ? 'ยืนยันลบบัญชี' : 'ลบบัญชี'}</button>}
      </fieldset>
    </form>
  </BookingModal>
}
