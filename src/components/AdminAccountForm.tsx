import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { AdminAccount } from '../data/seed'
import { accountRoleLabels } from '../data/actors'
import { AdminButton, AdminDeleteDialog, AdminField, AdminToggle } from './AdminForms'
import { BookingModal } from './BookingUI'
import { ServiceSymbol } from './ServiceSymbol'
import { useUnsavedGuard } from './useUnsavedGuard'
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
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const { dirty, leave, unsavedDialog } = useUnsavedGuard(JSON.stringify([name, username, role, active, password, reason]))
  // FR-046: only a change that stops something or alters access asks why.
  const reasonNeeded = !!previous && (previous.role !== role || previous.active && !active)
  const requestClose = () => { if (!pending.current) leave(onClose) }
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
        name, username, role: role.toLowerCase(), active, ...(reasonNeeded ? { reason } : {}),
        ...(previous ? { expectedRevision: previous.revision } : {}), ...(!previous || password ? { password } : {}) })
      setPassword('')
      if (result.id === session.user?.id) await staffSession.refresh()
      onSaved()
    } catch (error) { setError(adminError(error)) }
    finally { pending.current = false; setBusy(false) }
  }
  const own = previous?.id === session.user?.id
  // Why delete is unavailable, shown under the disabled link; null when it can be deleted.
  const deleteBlocked = !previous ? null : own ? 'ลบบัญชีของตนเองไม่ได้'
    : previous.linkedDriver ? 'บัญชีนี้ผูกกับข้อมูลคนขับ ต้องลบข้อมูลคนขับก่อน จึงจะลบบัญชีได้'
    : previous.role === 'Admin' && previous.active && activeAdminsCount <= 1 ? 'ต้องมีผู้ดูแลระบบที่ใช้งานได้อย่างน้อยหนึ่งบัญชี จึงลบบัญชีนี้ไม่ได้'
    : previous.used === undefined ? 'ยังตรวจสอบไม่ได้ว่าลบบัญชีนี้ได้หรือไม่ กรุณาโหลดข้อมูลใหม่' : null
  // FR-044: never used → removed; used before → hidden with its history kept and the username freed.
  async function remove(note: string) {
    if (!previous) return
    try { await staffRequest(`/admin/accounts/${previous.id}/delete`, { expectedRevision: previous.revision, reason: note }) }
    catch (error) { throw new Error(adminError(error)) }
    onSaved()
  }
  return <><BookingModal title={previous ? 'แก้ไขบัญชี' : 'เพิ่มบัญชี'} className="admin-modal admin-editor-modal" onClose={requestClose}>
    <form className="admin-form" onSubmit={event => void submit(event)} aria-busy={busy}>
      <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <AdminField label="ชื่อ–นามสกุล"><input required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></AdminField>
        <AdminField label="ชื่อผู้ใช้งาน"><input required autoComplete="off" maxLength={120} value={username} onChange={event => setUsername(event.target.value)} /></AdminField>
        <AdminField label="บทบาทและสิทธิ์"><select value={role} onChange={event => { setRole(event.target.value as AdminAccount['role']); setConfirmed(false) }}>{(['Dispatcher', 'Driver', 'Admin'] as const).map(value => <option key={value} value={value}>{accountRoleLabels[value]}</option>)}</select></AdminField>
        <AdminField label={previous ? 'รหัสผ่านใหม่ (เว้นว่างเพื่อคงเดิม)' : 'รหัสผ่านเริ่มต้น'}><input type="password" autoComplete="new-password" required={!previous} minLength={12} maxLength={512} value={password} onChange={event => { setPassword(event.target.value); setConfirmed(false) }} /></AdminField>
        <AdminToggle label="สถานะบัญชี" checked={active} onChange={value => { setActive(value); setConfirmed(false) }} on="ใช้งานอยู่" off="ระงับการใช้งาน" />
        {previous && <div className="admin-delete-row"><button type="button" className="admin-delete-link" disabled={!!deleteBlocked} aria-describedby={deleteBlocked ? 'delete-blocked-note' : undefined} onClick={() => setDeleting(true)}>ลบบัญชี</button>
          {deleteBlocked && <p id="delete-blocked-note" className="admin-muted">{deleteBlocked}</p>}</div>}
        <div className={`admin-save-bar${reasonNeeded ? '' : ' admin-save-bar-plain'}`}>
          {lastActiveAdminBlocked && <p role="status" className="admin-warning">ไม่สามารถปิดใช้งานหรือลดสิทธิ์ผู้ดูแลระบบคนสุดท้ายได้</p>}
          {confirmed && !lastActiveAdminBlocked && <p className="admin-warning">การเปลี่ยนสิทธิ์ ระงับบัญชี หรือเปลี่ยนรหัสผ่าน จะยกเลิกเซสชันเดิม กดบันทึกอีกครั้งเพื่อยืนยัน</p>}
          {error && <p role="alert" className="admin-error">{error}</p>}
          {dirty && !confirmed && <p className="admin-unsaved" role="status"><ServiceSymbol kind="alert" /><span>ยังไม่ได้บันทึก{!reasonNeeded || reason.trim() ? ' กดบันทึกเพื่อใช้ข้อมูลนี้' : ' ใส่เหตุผล แล้วกดบันทึก'}</span></p>}
          {reasonNeeded && <AdminField label="เหตุผลในการเปลี่ยนแปลง" need="required"><input required maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} /></AdminField>}
          <div className="admin-form-actions"><AdminButton secondary onClick={requestClose}>ยกเลิก</AdminButton><AdminButton type="submit" disabled={busy || lastActiveAdminBlocked}>{busy ? 'กำลังบันทึก…' : 'บันทึก'}</AdminButton></div>
        </div>
      </fieldset>
    </form>
    {deleting && previous && <AdminDeleteDialog title="ลบบัญชี" name={`${previous.name} (${previous.username})`}
      consequence={previous.used ? 'บัญชีนี้จะหายจากรายการและเข้าสู่ระบบไม่ได้อีก ประวัติการทำงานยังคงอยู่ ชื่อผู้ใช้นี้นำไปใช้กับบัญชีใหม่ได้' : 'บัญชีนี้จะถูกลบออกจากระบบ (ยังเก็บไว้ในบันทึกกิจกรรม)'}
      hint="ถ้าต้องการแก้ชื่อ บทบาท หรือรหัสผ่าน ให้กดยกเลิก แล้วแก้ไขแทนการลบ หรือระงับบัญชีชั่วคราวแทน" onConfirm={remove} onClose={() => setDeleting(false)} />}
  </BookingModal>{unsavedDialog}</>
}
