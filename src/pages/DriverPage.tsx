import { Busy, Loading } from '../components/Loading'
import { DestinationRevisionSummary } from '../components/DestinationRevisionSummary'
import { DriverNavigation } from '../components/DriverNavigation'
import { DirectionLabel } from '../components/DirectionLabel'
import { villageLabel } from '../services/bookingWording'
import { PickupMap } from '../components/LocationMap'
import { MunicipalLogo } from '../components/MunicipalLogo'
import { ResponsiveNavigation } from '../components/ResponsiveNavigation'
import { StaffSidebarProfile } from '../components/StaffSidebarProfile'
import { useStaffSession } from '../services/staffSession'
import { closeNextTrip, driverCommand, driverError, driverLabel, driverStage, driverStages, nextDriverCommand, useDriverData, type DriverPhase } from '../services/driverApi'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router'
import type { Booking } from '../data/seed'
import { BookingButton, BookingModal, FieldNeed } from '../components/BookingUI'

import { bangkokDate } from '../services/booking'
import { dispatchDate, dispatchTime } from '../services/dispatch'

import { ServiceSymbol } from '../components/ServiceSymbol'
import { DriverTripDetails } from '../components/DriverTripDetails'
import { DriverHistoryDetails, DriverHistoryList } from '../components/DriverHistory'

import '../booking.css'
import '../driver.css'
import { DriverFutureTrips } from '../components/DriverFutureTrips'
import { Toast } from '../components/Toast'
import { WaitingLayer } from '../components/WaitingLayer'
import { RefreshIconButton } from '../components/RefreshIconButton'

const DRIVER_REFRESH_MS = 25_000

function DriverTripCard({ state, reference, pickupAt, date, note, className = '', children }: {
  state: string
  reference: string
  pickupAt: string
  date?: string
  note?: ReactNode
  className?: string
  children: ReactNode
}) {
  return <article className={`driver-card driver-trip ${className}`}>
    <div className="driver-card-top"><span className="driver-trip-state">{state}</span><span className="driver-trip-reference">{reference}</span></div>
    {/* Above this trip's own details: the note names another patient. */}
    {note}
    <span className="driver-pickup-label">{date && `วันที่ ${date} · `}{note ? 'เวลารับผู้ป่วยตามแผน' : 'เวลารับผู้ป่วย'}</span>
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
  // รายงานเหตุขัดข้อง and แก้ไขแล้ว เดินทางต่อ are pop-ups over the current trip (owner request 22 December 2026).
  const [incidentPopup, setIncidentPopup] = useState<'report' | 'resolve' | null>(null)
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const [mapId, setMapId] = useState<{ id: string; target: 'home' | 'hospital' } | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [now, setNow] = useState(Date.now)
  const main = useRef<HTMLElement>(null)

  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer) }, [])
  const silentReload = useRef(remote.silentReload)
  useEffect(() => { silentReload.current = remote.silentReload }, [remote.silentReload])
  const refreshPaused = !!confirmation || !!incidentPopup || busy
  useEffect(() => {
    // Keep assignments current (cancellation, reassignment, incidents) without tapping reload; pause during a decision.
    if (refreshPaused) return
    const timer = window.setInterval(() => { if (!document.hidden) silentReload.current() }, DRIVER_REFRESH_MS)
    return () => clearInterval(timer)
  }, [refreshPaused])
  const historyView = screen === 'history' ? params.get('trip') : null
  useEffect(() => { window.scrollTo(0, 0); main.current?.querySelector('h1')?.focus() }, [pathname, historyView])
  const effectiveIdentity = session.user?.driverId || ''
  const driver = effectiveIdentity ? { id: effectiveIdentity, name: session.user!.name } : undefined
  const jobs = [...(remote.data?.jobs ?? [])].sort((a, b) => Date.parse(a.appointmentAt) - Date.parse(b.appointmentAt))
  const open = jobs.filter(b => !['completed', 'cancelled'].includes(b.status))
  const today = bangkokDate(now)
  const todays = open.filter(b => bangkokDate(Date.parse(b.schedule!.departureAt)) === today || !!b.startedAt)
  const future = remote.data?.future ?? []
  const missed = remote.data?.missed ?? []
  const history = remote.data?.history ?? []
  const historyTrip = screen === 'history' && params.has('trip') ? history.find(trip => trip.id === params.get('trip')) : undefined
  const activeJob = open.find(b => !!b.startedAt)
  const laterJob = screen === 'details' && params.has('booking') ? future.find(b => b.id === params.get('booking')) : undefined
  const selected = params.has('booking') ? jobs.find(b => b.id === params.get('booking')) ?? laterJob : screen === 'status' ? activeJob : activeJob || todays[0] || open[0]
  // A trip on a later day can be viewed but not started or reported until its day.
  const laterDay = !!selected && selected === laterJob
  const current = selected ? driverStage(selected) : 'assigned'
  const currentIndex = driverStages.indexOf(current)
  const next = driverStages[currentIndex + 1]
  const toHome = selected?.direction === 'TO_HOME'
  const nextAction = { assigned: 'เริ่มงาน', started: 'ออกจากต้นทางไปรับผู้ป่วย', going_to_pickup: 'รับผู้ป่วยขึ้นรถแล้ว', patient_onboard: toHome ? 'ออกเดินทางกลับบ้าน' : 'ออกเดินทางไปโรงพยาบาล', going_to_hospital: toHome ? 'ส่งผู้ป่วยถึงบ้านแล้ว' : 'ส่งถึงโรงพยาบาลแล้ว', delivered: '' }[current]
  const modalBooking = confirmation ? jobs.find(b => b.id === confirmation.id) : undefined
  const startBlocked = current === 'assigned' && !!activeJob && activeJob.id !== selected?.id
  const confirmationBlocked = confirmation?.stage === 'assigned' && !!activeJob && activeJob.id !== confirmation.id
  const stale = !!confirmation && (!modalBooking || driverStage(modalBooking) !== confirmation.stage || modalBooking.revision !== confirmation.revision || modalBooking.executionVersion !== confirmation.executionVersion || effectiveIdentity !== confirmation.driverId || confirmationBlocked)
  // The place that matters now: the collection point until the patient is on board, then the destination.
  const atHospital = ['patient_onboard', 'going_to_hospital', 'delivered'].includes(current) !== toHome
  const homePinned = selected?.details?.pickup?.latitude !== undefined && selected.details.pickup.longitude !== undefined
  const mapBooking = jobs.find(b => b.id === mapId?.id) ?? future.find(b => b.id === mapId?.id)
  // What the open map shows: the hospital only on a trip home, whose first stop it is (FR-058).
  const mapHospital = mapId?.target === 'hospital'
  const mapPoint = mapHospital ? mapBooking?.hospitalPoint && { x: 50, y: 50, label: mapBooking.details?.hospital ?? '', ...mapBooking.hospitalPoint } : mapBooking?.details?.pickup
  const mapTitle = mapHospital ? 'โรงพยาบาลที่ไปรับ' : mapBooking?.direction === 'TO_HOME' ? 'บ้านผู้ป่วย' : 'จุดรับผู้ป่วย'
  async function confirmTrip() {
    if (!confirmation || !modalBooking || stale || submitting.current || remote.loading) return
    submitting.current = true; setBusy(true); setError('')
    try {
      await driverCommand(modalBooking, nextDriverCommand(confirmation.stage))
      setConfirmation(null); remote.reload(); setNotice('บันทึกสถานะงานแล้ว')
      navigate(confirmation.stage === 'going_to_hospital' ? '/driver/history' : `/driver/status?booking=${encodeURIComponent(confirmation.id)}`)
    } catch (error) { setError(driverError(error)) }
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
      const popup = incidentPopup
      const command = popup === 'report' ? 'REPORT_INCIDENT' : popup === 'resolve' ? 'RESOLVE_INCIDENT' : 'FAILED_PICKUP'
      await driverCommand(selected, command, failedReason.trim())
      setIncidentPopup(null)
      remote.reload(); setNotice(popup === 'report' ? 'รายงานเหตุขัดข้องแล้ว แก้ไขเองได้แล้วกด แก้ไขแล้ว เดินทางต่อ หรือติดต่อเจ้าหน้าที่จัดรถ' : popup === 'resolve' ? 'บันทึกการแก้ไขเหตุขัดข้องแล้ว เดินทางต่อได้' : 'รายงานรับไม่ได้แล้ว ทรัพยากรยังไม่พร้อมจนกว่าเจ้าหน้าที่จะยืนยัน')
      if (!popup || screen !== 'status') navigate(screen === 'failed-pickup' ? '/driver/history' : `/driver/status?booking=${encodeURIComponent(selected.id)}`)
    } catch (error) { setError(driverError(error)) }
    finally { submitting.current = false; setBusy(false) }
  }
  // FR-021: two trips may be planned close together; tell the driver on the first one to leave early.
  function earlyNote(b: Booking) {
    const following = closeNextTrip(b, [...jobs, ...future])
    return following && <p className="driver-early-note" role="note"><ServiceSymbol kind="clock" /><span><strong className="driver-early-title">{b.startedAt ? 'มีงานต่อทันที' : 'ออกรถงานนี้ให้เร็วขึ้น'}</strong> <span className="driver-early-line">ต้องส่งผู้ป่วยให้เสร็จก่อน <strong>{dispatchTime(following.leaveBy)} น.</strong></span> <span className="driver-early-line">เพื่อไปรับ <span>{following.trip.patientName}</span> <span>({following.trip.direction === 'TO_HOME' ? 'รับที่ รพ.' : 'นัด'} {dispatchTime(following.trip.appointmentAt)} น.) ต่อ</span></span></span></p>
  }
  function tripCard(b: Booking, primary = false) {
    const active = !!b.startedAt
    return <DriverTripCard key={b.id} state={driverLabel(driverStage(b), b.direction)} reference={b.id} pickupAt={b.schedule!.pickupAt} note={earlyNote(b)}
      className={`${b.status === 'cancelled' ? 'is-cancelled' : ''} ${active ? 'is-active' : ''} ${primary ? 'is-primary' : ''}`}>
      {b.status === 'cancelled' && b.cancellation?.reason && <p className="driver-helper">เหตุผล: {b.cancellation.reason}</p>}
      <DestinationRevisionSummary revision={b.destinationRevision} /><p className="driver-patient-name"><ServiceSymbol kind="person" />{b.patientName}</p><DirectionLabel direction={b.direction} />{b.direction === 'TO_HOME'
        ? <dl><div><dt>รับที่</dt><dd>{b.details?.hospital || 'ไม่มีข้อมูลโรงพยาบาล'}</dd></div><div><dt>ส่งที่บ้าน</dt><dd>{b.details?.pickup?.label || 'ไม่มีข้อมูลที่อยู่บ้าน'}</dd></div>{b.villageName && <div><dt>หมู่บ้าน</dt><dd>{b.villageName}</dd></div>}</dl>
        : <dl><div><dt>จุดรับ</dt><dd>{b.details?.pickup?.label || 'ไม่มีข้อมูลจุดรับ'}</dd></div>{b.villageName && <div><dt>หมู่บ้าน</dt><dd>{b.villageName}</dd></div>}<div><dt>ปลายทาง</dt><dd>{b.details?.hospital || 'ไม่มีข้อมูลโรงพยาบาล'}</dd></div><div><dt>เวลานัด</dt><dd>{dispatchTime(b.appointmentAt)} น.</dd></div></dl>}
      <BookingButton className="driver-button" secondary={!primary} onClick={() => navigate(`/driver/${active && primary ? 'status' : 'details'}?booking=${encodeURIComponent(b.id)}`, { state: { from: pathname + locationSearch } })}>{active && primary ? 'ติดตามสถานะงาน' : primary ? 'ดูรายละเอียดงาน' : 'ดูรายละเอียด'} <span aria-hidden="true">→</span></BookingButton>
    </DriverTripCard>
  }
  if (!['dashboard', 'details', 'status', 'history', 'failed-pickup'].includes(screen)) return <Navigate to="/driver" replace />
  const title = { dashboard: 'งานวันนี้', details: 'รายละเอียดงาน', status: 'สถานะงาน', history: 'ประวัติงาน', 'failed-pickup': 'สถานะงาน' }[screen]
  const report = {
    'failed-pickup': { heading: 'รับผู้ป่วยไม่ได้', helper: 'รายงานได้เฉพาะก่อนได้รับผู้ป่วยขึ้นรถ การยกเลิกไม่ปล่อยความพร้อมรถหรือคนขับทันที', label: 'เหตุผลที่รายงาน', submit: 'ยืนยันรายงานรับไม่ได้' },
  }[screen]
  return <div className={`driver-shell ${sidebarCollapsed ? 'driver-sidebar-collapsed' : ''}`}><a className="skip-link" href="#driver-main">ข้ามไปยังเนื้อหา</a>

    <aside className="dispatch-sidebar driver-sidebar" id="driver-sidebar"><div className="dispatch-sidebar-tools"><MunicipalLogo /></div><div className="workspace-nav-heading">ระบบรับส่งผู้ป่วย</div><p className="workspace-role-label">คนขับรถ</p><ResponsiveNavigation footer={<StaffSidebarProfile />} id="driver-navigation" className="driver-nav" label="เมนูคนขับ">{[['/driver', '▦', 'งานวันนี้'], ['/driver/status', '◉', 'สถานะงาน'], ['/driver/history', '▤', 'ประวัติ']].map(([path, icon, label]) => <NavLink end key={path} to={path} aria-label={label} title={path === '/driver/status' && activeJob ? 'สถานะงาน · มีงานกำลังดำเนินการ' : label} className={({ isActive }) => isActive || path === '/driver' && screen === 'details' || path === '/driver/status' && screen === 'failed-pickup' ? 'active' : ''}><ServiceSymbol kind={icon === '▦' ? 'home' : icon === '◉' ? 'route' : 'history'} /><span>{label}</span>{path === '/driver/status' && activeJob && <i className="driver-status-indicator" role="img" aria-label="มีงานกำลังดำเนินการ" />}</NavLink>)}</ResponsiveNavigation><button type="button" className="dispatch-sidebar-toggle" aria-label={sidebarCollapsed ? 'ขยายเมนูด้านข้าง' : 'ย่อเมนูด้านข้าง'} title={sidebarCollapsed ? 'ขยายเมนูด้านข้าง' : 'ย่อเมนูด้านข้าง'} aria-expanded={!sidebarCollapsed} aria-controls="driver-sidebar" onClick={() => setSidebarCollapsed(value => !value)}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d={sidebarCollapsed ? 'm5 6 6 6-6 6m8-12 6 6-6 6' : 'm11 6-6 6 6 6m8-12-6 6 6 6'} /></svg></button>
      <StaffSidebarProfile />
    </aside>
    <main tabIndex={-1} id="driver-main" className={`driver-${screen}-page`} ref={main}><header className="driver-header">{screen === 'details' && <Link className="driver-back-link" to={detailsReturn}><span aria-hidden="true">←</span> กลับหน้าก่อนหน้า</Link>}{screen === 'dashboard' && <p>งานรับส่งผู้ป่วย</p>}<div className="driver-header-row"><div className="driver-header-title"><h1 tabIndex={-1}>{title}</h1><p className="driver-header-subtitle">{screen === 'dashboard' ? `งานที่ได้รับมอบหมาย • ${todays.length} งาน` : screen === 'history' ? `งานรับส่งที่เสร็จสิ้นแล้ว • ${history.length} งาน` : selected ? `${selected.id} • ${selected.status === 'cancelled' ? 'ยกเลิกแล้ว' : screen === 'details' && current === 'assigned' ? `นัดรับ ${dispatchTime(selected.schedule!.pickupAt)} น.` : driverLabel(current, selected.direction)}` : screen === 'status' ? 'ยังไม่มีงานที่เริ่มแล้ว' : 'เลือกงานที่ได้รับมอบหมาย'}</p></div><div className="driver-refresh">{remote.updatedAt && <p className="driver-updated-at" title={`อัปเดตอัตโนมัติทุก ${DRIVER_REFRESH_MS / 1000} วินาที`}><i aria-hidden="true" />อัปเดตล่าสุด {dispatchTime(new Date(remote.updatedAt).toISOString())} น.</p>}<RefreshIconButton disabled={busy || remote.loading} busy={remote.loading} onClick={remote.reload} /></div></div></header>
      <div className="driver-content">
{remote.loading && !remote.data && <Loading page>กำลังโหลดข้อมูล…</Loading>}<WaitingLayer loading={remote.loading && !!remote.data} />{remote.error && <p role="alert" className="driver-error">{remote.error}</p>}
        <Toast className="app-toast-above-nav" message={notice} onClose={() => setNotice('')} />
        {!driver ? <section className="driver-card driver-empty"><h2>บัญชีนี้ยังไม่พร้อมใช้งาน</h2><p>กรุณาติดต่อเจ้าหน้าที่จัดรถเพื่อตรวจสอบบัญชี</p></section> : <>
          {(screen === 'history' ? remote.more.history : remote.more.jobs) && <div className="driver-notice"><p>แสดงเฉพาะรายการที่โหลดแล้ว</p><BookingButton secondary disabled={remote.loading || busy} onClick={() => remote.loadMore(screen === 'history' ? 'history' : 'jobs')}>{screen === 'history' ? 'โหลดประวัติเพิ่มเติม' : 'โหลดงานเพิ่มเติม'}</BookingButton></div>}
          {screen === 'dashboard' && <><div className="driver-grid driver-today-grid"><section><div className="driver-section-heading"><h2>งานที่ต้องทำ</h2>{todays.some(b => !!b.startedAt) && <span className="driver-badge active">● กำลังดำเนินการ</span>}</div>{todays.length ? tripCard(todays.find(b => !!b.startedAt) || todays[0], true) : <div className="driver-card driver-empty"><ServiceSymbol kind="check" /><h3>ไม่มีงานรับส่งวันนี้</h3><p>งานใหม่จะแสดงที่นี่เมื่อเจ้าหน้าที่มอบหมาย</p></div>}</section>{todays.length > 1 && <section><h2>งานถัดไป</h2>{todays.filter(b => b.id !== (todays.find(b => !!b.startedAt) || todays[0]).id).map(b => tripCard(b))}</section>}</div>{missed.length > 0 && <section className="driver-missed"><h2>งานที่เลยวันนัด</h2><p className="driver-helper">ยังไม่ได้เริ่มงานและเลยวันนัดแล้ว เจ้าหน้าที่จัดรถจะปิดงานนี้ ไม่ต้องดำเนินการ</p><div className="driver-grid">{missed.map(trip => <DriverTripCard key={trip.id} state="เลยวันนัด — รอเจ้าหน้าที่ปิดงาน" reference={trip.reference} pickupAt={trip.pickupAt} date={dispatchDate(trip.pickupAt)} className="is-missed">
            <DirectionLabel direction={trip.direction} />
            <dl><div><dt>หมู่บ้าน</dt><dd>{villageLabel(trip)}</dd></div><div><dt>โรงพยาบาล</dt><dd>{trip.hospitalName}</dd></div></dl>
          </DriverTripCard>)}</div></section>}<section className="driver-future"><h2>งานวันอื่น</h2><DriverFutureTrips trips={future} now={now} more={remote.more.future ? { busy: remote.loading || busy, load: () => remote.loadMore('future') } : null} card={job => tripCard(job)} />
          </section></>}
          {screen === 'history' && (historyTrip
            ? <><Link className="driver-back-link driver-history-back" to="/driver/history"><span aria-hidden="true">←</span> กลับไปประวัติงาน</Link><DriverHistoryDetails trip={historyTrip} /></>
            : params.has('trip') ? <section className="driver-card driver-empty"><h2>ไม่พบงานนี้ในประวัติที่โหลด</h2><Link to="/driver/history">กลับไปประวัติงาน</Link></section>
            : <DriverHistoryList trips={history} />)}
          {report && <section className="driver-failed"><h2>{report.heading}</h2><p className="driver-helper">{report.helper}</p><div className="driver-card"><h3>หมายเลขงาน</h3><p>{selected?.id || 'ไม่พบงาน'}</p></div><form onSubmit={event => { event.preventDefault(); void submitReport() }}><label className="booking-field">{report.label}<FieldNeed /><textarea disabled={busy} required maxLength={1000} value={failedReason} onChange={event => setFailedReason(event.target.value)} /></label>{error && <p role="alert" className="driver-error">{error}</p>}<BookingButton danger type="submit" className="driver-button" disabled={busy || remote.loading || !selected || !failedReason.trim() || (screen === 'failed-pickup' && current !== 'going_to_pickup')}>{busy ? <Busy>กำลังบันทึก…</Busy> : report.submit}</BookingButton></form><BookingButton secondary className="driver-button" disabled={busy} onClick={() => navigate(`/driver/status?booking=${selected?.id || ''}`)}>กลับไปที่งาน</BookingButton></section>}
          {['details', 'status'].includes(screen) && (!selected ? <section className="driver-card driver-empty"><h2>{screen === 'status' ? 'ยังไม่มีงานที่เริ่มแล้ว' : params.has('booking') ? 'ไม่พบงานที่มอบหมายให้คนขับนี้' : 'ยังไม่มีงานที่ได้รับมอบหมาย'}</h2><Link className="booking-button booking-secondary booking-link-button driver-button" to="/driver">กลับไปดูงานวันนี้</Link></section> : <>
            {earlyNote(selected)}{screen !== 'details' && ['assigned', 'started'].includes(current) && <p className="driver-helper driver-origin">ต้นทางที่ยืนยัน: {selected.originName || 'ไม่พบชื่อต้นทาง กรุณาติดต่อเจ้าหน้าที่จัดรถ'}</p>}{(selected.status === 'cancelled' || laterDay) && (selected.incidentOpen ? <p className="driver-error" role="status">มีเหตุขัดข้อง หากแก้ไขแล้ว กด แก้ไขแล้ว เดินทางต่อ หากแก้ไขไม่ได้ กรุณาติดต่อเจ้าหน้าที่จัดรถ</p> : selected.resourceHold && <p className="driver-error" role="status">มีเหตุขัดข้องหรือระงับความพร้อม กรุณารอเจ้าหน้าที่จัดรถ</p>)}{screen === 'details' && <DriverTripDetails booking={selected} onMap={target => setMapId({ id: selected.id, target })} />}
            {selected.status === 'cancelled' && <section className="driver-card"><h2>ยกเลิกแล้ว</h2><p>{selected.cancellation?.reason}</p></section>}{screen === 'status' && selected.status !== 'cancelled' && <div className="driver-grid"><section><h2>สถานะปัจจุบัน</h2><div className="driver-card driver-current"><span className="driver-step-count">ขั้นตอนที่ {currentIndex + 1} จาก {driverStages.length}</span><h3>{driverLabel(current, selected.direction)}</h3><p className="driver-current-person">{selected.patientName}</p><DirectionLabel direction={selected.direction} /><div className="driver-trip-time-range" role="group" aria-label="ช่วงเวลางานตามแผน">{(() => {
              const { departureAt, pickupAt, arrivalAt } = selected.schedule!
              // Both times in the order they happen. A trip home ends after the chosen collection time, not before it.
              const [from, to]: [string, string][] = toHome
                ? ['assigned', 'started'].includes(current) ? [['ออกจากต้นทางตามแผน', departureAt], ['เวลาที่ให้ไปรับ', pickupAt]] : [['เวลาที่ให้ไปรับ', pickupAt], ['ถึงบ้านตามแผน', arrivalAt]]
                : [current === 'going_to_pickup' ? ['รับผู้ป่วยตามแผน', pickupAt] : ['patient_onboard', 'going_to_hospital', 'delivered'].includes(current) ? ['ถึงโรงพยาบาลตามแผน', arrivalAt] : ['ออกจากต้นทางตามแผน', departureAt], ['เวลานัดหมาย', selected.appointmentAt]]
              return <><div><span>{from[0]}</span><time dateTime={from[1]}>{dispatchTime(from[1])} น.</time></div><span className="driver-trip-time-arrow" aria-hidden="true">→</span><div><span>{to[0]}</span><time dateTime={to[1]}>{dispatchTime(to[1])} น.</time></div></>
            })()}</div><div className="driver-current-location"><ServiceSymbol kind={atHospital ? 'hospital' : toHome ? 'home' : 'pin'} /><div><span>{atHospital ? toHome ? 'รับที่โรงพยาบาล' : 'โรงพยาบาล' : toHome ? 'บ้านผู้ป่วย' : 'จุดรับผู้ป่วย'}</span><strong>{atHospital ? selected.details?.hospital || 'ไม่มีข้อมูล' : selected.details?.pickup?.label || (toHome ? 'ไม่มีข้อมูลที่อยู่บ้าน' : 'ไม่มีข้อมูลจุดรับ')}</strong></div></div>{(toHome ? current !== 'delivered' : ['assigned', 'started', 'going_to_pickup'].includes(current)) && <div className="driver-quick-actions">{selected.details?.phone && <a className="driver-contact-action" href={`tel:${selected.details.phone.replace(/[^0-9+]/g, '')}`}><ServiceSymbol kind="phone" />โทรหาผู้ติดต่อ</a>}{(!toHome || (atHospital ? selected.hospitalPoint : homePinned)) && <BookingButton secondary className="driver-button" onClick={() => setMapId({ id: selected.id, target: toHome && atHospital ? 'hospital' : 'home' })}><ServiceSymbol kind="pin" />{!toHome ? 'ดูจุดรับ' : atHospital ? 'ดูแผนที่โรงพยาบาล' : 'ดูแผนที่บ้าน'}</BookingButton>}</div>}{toHome && !atHospital && current !== 'delivered' && !homePinned && <p className="driver-helper">ไม่มีหมุดแผนที่ของบ้าน กรุณาโทรถามทาง</p>}{next && <p className="driver-next">ขั้นตอนถัดไป · {driverLabel(next, selected.direction)}</p>}</div><Link className="driver-detail-link" to={`/driver/details?booking=${encodeURIComponent(selected.id)}`} state={{ from: pathname + locationSearch }}>ดูรายละเอียดงาน →</Link></section><section><h2>ความคืบหน้าของงาน</h2><ol className="driver-card driver-timeline">{driverStages.map((stage, index) => <li key={stage} className={index <= currentIndex ? index === currentIndex ? 'current' : 'done' : ''} aria-current={index === currentIndex ? 'step' : undefined}><span aria-hidden="true">{index < currentIndex ? '✓' : index === currentIndex ? '●' : index + 1}</span><div>{driverLabel(stage, selected.direction)}{selected.driverProgress?.events.find(e => e.stage === stage) && <small>{dispatchDate(selected.driverProgress.events.find(e => e.stage === stage)!.at)} · {dispatchTime(selected.driverProgress.events.find(e => e.stage === stage)!.at)}</small>}</div></li>)}</ol></section></div>}
            
            {selected.status !== 'cancelled' && !laterDay && <div className="driver-exceptions">{selected.incidentOpen ? <p className="driver-error" role="status">มีเหตุขัดข้อง หากแก้ไขแล้ว กด แก้ไขแล้ว เดินทางต่อ หากแก้ไขไม่ได้ กรุณาติดต่อเจ้าหน้าที่จัดรถ</p> : selected.resourceHold && <p className="driver-error" role="status">มีเหตุขัดข้องหรือระงับความพร้อม กรุณารอเจ้าหน้าที่จัดรถ</p>}{screen === 'status' && selected.status === 'in_transit' && current === 'going_to_pickup' && <BookingButton secondary className="driver-button driver-incident-button" disabled={busy || remote.loading} onClick={() => { setFailedReason(''); setError(''); navigate(`/driver/failed-pickup?booking=${selected.id}`) }}>รับผู้ป่วยไม่ได้</BookingButton>}{selected.incidentOpen
              ? <BookingButton className="driver-button" disabled={busy || remote.loading} onClick={() => { setFailedReason(''); setError(''); setIncidentPopup('resolve') }}>แก้ไขแล้ว เดินทางต่อ</BookingButton>
              : <BookingButton secondary className="driver-button driver-incident-button" disabled={busy || remote.loading} onClick={() => { setFailedReason(''); setError(''); setIncidentPopup('report') }}>รายงานเหตุขัดข้อง</BookingButton>}</div>}
            <div className="driver-action">{laterDay && <p className="driver-helper" role="status">เริ่มงานได้ในวันเดินทาง ({dispatchDate(selected.schedule!.departureAt)})</p>}{startBlocked && !laterDay && <p className="driver-helper" role="status">กรุณาจบงาน {activeJob!.id} ก่อนเริ่มงานใหม่ · <Link to="/driver/status">กลับไปงานที่กำลังทำ</Link></p>}{selected.status === 'cancelled' ? <Link className="driver-button booking-button" to="/driver/history">ดูประวัติงาน</Link> : screen === 'details' ? <BookingButton className="driver-button" disabled={busy || remote.loading || laterDay || (current === 'assigned' && (startBlocked || !!selected.incidentOpen || !!selected.resourceHold))} onClick={() => current === 'assigned' ? requestUpdate() : navigate(`/driver/status?booking=${encodeURIComponent(selected.id)}`)}>{current === 'assigned' ? 'เริ่มงาน' : 'ดูสถานะงาน'}</BookingButton> : next ? <BookingButton className="driver-button" disabled={busy || remote.loading || !!selected.incidentOpen || !!selected.resourceHold || startBlocked} onClick={requestUpdate}>{nextAction}</BookingButton> : <Link className="driver-button booking-button" to="/driver/history">ดูประวัติงาน</Link>}</div>

          </>)}
        </>}
      </div>
    </main>

    {confirmation && <BookingModal title="ยืนยันการอัปเดตสถานะ" className="driver-modal" onClose={() => { if (!submitting.current) { setConfirmation(null); setError('') } }}>{modalBooking && <p className="driver-modal-job">{modalBooking.id} · {modalBooking.patientName}</p>}<p className="driver-helper">สถานะปัจจุบัน</p><strong>{driverLabel(confirmation.stage, modalBooking?.direction)}</strong><p className="driver-arrow" aria-hidden="true">↓</p><h3>{driverLabel(driverStages[driverStages.indexOf(confirmation.stage) + 1], modalBooking?.direction)}</h3>{(error || stale) && <p role="alert" className="driver-error">{error || (confirmationBlocked ? `กรุณาจบงาน ${activeJob!.id} ก่อนเริ่มงานใหม่` : 'งานหรือสถานะเปลี่ยนแล้ว กรุณาปิดหน้าต่างและตรวจสอบข้อมูลล่าสุด')}</p>}<BookingButton className="driver-button" disabled={stale || busy || remote.loading} onClick={() => void confirmTrip()}>{busy ? <Busy>กำลังบันทึก…</Busy> : 'ยืนยันการอัปเดต'}</BookingButton><BookingButton className="driver-button" secondary disabled={busy} data-initial-focus onClick={() => setConfirmation(null)}>ยกเลิก</BookingButton></BookingModal>}
    {incidentPopup && selected && (() => {
      const resolve = incidentPopup === 'resolve'
      const close = () => { if (!submitting.current) { setIncidentPopup(null); setError('') } }
      return <BookingModal title={resolve ? 'แก้ไขแล้ว เดินทางต่อ' : 'รายงานเหตุขัดข้อง'} className="driver-modal driver-incident-modal" onClose={close}>
        <p className="driver-modal-job">{selected.reference ?? selected.id} · {selected.patientName}</p>
        <p className="driver-helper">{resolve ? 'บันทึกว่าแก้ไขปัญหาแล้วและเดินทางต่อจากขั้นตอนเดิม เจ้าหน้าที่จัดรถจะเห็นบันทึกนี้ในประวัติงาน' : 'รายงานปัญหาการรับส่ง ไม่ต้องกรอกข้อมูลทางการแพทย์ หากแก้ไขเองได้ กด แก้ไขแล้ว เดินทางต่อ ภายหลัง หากแก้ไขไม่ได้ กรุณาติดต่อเจ้าหน้าที่จัดรถ'}</p>
        <form id="driver-incident-form" onSubmit={event => { event.preventDefault(); void submitReport() }}><label className="booking-field">{resolve ? 'แก้ไขอย่างไร' : 'เหตุผลที่รายงาน'}<FieldNeed /><textarea data-initial-focus disabled={busy} required maxLength={1000} rows={4} value={failedReason} onChange={event => setFailedReason(event.target.value)} /></label></form>
        {error && <p role="alert" className="driver-error">{error}</p>}
        <BookingButton danger={!resolve} type="submit" form="driver-incident-form" className="driver-button" disabled={busy || remote.loading || !failedReason.trim() || (resolve && !selected.incidentOpen)}>{busy ? <Busy>กำลังบันทึก…</Busy> : resolve ? 'ยืนยันแก้ไขแล้ว เดินทางต่อ' : 'ยืนยันรายงานเหตุขัดข้อง'}</BookingButton>
        <BookingButton secondary className="driver-button" disabled={busy} onClick={close}>ยกเลิก</BookingButton>
      </BookingModal>
    })()}
    {mapId && <BookingModal title={mapTitle} className="driver-modal driver-map-modal" onClose={() => setMapId(null)} footer={mapPoint?.latitude !== undefined && mapPoint.longitude !== undefined ? <DriverNavigation key={`${mapId.id}:${mapId.target}`} latitude={mapPoint.latitude} longitude={mapPoint.longitude} target={mapHospital ? 'โรงพยาบาล' : mapBooking?.direction === 'TO_HOME' ? 'บ้าน' : 'จุดรับ'} /> : undefined}>{mapPoint ? <><p>{mapPoint.label}</p>{mapPoint.latitude !== undefined && mapPoint.longitude !== undefined ? <><p className="driver-helper">แผนที่แสดง{mapTitle} · เปิด Google Maps เพื่อดูเส้นทางจากตำแหน่งของคุณ</p><PickupMap value={mapPoint} locationName={mapTitle} /></> : <p className="driver-helper">ไม่มีหมุดแผนที่ เวลารับเป็นค่าประมาณ กรุณาโทรถามทางก่อนออกรถ</p>}</> : <p>ไม่พบข้อมูล{mapTitle}ของงานนี้</p>}</BookingModal>}
  </div>
}
