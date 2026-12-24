import { Loading } from './Loading'
import { useEffect, type ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'
import { useInteractiveDemo } from '../services/interactiveDemo'
import { staffSession, useStaffSession } from '../services/staffSession'
import { BookingButton, BookingHeader } from './BookingUI'

export function RequireStaff({ role, children }: { role: 'dispatcher' | 'driver' | 'admin'; children: ReactNode }) {
  const session = useStaffSession()
  const demo = useInteractiveDemo()
  const location = useLocation()
  const needsDemoAutoLogin = demo.active && (!session.user || session.user.role !== role)

  useEffect(() => {
    if (needsDemoAutoLogin) {
      staffSession.enterDemoRole(role)
    }
  }, [needsDemoAutoLogin, role])

  // Each role has its own sign-in in this browser (FR-066); this page needs the one for its role.
  const opening = !demo.active && staffSession.canOpen(role)
  useEffect(() => { if (opening) void staffSession.open(role) }, [opening, role])

  if (needsDemoAutoLogin) {
    return <div className="booking-shell"><main className="booking-screen"><Loading page>กำลังเปิดโหมดสาธิต…</Loading></main></div>
  }
  if (!demo.active && session.failed === role) return <div className="booking-shell"><main className="booking-screen"><BookingHeader title="เชื่อมต่อระบบไม่ได้" /><p role="alert">ท่านยังไม่ได้ออกจากระบบ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่</p><BookingButton onClick={() => void staffSession.open(role)}>ลองใหม่</BookingButton></main></div>
  if (opening) return <div className="booking-shell"><main className="booking-screen"><Loading page>กำลังเปิดบัญชีเจ้าหน้าที่…</Loading></main></div>
  if (!session.user || (session.user.role !== role && !staffSession.keyOnly())) return <Navigate to={`/staff/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />
  if (session.user.role !== role) return <div className="booking-shell"><main className="booking-screen"><BookingHeader title="ไม่มีสิทธิ์เข้าถึงหน้านี้" /><a href="/staff/login">กลับไปบัญชีเจ้าหน้าที่</a></main></div>
  return children
}
