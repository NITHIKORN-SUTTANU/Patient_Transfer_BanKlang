import { DestinationRevisionSummary } from '../components/DestinationRevisionSummary'
import { DriverNavigation } from '../components/DriverNavigation'
import { PickupMap } from '../components/LocationMap'
import { MunicipalLogo } from '../components/MunicipalLogo'
import { ResponsiveNavigation } from '../components/ResponsiveNavigation'
import { StaffSidebarProfile } from '../components/StaffSidebarProfile'
import { useStaffSession } from '../services/staffSession'
import { driverCommand, driverLabels, driverStage, driverStages, nextDriverCommand, useDriverData, type DriverPhase } from '../services/driverApi'
import { dispatcherError, statusLabels } from '../services/dispatcherApi'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router'
import type { Booking } from '../data/seed'
import { BookingButton, BookingModal } from '../components/BookingUI'

import { bangkokDate } from '../services/booking'
import { dispatchDate, dispatchTime } from '../services/dispatch'

import { ServiceSymbol } from '../components/ServiceSymbol'

import '../booking.css'
import '../driver.css'
import { Toast } from '../components/Toast'
import { RefreshIconButton } from '../components/RefreshIconButton'

const DRIVER_REFRESH_MS = 25_000

function DriverTripCard({ state, reference, pickupAt, date, className = '', children }: {
  state: string
  reference: string
  pickupAt: string
  date?: string
  className?: string
  children: ReactNode
}) {
  return <article className={`driver-card driver-trip ${className}`}>
    <div className="driver-card-top"><span className="driver-trip-state">{state}</span><span>{reference}</span></div>
    <span className="driver-pickup-label">{date ? `วันที่ ${date} · เวลารับผู้ป่วย` : 'เวลารับผู้ป่วย'}</span>
    <time className="driver-time" dateTime={pickupAt}>{dispatchTime(pickupAt)} น.</time>
    {children}
  </article>
}

export function DriverPage() {
  const session = useStaffSession()
  const [params] = useSearchParams()
  const { pathname, search: locationSearch, state: navigationState } = useLocation()
  const source = (navigationState as { from?: unknown } | null)?.from
  const detailsReturn = typeof source === 'string' && /^\/driver(?:\/(?:status|history))?(?:\?.*)?$/.test(source) ? source : '/driver'
  const navigate = useNavigate()
  const screen = pathname.replace(/\/$/, '').split('/')[2] || 'dashboard'
  const remote = useDriverData(screen === 'dashboard' || screen === 'details')
  const [confirmation, setConfirmation] = useState<{ id: string; driverId: string; stage: DriverPhase; revision: number; executionVersion: number } | null>(null)
  const [failedReason, setFailedReason] = useState('')
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const [mapId, setMapId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [now, setNow] = useState(Date.now)
  const main = useRef<HTMLElement>(null)

  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer) }, [])
  const silentReload = useRef(remote.silentReload)
  useEffect(() => { silentReload.current = remote.silentReload }, [remote.silentReload])
  const refreshPaused = !!confirmation || busy
  useEffect(() => {
    // Keep assignments current (cancellation, reassignment, incidents) without tapping reload; pause during a decision.
    if (refreshPaused) return
    const timer = window.setInterval(() => { if (!document.hidden) silentReload.current() }, DRIVER_REFRESH_MS)
    return () => clearInterval(timer)
  }, [refreshPaused])
  useEffect(() => { window.scrollTo(0, 0); main.current?.querySelector('h1')?.focus() }, [pathname])
  const effectiveIdentity = session.user?.driverId || ''
  const driver = effectiveIdentity ? { id: effectiveIdentity, name: session.user!.name } : undefined
  const jobs = [...(remote.data?.jobs ?? [])].sort((a, b) => Date.parse(a.schedule!.pickupAt) - Date.parse(b.schedule!.pickupAt))
  const open = jobs.filter(b => !['completed', 'cancelled'].includes(b.status))
  const today = bangkokDate(now)
  const todays = open.filter(b => bangkokDate(Date.parse(b.schedule!.departureAt)) === today || !!b.startedAt)
  const future = remote.data?.future ?? []
  const history = remote.data?.history ?? []
  const activeJob = open.find(b => !!b.startedAt)
  const laterJob = screen === 'details' && params.has('booking') ? future.find(b => b.id === params.get('booking')) : undefined
  const selected = params.has('booking') ? jobs.find(b => b.id === params.get('booking')) ?? laterJob : screen === 'status' ? activeJob : activeJob || todays[0] || open[0]
  // A trip on a later day can be viewed but not started or reported until its day.
  const laterDay = !!selected && selected === laterJob
  const current = selected ? driverStage(selected) : 'assigned'
  const currentIndex = driverStages.indexOf(current)
  const next = driverStages[currentIndex + 1]
  const nextAction = { assigned: 'เริ่มงาน', started: 'ออกจากต้นทางไปรับผู้ป่วย', going_to_pickup: 'รับผู้ป่วยขึ้นรถแล้ว', patient_onboard: 'ออกเดินทางไปโรงพยาบาล', going_to_hospital: 'ส่งถึงโรงพยาบาลแล้ว', delivered: '' }[current]
  const modalBooking = confirmation ? jobs.find(b => b.id === confirmation.id) : undefined
  const startBlocked = current === 'assigned' && !!activeJob && activeJob.id !== selected?.id
  const confirmationBlocked = confirmation?.stage === 'assigned' && !!activeJob && activeJob.id !== confirmation.id
  const stale = !!confirmation && (!modalBooking || driverStage(modalBooking) !== confirmation.stage || modalBooking.revision !== confirmation.revision || modalBooking.executionVersion !== confirmation.executionVersion || effectiveIdentity !== confirmation.driverId || confirmationBlocked)
  const mapBooking = jobs.find(b => b.id === mapId) ?? future.find(b => b.id === mapId)
  async function confirmTrip() {
    if (!confirmation || !modalBooking || stale || submitting.current || remote.loading) return
    submitting.current = true; setBusy(true); setError('')
    try {
      await driverCommand(modalBooking, nextDriverCommand(confirmation.stage))
      setConfirmation(null); remote.reload(); setNotice('บันทึกสถานะงานแล้ว')
      navigate(confirmation.stage === 'going_to_hospital' ? '/driver/history' : `/driver/status?booking=${encodeURIComponent(confirmation.id)}`)
    } catch (error) { setError(dispatcherError(error)) }
    finally { submitting.current = false; setBusy(false) }
  }
  function requestUpdate() {
    if (selected && driver && !remote.loading && !submitting.current) {
      setError(''); setConfirmation({ id: selected.id, driverId: driver.id, stage: current, revision: selected.revision!, executionVersion: selected.executionVersion! })
    }
  }
  async function submitReport() {
    if (!selected || !driver || submitting.current || remote.loading || !failedReason.trim()) return
    submitting.current = true; setBusy(true); setError('')
    try {
      await driverCommand(selected, screen === 'incident' ? 'REPORT_INCIDENT' : 'FAILED_PICKUP', failedReason.trim())
      remote.reload(); setNotice(screen === 'incident' ? 'รายงานเหตุขัดข้องแล้ว กรุณารอเจ้าหน้าที่จัดรถ' : 'รายงานรับไม่ได้แล้ว ทรัพยากรยังไม่พร้อมจนกว่าเจ้าหน้าที่จะยืนยัน')
      navigate(screen === 'incident' ? `/driver/status?booking=${encodeURIComponent(selected.id)}` : '/driver/history')
    } catch (error) { setError(dispatcherError(error)) }
    finally { submitting.current = false; setBusy(false) }
  }
  function tripCard(b: Booking, primary = false, later = false) {
    const active = !!b.startedAt
    return <DriverTripCard key={b.id} state={driverLabels[driverStage(b)]} reference={b.id} pickupAt={b.schedule!.pickupAt} date={later ? dispatchDate(b.schedule!.pickupAt) : undefined}
      className={`${b.status === 'cancelled' ? 'is-cancelled' : ''} ${active ? 'is-active' : ''} ${primary ? 'is-primary' : ''}`}>
      {b.status === 'cancelled' && b.cancellation?.reason && <p className="driver-helper">เหตุผล: {b.cancellation.reason}</p>}
      <DestinationRevisionSummary revision={b.destinationRevision} /><p className="driver-patient-name"><ServiceSymbol kind="person" />{b.patientName}</p><dl><div><dt>จุดรับ</dt><dd>{b.details?.pickup?.label || 'ไม่มีข้อมูลจุดรับ'}</dd></div>{b.villageName && <div><dt>หมู่บ้าน</dt><dd>{b.villageName}</dd></div>}<div><dt>ปลายทาง</dt><dd>{b.details?.hospital || 'ไม่มีข้อมูลโรงพยาบาล'}</dd></div></dl>
      <BookingButton className="driver-button" secondary={!primary} onClick={() => navigate(`/driver/${active && primary ? 'status' : 'details'}?booking=${encodeURIComponent(b.id)}`, { state: { from: pathname + locationSearch } })}>{active && primary ? 'ติดตามสถานะงาน' : primary ? 'ดูรายละเอียดงาน' : 'ดูรายละเอียด'} <span aria-hidden="true">→</span></BookingButton>
    </DriverTripCard>
  }
  if (!['dashboard', 'details', 'status', 'history', 'failed-pickup', 'incident'].includes(screen)) return <Navigate to="/driver" replace />
  const title = { dashboard: 'งานวันนี้', details: 'รายละเอียดงาน', status: 'สถานะงาน', history: 'ประวัติงาน', 'failed-pickup': 'สถานะงาน', incident: 'รายงานเหตุขัดข้อง' }[screen]
  return <div className={`driver-shell ${sidebarCollapsed ? 'driver-sidebar-collapsed' : ''}`}><a className="skip-link" href="#driver-main">ข้ามไปยังเนื้อหา</a>

    <aside className="dispatch-sidebar driver-sidebar" id="driver-sidebar"><div className="dispatch-sidebar-tools"><MunicipalLogo /></div><div className="workspace-nav-heading">ระบบรับส่งผู้ป่วย</div><p className="workspace-role-label">คนขับรถ</p><ResponsiveNavigation footer={<StaffSidebarProfile />} id="driver-navigation" className="driver-nav" label="เมนูคนขับ">{[['/driver', '▦', 'งานวันนี้'], ['/driver/status', '◉', 'สถานะงาน'], ['/driver/history', '▤', 'ประวัติ']].map(([path, icon, label]) => <NavLink end key={path} to={path} aria-label={label} title={path === '/driver/status' && activeJob ? 'สถานะงาน · มีงานกำลังดำเนินการ' : label} className={({ isActive }) => isActive || path === '/driver' && screen === 'details' || path === '/driver/status' && screen === 'failed-pickup' ? 'active' : ''}><ServiceSymbol kind={icon === '▦' ? 'home' : icon === '◉' ? 'route' : 'history'} /><span>{label}</span>{path === '/driver/status' && activeJob && <i className="driver-status-indicator" role="img" aria-label="มีงานกำลังดำเนินการ" />}</NavLink>)}</ResponsiveNavigation><button type="button" className="dispatch-sidebar-toggle" aria-label={sidebarCollapsed ? 'ขยายเมนูด้านข้าง' : 'ย่อเมนูด้านข้าง'} title={sidebarCollapsed ? 'ขยายเมนูด้านข้าง' : 'ย่อเมนูด้านข้าง'} aria-expanded={!sidebarCollapsed} aria-controls="driver-sidebar" onClick={() => setSidebarCollapsed(value => !value)}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d={sidebarCollapsed ? 'm5 6 6 6-6 6m8-12 6 6-6 6' : 'm11 6-6 6 6 6m8-12-6 6 6 6'} /></svg></button>
      <StaffSidebarProfile />
    </aside>
    <main tabIndex={-1} id="driver-main" className={`driver-${screen}-page`} ref={main}><header className="driver-header">{screen === 'details' && <Link className="driver-back-link" to={detailsReturn}><span aria-hidden="true">←</span> กลับหน้าก่อนหน้า</Link>}{screen === 'dashboard' && <p>งานรับส่งผู้ป่วย</p>}<div className="driver-header-row"><div className="driver-header-title"><h1 tabIndex={-1}>{title}</h1><p className="driver-header-subtitle">{screen === 'dashboard' ? `งานที่ได้รับมอบหมาย • ${todays.length} งาน` : screen === 'history' ? `งานรับส่งที่เสร็จสิ้นแล้ว • ${history.length} งาน` : selected ? `${selected.id} • ${selected.status === 'cancelled' ? 'ยกเลิกแล้ว' : screen === 'details' && current === 'assigned' ? `นัดรับ ${dispatchTime(selected.schedule!.pickupAt)} น.` : driverLabels[current]}` : screen === 'status' ? 'ยังไม่มีงานที่เริ่มแล้ว' : 'เลือกงานที่ได้รับมอบหมาย'}</p></div><div className="driver-refresh">{remote.updatedAt && <p className="driver-updated-at" title={`อัปเดตอัตโนมัติทุก ${DRIVER_REFRESH_MS / 1000} วินาที`}><i aria-hidden="true" />อัปเดตล่าสุด {dispatchTime(new Date(remote.updatedAt).toISOString())} น.</p>}<RefreshIconButton disabled={busy || remote.loading} busy={remote.loading} onClick={remote.reload} /></div></div></header>
      <div className="driver-content">
{remote.loading && !remote.data && <p role="status">กำลังโหลดข้อมูล…</p>}{remote.error && <p role="alert" className="driver-error">{remote.error}</p>}
        <Toast className="app-toast-above-nav" message={notice} onClose={() => setNotice('')} />
        {!driver ? <section className="driver-card driver-empty"><h2>บัญชีนี้ยังไม่พร้อมใช้งาน</h2><p>กรุณาติดต่อเจ้าหน้าที่จัดรถเพื่อตรวจสอบบัญชี</p></section> : <>
          {(screen === 'history' ? remote.more.history : remote.more.jobs) && <div className="driver-notice"><p>แสดงเฉพาะรายการที่โหลดแล้ว</p><BookingButton secondary disabled={remote.loading || busy} onClick={() => remote.loadMore(screen === 'history' ? 'history' : 'jobs')}>{screen === 'history' ? 'โหลดประวัติเพิ่มเติม' : 'โหลดงานเพิ่มเติม'}</BookingButton></div>}
          {screen === 'dashboard' && <><div className="driver-grid"><section><div className="driver-section-heading"><h2>งานที่ต้องทำ</h2>{todays.some(b => !!b.startedAt) && <span className="driver-badge active">● กำลังดำเนินการ</span>}</div>{todays.length ? tripCard(todays.find(b => !!b.startedAt) || todays[0], true) : <div className="driver-card driver-empty"><ServiceSymbol kind="check" /><h3>ไม่มีงานรับส่งวันนี้</h3><p>งานใหม่จะแสดงที่นี่เมื่อเจ้าหน้าที่มอบหมาย</p></div>}</section>{todays.length > 1 && <section><h2>งานถัดไป</h2>{todays.filter(b => b.id !== (todays.find(b => !!b.startedAt) || todays[0]).id).map(b => tripCard(b))}</section>}</div><section><h2>งานวันอื่น</h2>{future.length ? <div className="driver-grid">{future.map(job => tripCard(job, false, true))}</div> : <p>ไม่มีงานที่ได้รับมอบหมายในวันถัดไป</p>}
          {remote.more.future && <BookingButton secondary disabled={remote.loading || busy} onClick={() => remote.loadMore('future')}>โหลดงานวันอื่นเพิ่มเติม</BookingButton>}
          </section></>}
          {screen === 'history' && (history.length ? <div className="driver-grid">{history.map(b => <section key={b.id}><h2>{dispatchDate(b.appointmentAt)}</h2><article className="driver-card"><h3>{b.reference}</h3><p>{statusLabels[b.status] || b.status}</p><p>วันนัดหมาย {dispatchDate(b.appointmentAt)}</p></article></section>)}</div> : <section className="driver-card driver-empty"><h2>ยังไม่มีประวัติงาน</h2><p>แสดงเฉพาะรหัส สถานะ และวันที่ของงานที่จบแล้ว</p></section>)}
          {['failed-pickup', 'incident'].includes(screen) && <section className="driver-failed"><h2>{screen === 'incident' ? 'รายงานเหตุขัดข้อง' : 'รับผู้ป่วยไม่ได้'}</h2><p className="driver-helper">{screen === 'incident' ? 'รายงานปัญหาการรับส่งโดยไม่กรอกข้อมูลทางคลินิก รอเจ้าหน้าที่จัดรถคลี่คลายเหตุการณ์' : 'รายงานได้เฉพาะก่อนได้รับผู้ป่วยขึ้นรถ การยกเลิกไม่ปล่อยความพร้อมรถหรือคนขับทันที'}</p><div className="driver-card"><h3>หมายเลขงาน</h3><p>{selected?.id || 'ไม่พบงาน'}</p></div><form onSubmit={event => { event.preventDefault(); void submitReport() }}><label className="booking-field">เหตุผลที่รายงาน<textarea disabled={busy} required maxLength={1000} value={failedReason} onChange={event => setFailedReason(event.target.value)} /></label>{error && <p role="alert" className="driver-error">{error}</p>}<BookingButton danger type="submit" className="driver-button" disabled={busy || remote.loading || !selected || !failedReason.trim() || (screen === 'failed-pickup' && current !== 'going_to_pickup')}>{busy ? 'กำลังบันทึก…' : screen === 'incident' ? 'ยืนยันรายงานเหตุขัดข้อง' : 'ยืนยันรายงานรับไม่ได้'}</BookingButton></form><BookingButton secondary className="driver-button" disabled={busy} onClick={() => navigate(`/driver/status?booking=${selected?.id || ''}`)}>กลับไปที่งาน</BookingButton></section>}
          {['details', 'status'].includes(screen) && (!selected ? <section className="driver-card driver-empty"><h2>{screen === 'status' ? 'ยังไม่มีงานที่เริ่มแล้ว' : params.has('booking') ? 'ไม่พบงานที่มอบหมายให้คนขับนี้' : 'ยังไม่มีงานที่ได้รับมอบหมาย'}</h2><Link className="booking-button booking-secondary booking-link-button driver-button" to="/driver">กลับไปดูงานวันนี้</Link></section> : <>
            {['assigned', 'started'].includes(current) && <p className="driver-helper driver-origin">ต้นทางที่ยืนยัน: {selected.originName || 'ไม่พบชื่อต้นทาง กรุณาติดต่อเจ้าหน้าที่จัดรถ'}</p>}{(selected.incidentOpen || selected.resourceHold) && <p className="driver-error" role="status">มีเหตุขัดข้องหรือระงับความพร้อม กรุณารอเจ้าหน้าที่จัดรถ</p>}{screen === 'details' && <div className="driver-grid driver-details"><section><h2>จุดรับผู้ป่วย</h2><div className="driver-card driver-lines"><div className="driver-location-icon"><ServiceSymbol kind="pin" /></div><p>จุดรับ • {selected.details?.pickup?.label || 'ไม่มีข้อมูล'}</p>{selected.villageName && <p>หมู่บ้าน • {selected.villageName}</p>}<p className="driver-detail-patient">ผู้รับบริการ • {selected.patientName}</p>{selected.details?.bookingFor === 'other' && selected.details.contactName && <p>ผู้ติดต่อ • {selected.details.contactName}</p>}<p>{selected.details?.phone ? <a className="driver-call" href={`tel:${selected.details.phone.replace(/[^0-9+]/g, '')}`}><ServiceSymbol kind="phone" />โทรหาผู้ติดต่อ · {selected.details.phone}</a> : 'ไม่มีเบอร์ติดต่อ'}</p><BookingButton secondary className="driver-button" onClick={() => setMapId(selected.id)}><ServiceSymbol kind="pin" />เปิดแผนที่ไปจุดรับ</BookingButton></div></section><div><section><h2>ปลายทาง</h2><div className="driver-card driver-lines"><div className="driver-location-icon"><ServiceSymbol kind="hospital" /></div><p>{selected.details?.hospital || 'ไม่มีข้อมูล'}</p><p>เวลานัดหมาย • {dispatchDate(selected.appointmentAt)} · {dispatchTime(selected.appointmentAt)} น.</p></div></section><section><h2>การช่วยเหลือ</h2><div className="driver-card driver-lines"><p>การเดินทาง • {selected.details?.assistance || 'ไม่มีข้อมูล'}</p><p>{selected.details?.extras.join(' · ') || 'ไม่มีรายการเพิ่มเติม'}</p></div></section></div></div>}
            {selected.status === 'cancelled' && <section className="driver-card"><h2>ยกเลิกแล้ว</h2><p>{selected.cancellation?.reason}</p></section>}{screen === 'status' && selected.status !== 'cancelled' && <div className="driver-grid"><section><h2>สถานะปัจจุบัน</h2><div className="driver-card driver-current"><span className="driver-step-count">ขั้นตอนที่ {currentIndex + 1} จาก {driverStages.length}</span><h3>{driverLabels[current]}</h3><p className="driver-current-person">{selected.patientName}</p><div className="driver-trip-time-range" role="group" aria-label="ช่วงเวลางานตามแผน">{(() => { const [label, at] = current === 'going_to_pickup' ? ['รับผู้ป่วยตามแผน', selected.schedule!.pickupAt] : ['patient_onboard', 'going_to_hospital', 'delivered'].includes(current) ? ['ถึงโรงพยาบาลตามแผน', selected.schedule!.arrivalAt] : ['ออกจากต้นทางตามแผน', selected.schedule!.departureAt]; return <div><span>{label}</span><time dateTime={at}>{dispatchTime(at)} น.</time></div> })()}<span className="driver-trip-time-arrow" aria-hidden="true">→</span><div><span>เวลานัดหมาย</span><time dateTime={selected.appointmentAt}>{dispatchTime(selected.appointmentAt)} น.</time></div></div><div className="driver-current-location"><ServiceSymbol kind={current === 'patient_onboard' || current === 'going_to_hospital' || current === 'delivered' ? 'hospital' : 'pin'} /><div><span>{current === 'patient_onboard' || current === 'going_to_hospital' || current === 'delivered' ? 'โรงพยาบาล' : 'จุดรับผู้ป่วย'}</span><strong>{current === 'patient_onboard' || current === 'going_to_hospital' || current === 'delivered' ? selected.details?.hospital || 'ไม่มีข้อมูล' : selected.details?.pickup?.label || 'ไม่มีข้อมูลจุดรับ'}</strong></div></div>{['assigned', 'started', 'going_to_pickup'].includes(current) && <div className="driver-quick-actions">{selected.details?.phone && <a className="driver-contact-action" href={`tel:${selected.details.phone.replace(/[^0-9+]/g, '')}`}><ServiceSymbol kind="phone" />โทรหาผู้ติดต่อ</a>}<BookingButton secondary className="driver-button" onClick={() => setMapId(selected.id)}><ServiceSymbol kind="pin" />ดูจุดรับ</BookingButton></div>}{next && <p className="driver-next">ขั้นตอนถัดไป · {driverLabels[next]}</p>}</div><Link className="driver-detail-link" to={`/driver/details?booking=${encodeURIComponent(selected.id)}`} state={{ from: pathname + locationSearch }}>ดูรายละเอียดงาน →</Link></section><section><h2>ความคืบหน้าของงาน</h2><ol className="driver-card driver-timeline">{driverStages.map((stage, index) => <li key={stage} className={index <= currentIndex ? index === currentIndex ? 'current' : 'done' : ''} aria-current={index === currentIndex ? 'step' : undefined}><span aria-hidden="true">{index < currentIndex ? '✓' : index === currentIndex ? '●' : index + 1}</span><div>{driverLabels[stage]}{selected.driverProgress?.events.find(e => e.stage === stage) && <small>{dispatchDate(selected.driverProgress.events.find(e => e.stage === stage)!.at)} · {dispatchTime(selected.driverProgress.events.find(e => e.stage === stage)!.at)}</small>}</div></li>)}</ol></section></div>}
            {screen === 'details' && <section className="driver-schedule"><h2>ตารางที่ได้รับมอบหมาย</h2><div className="driver-card"><p>{dispatchDate(selected.schedule!.pickupAt)} · {selected.vehicleName || 'รถที่ได้รับมอบหมาย'}</p><dl>{[['ออกจากต้นทาง', selected.schedule!.departureAt], ['รับผู้ป่วย', selected.schedule!.pickupAt], ['ถึงโรงพยาบาลตามแผน', selected.schedule!.arrivalAt], ['นัดหมาย', selected.appointmentAt]].map(([label, time]) => <div key={label}><dt>{label}</dt><dd>{dispatchTime(time)} น.</dd></div>)}</dl><p className="driver-helper">ถึงโรงพยาบาลก่อนนัด 20 นาที</p></div></section>}
            {selected.status !== 'cancelled' && !laterDay && <div className="driver-exceptions">{screen === 'status' && selected.status === 'in_transit' && current === 'going_to_pickup' && <BookingButton secondary className="driver-button driver-incident-button" disabled={busy || remote.loading} onClick={() => { setFailedReason(''); setError(''); navigate(`/driver/failed-pickup?booking=${selected.id}`) }}>รับผู้ป่วยไม่ได้</BookingButton>}<BookingButton secondary className="driver-button driver-incident-button" disabled={busy || remote.loading || !!selected.incidentOpen} onClick={() => { setFailedReason(''); setError(''); navigate(`/driver/incident?booking=${encodeURIComponent(selected.id)}`) }}>รายงานเหตุขัดข้อง</BookingButton></div>}
            <div className="driver-action">{laterDay && <p className="driver-helper" role="status">เริ่มงานได้ในวันเดินทาง ({dispatchDate(selected.schedule!.departureAt)})</p>}{startBlocked && !laterDay && <p className="driver-helper" role="status">กรุณาจบงาน {activeJob!.id} ก่อนเริ่มงานใหม่ · <Link to="/driver/status">กลับไปงานที่กำลังทำ</Link></p>}{selected.status === 'cancelled' ? <Link className="driver-button booking-button" to="/driver/history">ดูประวัติงาน</Link> : screen === 'details' ? <BookingButton className="driver-button" disabled={busy || remote.loading || laterDay || (current === 'assigned' && (startBlocked || !!selected.incidentOpen || !!selected.resourceHold))} onClick={() => current === 'assigned' ? requestUpdate() : navigate(`/driver/status?booking=${encodeURIComponent(selected.id)}`)}>{current === 'assigned' ? 'เริ่มงาน' : 'ดูสถานะงาน'}</BookingButton> : next ? <BookingButton className="driver-button" disabled={busy || remote.loading || !!selected.incidentOpen || !!selected.resourceHold || startBlocked} onClick={requestUpdate}>{nextAction}</BookingButton> : <Link className="driver-button booking-button" to="/driver/history">ดูประวัติงาน</Link>}</div>

          </>)}
        </>}
      </div>
    </main>

    {confirmation && <BookingModal title="ยืนยันการอัปเดตสถานะ" className="driver-modal" onClose={() => { if (!submitting.current) { setConfirmation(null); setError('') } }}>{modalBooking && <p className="driver-modal-job">{modalBooking.id} · {modalBooking.patientName}</p>}<p className="driver-helper">สถานะปัจจุบัน</p><strong>{driverLabels[confirmation.stage]}</strong><p className="driver-arrow" aria-hidden="true">↓</p><h3>{driverLabels[driverStages[driverStages.indexOf(confirmation.stage) + 1]]}</h3>{(error || stale) && <p role="alert" className="driver-error">{error || (confirmationBlocked ? `กรุณาจบงาน ${activeJob!.id} ก่อนเริ่มงานใหม่` : 'งานหรือสถานะเปลี่ยนแล้ว กรุณาปิดหน้าต่างและตรวจสอบข้อมูลล่าสุด')}</p>}<BookingButton className="driver-button" disabled={stale || busy || remote.loading} onClick={() => void confirmTrip()}>ยืนยันการอัปเดต</BookingButton><BookingButton className="driver-button" secondary disabled={busy} data-initial-focus onClick={() => setConfirmation(null)}>ยกเลิก</BookingButton></BookingModal>}
    {mapId && <BookingModal title="จุดรับผู้ป่วย" className="driver-modal driver-map-modal" onClose={() => setMapId(null)} footer={mapBooking?.details?.pickup?.latitude !== undefined && mapBooking.details.pickup.longitude !== undefined ? <DriverNavigation key={mapBooking.id} latitude={mapBooking.details.pickup.latitude} longitude={mapBooking.details.pickup.longitude} /> : undefined}>{mapBooking?.details?.pickup ? <><p>{mapBooking.details.pickup.label}</p>{mapBooking.details.pickup.latitude !== undefined && mapBooking.details.pickup.longitude !== undefined ? <><p className="driver-helper">แผนที่แสดงจุดรับผู้ป่วย · เปิด Google Maps เพื่อดูเส้นทางจากตำแหน่งของคุณ</p><PickupMap value={mapBooking.details.pickup} /></> : <p className="driver-helper">จุดรับเดิมไม่มีพิกัด GPS กรุณาติดต่อผู้จองเพื่อยืนยันจุดรับ</p>}</> : <p>ไม่พบข้อมูลจุดรับของงานนี้</p>}</BookingModal>}
  </div>
}
