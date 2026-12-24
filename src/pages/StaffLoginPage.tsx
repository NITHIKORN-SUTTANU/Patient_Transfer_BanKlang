import { Busy, Loading } from '../components/Loading'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { BookingButton, BookingHeader } from '../components/BookingUI'
import { MunicipalLogo } from '../components/MunicipalLogo'
import { staffSession, useStaffSession } from '../services/staffSession'
import '../booking.css'

const homes = {
  admin: { home: '/admin', pages: /^\/admin(?:\/(?:accounts|vehicles|drivers|history|settings|audit))?(?:\?.*)?$/ },
  dispatcher: { home: '/dispatcher', pages: /^\/dispatcher(?:\/(?:assignment|tracking))?(?:\?.*)?$/ },
  driver: { home: '/driver', pages: /^\/driver(?:\/(?:details|status|history|failed-pickup|incident))?(?:\?.*)?$/ },
}
/** The page asked for before sign-in when it belongs to the role, otherwise the role's first page. */
const destinationFor = (role: keyof typeof homes, next: string | null) => next && homes[role].pages.test(next) ? next : homes[role].home

export function StaffLoginPage() {
  const session = useStaffSession()
  const navigate = useNavigate()
  const restoring = session.restore === 'needed'
  useEffect(() => { if (restoring) void staffSession.restore() }, [restoring])
  const [params] = useSearchParams()
  const next = params.get('next')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; password?: string }>({})
  const [showPassword, setShowPassword] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const usernameInput = useRef<HTMLInputElement>(null)
  const passwordInput = useRef<HTMLInputElement>(null)
  // After a failed sign-in the password is cleared; return focus there so the next attempt is one step.
  useEffect(() => { if (session.error && !session.user) passwordInput.current?.focus() }, [session.error, session.user])
  function validate() {
    const errors = { ...(!username.trim() ? { username: 'กรุณากรอกชื่อผู้ใช้' } : {}), ...(!password ? { password: 'กรุณากรอกรหัสผ่าน' } : {}) }
    setFieldErrors(errors)
    if (errors.username) usernameInput.current?.focus(); else if (errors.password) passwordInput.current?.focus()
    return !errors.username && !errors.password
  }
  const roles = { admin: 'ผู้ดูแลระบบ', dispatcher: 'เจ้าหน้าที่จัดรถ', driver: 'คนขับรถ' }
  async function signIn() {
    if (!validate()) return
    try {
      const user = await staffSession.login(username.trim(), password)
      if (user) navigate(destinationFor(user.role, next), { replace: true })
    } finally { setPassword('') }
  }
  const capsHint = capsLock ? 'staff-caps-hint' : undefined
  return <div className="booking-shell staff-login-shell"><main className={`booking-screen staff-login-screen${session.user ? ' staff-account-screen' : ''}`}>
    <div className="staff-login-brand"><MunicipalLogo /><span>ระบบรับส่งผู้ป่วย</span></div>
    <BookingHeader title={session.user ? 'บัญชีเจ้าหน้าที่' : 'เข้าสู่ระบบเจ้าหน้าที่'} />
    {session.user ? <>
      <h2>{session.user.name}</h2><p>{roles[session.user.role]}</p>
      {session.user.role === 'dispatcher' && <Link className="booking-button" to={destinationFor(session.user.role, next)}>เปิดหน้าจัดรถ</Link>}
      {session.user.role === 'driver' && <Link className="booking-button" to={destinationFor(session.user.role, next)}>เปิดหน้าคนขับ</Link>}
      {session.user.role === 'admin' && <Link className="booking-button" to={destinationFor(session.user.role, next)}>เปิดหน้าผู้ดูแลระบบ</Link>}
    </> : restoring ? <Loading page>กำลังเปิดบัญชีเจ้าหน้าที่…</Loading> : <form className="staff-login-form" noValidate onSubmit={event => { event.preventDefault(); void signIn() }}>
      <div className="booking-field staff-password-field">
        <label htmlFor="staff-username">ชื่อผู้ใช้</label>
        <input ref={usernameInput} id="staff-username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={120} value={username} disabled={session.busy} aria-invalid={!!fieldErrors.username} aria-describedby={fieldErrors.username ? 'staff-username-error' : undefined} onChange={event => { setUsername(event.target.value); setFieldErrors(current => ({ ...current, username: undefined })) }} />
        {fieldErrors.username && <span id="staff-username-error" className="booking-error">{fieldErrors.username}</span>}
      </div>
      <div className="booking-field staff-password-field">
        <label htmlFor="staff-password">รหัสผ่าน</label>
        <div className="staff-password-row">
          <input ref={passwordInput} id="staff-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required maxLength={512} value={password} disabled={session.busy} aria-invalid={!!fieldErrors.password} aria-describedby={[fieldErrors.password && 'staff-password-error', capsHint].filter(Boolean).join(' ') || undefined}
            onChange={event => { setPassword(event.target.value); setFieldErrors(current => ({ ...current, password: undefined })) }}
            onKeyUp={event => setCapsLock(event.getModifierState?.('CapsLock') ?? false)} onBlur={() => setCapsLock(false)} />
          <button type="button" className="staff-password-toggle" aria-pressed={showPassword} aria-controls="staff-password" disabled={session.busy} onClick={() => setShowPassword(value => !value)}>{showPassword ? 'ซ่อน' : 'แสดง'}</button>
        </div>
        {fieldErrors.password && <span id="staff-password-error" className="booking-error">{fieldErrors.password}</span>}
        {capsLock && <span id="staff-caps-hint" className="staff-caps-hint">Caps Lock เปิดอยู่</span>}
      </div>
      {session.error && <p role="alert" className="booking-error-box">{session.error}</p>}
      <BookingButton type="submit" disabled={session.busy}>{session.busy ? <Busy>กำลังเข้าสู่ระบบ…</Busy> : 'เข้าสู่ระบบ'}</BookingButton>
    </form>}
    {session.error && session.user && <p role="alert" className="booking-error-box">{session.error}</p>}
    {session.user && <footer className="staff-account-footer">
      <button type="button" className="booking-text-link" disabled={session.busy} onClick={() => void staffSession.logout()}>ออกจากระบบ</button>
    </footer>}
  </main></div>
}
