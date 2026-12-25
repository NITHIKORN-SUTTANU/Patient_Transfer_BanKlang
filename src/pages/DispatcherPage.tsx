import { Busy, Loading } from '../components/Loading'
import { FieldNeed } from '../components/BookingUI'
import { MunicipalLogo } from '../components/MunicipalLogo'
import { useMunicipality } from '../services/municipality'
import { ResponsiveNavigation } from '../components/ResponsiveNavigation'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Link, NavLink, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router'
import type { Booking } from '../data/seed'
import { bangkokDate } from '../services/booking'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import { ScheduleSummary } from '../components/DispatchAssignment'
import { ApiDispatchAssignment } from '../components/ApiDispatchAssignment'
import { MonthlyReportExport } from '../components/MonthlyReportExport'
import {DailyManifestExport} from '../components/DailyManifestExport'
import { DispatcherOperations } from '../components/DispatcherOperations'
import { HeldTrips, ResourceReadyDialog } from '../components/ResourceReady'
import type { ResourceHold } from '../services/dispatcherApi'
import { WaitingLayer } from '../components/WaitingLayer'
import { bookingCommand, bookingStatusLabel, expiredLabel, combinedStatusLabels, dispatcherError, EXPIRED_REASON, hasStartedTrip, isLateWaiting, isPastAppointment, useDispatcherData } from '../services/dispatcherApi'
import { INTERACTIVE_DEMO_DATABASE_KEY, useInteractiveDemo } from '../services/interactiveDemo'
import { createSeedState } from '../data/seed'

import { DispatcherPickupMap } from '../components/DispatcherPickupMap'
import { DispatchButton, DispatchModal } from '../components/DispatcherUI'
import { ServiceTable } from '../components/ServiceTable'
import { ServiceSymbol } from '../components/ServiceSymbol'
import { StaffSidebarProfile } from '../components/StaffSidebarProfile'
import { PossibleDuplicates } from '../components/SameDayBookings'
import { PaginationControls } from '../components/PaginationControls'
import { copyToClipboard } from '../services/clipboard'
import { VehicleTimelineView } from '../components/VehicleTimelineView'
import { DailyDispatchMapView } from '../components/DailyDispatchMapView'
import { departureMinutesLate } from '../domain/urgentWork'
import { UrgentWork } from '../components/UrgentWork'
import { MissedMessages } from '../components/MissedMessages'
import { DispatchCalendarView } from '../components/DispatchCalendarView'
import { DateFilterButton } from '../components/DateFilterButton'
import { AssistanceBadges } from '../components/AssistanceBadges'
import { DirectionLabel } from '../components/DirectionLabel'
import { CallContact, ExpireButton, StatusBadge, TripActions, TripPerson, TripWhen, type TripCardActions } from '../components/TripCard'
import { staffWording } from '../services/bookingWording'
import { formatPhone } from '../services/booking'
import {
  bangkokClockFromMs,
  bangkokDateFromMs,
  computeBackwardBlockedWindow,
  isNonTerminalBooking,
  parseVehicleCapabilities,
  type CapacityVehicleInput,
} from '../domain/capacity'
import { resourceStatus, type ResourceAttention, type ResourceStatusKind } from '../domain/resourceStatus'
import '../booking.css'
import '../dispatcher.css'
import { RefreshIconButton } from '../components/RefreshIconButton'

const nav = [{ path: '/dispatcher', label: 'แดชบอร์ดงานรับส่ง' }, { path: '/dispatcher/assignment', label: 'จัดรถและคนขับ' }, { path: '/dispatcher/tracking', label: 'ติดตามงานรับส่ง' }]
const headers = { dashboard: ['ภาพรวมงานรับส่ง', 'ตรวจสอบคำขอ จัดรถ และติดตามการเดินทาง'], assignment: ['จัดรถและคนขับ', 'เลือกงาน ตรวจสอบเวลาและทรัพยากร ก่อนยืนยันการมอบหมาย'], tracking: ['ติดตามงานรับส่ง', 'ดูความคืบหน้าและรายละเอียดของงานที่มอบหมายแล้ว'] }
const dispatchStatus = (booking: Booking) => bookingStatusLabel(booking)
const AUTO_REFRESH_MS = 25_000
const tripDay = (b: Booking) => bangkokDateFromMs(Date.parse(b.schedule?.pickupAt || b.appointmentAt))
const tripWindow = (b: Booking) => computeBackwardBlockedWindow(b.appointmentAt, { hospitalName: b.details?.hospital, existingSchedule: b.schedule, direction: b.direction })
const driverOrder: ResourceStatusKind[] = ['working', 'incident', 'check', 'late', 'later', 'free', 'done', 'dayoff', 'inactive']
// The toast offers undo for 5 s; the server accepts undo for 15 s (FR-024), leaving room for slow networks.
const APPROVAL_UNDO_TOAST_MS = 5_000
// Called from the approval handler (not during render).
const undoDeadline = () => Date.now() + APPROVAL_UNDO_TOAST_MS
const DASHBOARD_VIEW_KEY = 'dispatcher.dashboardView'
type DashboardView = 'board' | 'map' | 'calendar'
const dashboardViews: [DashboardView, string][] = [['board', 'มุมมองตารางงาน'], ['map', 'มุมมองแผนที่รายวัน'], ['calendar', 'มุมมองปฏิทิน']]
// After final assignment a booking is a trip: it is tracked and operated from one dialog.
const isTripBooking = (booking: Booking) => !['REQUESTED', 'APPROVED', 'SCHEDULED', 'REJECTED'].includes(booking.apiStatus || '')
const tripSteps = (booking: Booking) => ['ออกรถ', 'รับผู้ป่วย', 'นำส่ง', staffWording(booking.direction).arriveShort]
// Visual trip progress derived only from the authoritative lifecycle status and Start Trip.
function TripProgress({ booking, labelled = false }: { booking: Booking; labelled?: boolean }) {
  const progress = tripProgress(booking)
  if (!progress) return null
  const names = tripSteps(booking)
  const steps = <ol className={`dispatch-trip-steps ${labelled ? 'is-labelled' : ''}`.trim()} aria-hidden="true">
    {names.map((step, index) => <li key={step} title={step} className={index < progress.done ? 'done' : index === progress.current ? 'current' : undefined}><i aria-hidden="true" /><span>{step}</span></li>)}
  </ol>
  if (labelled || progress.done >= names.length) return steps
  // Compact rows have no step labels, so name the step that matters next (the badge already carries the status).
  const caption = progress.current !== null ? `ตอนนี้: ${names[progress.current]}` : `ถัดไป: ${names[progress.done]}`
  return <>{steps}<span className="dispatch-trip-caption" aria-hidden="true">{caption}</span></>
}
function tripProgress(booking: Booking): { done: number; current: number | null } | null {
  switch (booking.apiStatus) {
    case 'ASSIGNED': return booking.startedAt ? { done: 0, current: 0 } : { done: 0, current: null }
    case 'PICKING_UP': return { done: 1, current: 1 }
    case 'PICKED_UP': return { done: 2, current: null }
    case 'IN_TRANSIT': return { done: 2, current: 2 }
    case 'COMPLETED': return { done: 4, current: null }
    default: return null
  }
}
// Days until the appointment, by Bangkok calendar date, so the nearest work stands out in the queues.
function CopyInlineButton({ value, subject }: { value: string; subject: string }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)
  useEffect(() => () => { if (timerRef.current !== null) window.clearTimeout(timerRef.current) }, [])
  async function handleCopy() {
    await copyToClipboard(value)
    setCopied(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setCopied(false), 2000)
  }
  return (
    <button
      type="button"
      className={`dispatch-copy-btn ${copied ? 'is-copied' : ''}`}
      title={copied ? 'คัดลอกแล้ว' : `คัดลอก${subject}`}
      onClick={() => void handleCopy()}
    >
      {copied ? 'คัดลอกแล้ว ✓' : 'คัดลอก'}
      <span className="sr-only"> {subject}</span>
    </button>
  )
}

function revealAssignmentCard(card: HTMLElement) {
  const list = card.parentElement!
  const listTop = list.getBoundingClientRect().top
  const cardBeforeScroll = card.getBoundingClientRect()
  if (cardBeforeScroll.top < listTop) {
    list.scrollTop += cardBeforeScroll.top - listTop
  } else if (cardBeforeScroll.bottom > listTop + list.clientHeight) {
    list.scrollTop += cardBeforeScroll.bottom - (listTop + list.clientHeight)
  }

  const demoBarHeight = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--demo-bar-height')) || 0
  const mobileHeaderHeight = window.matchMedia('(max-width: 767px)').matches
    ? document.getElementById('dispatcher-sidebar')?.offsetHeight ?? 0
    : 0
  const visibleTop = demoBarHeight + mobileHeaderHeight + 8
  const visibleBottom = window.innerHeight - 8
  const { top, bottom, height } = card.getBoundingClientRect()
  const scrollBy = top < visibleTop || height > visibleBottom - visibleTop
    ? top - visibleTop
    : Math.max(0, bottom - visibleBottom)
  if (scrollBy) window.scrollBy({ top: scrollBy, behavior: 'instant' })
}

export function DispatcherPage() {
  const municipality = useMunicipality()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { active: demoActive } = useInteractiveDemo()
  const screen = pathname.replace(/\/$/, '').split('/')[2] || 'dashboard'
  const remote = useDispatcherData(params.get('booking') ?? undefined)
  const catalogForDepot = remote.data?.catalog
  const mapDepot = useMemo(() => {
    const location = catalogForDepot?.locations.find(row => row.id === catalogForDepot.depotLocationId)
    return location && Number.isFinite(location.latitude) && Number.isFinite(location.longitude)
      ? { name: location.name, latitude: Number(location.latitude), longitude: Number(location.longitude) } : null
  }, [catalogForDepot])
  const state = remote.data?.state ?? createSeedState()
  const [busy, setBusy] = useState(false)
  // Approving straight from the list has no dialog to show progress in.
  const [quickSaving, setQuickSaving] = useState(false)
  const submitting = useRef(false)
  const [notice, setNotice] = useState<{ message: string; assignmentId?: string } | null>(null)
  const [readyHold, setReadyHold] = useState<ResourceHold | null>(null)
  const [error, setError] = useState('')
  const [quickApprovalError, setQuickApprovalError] = useState<{ bookingId: string; message: string } | null>(null)
  const [undoableApproval, setUndoableApproval] = useState<{ booking: Booking; endsAt: number } | null>(null)
  const [undoSecondsLeft, setUndoSecondsLeft] = useState(0)
  const [undoing, setUndoing] = useState(false)
  const [expiring, setExpiring] = useState<Booking | null>(null)
  const [expireError, setExpireError] = useState('')
  const [reason, setReason] = useState('')
  const [verifiedLatitude, setVerifiedLatitude] = useState('')
  const [verifiedLongitude, setVerifiedLongitude] = useState('')
  const [coordinatesOpen, setCoordinatesOpen] = useState(false)
  const [rejectionKind, setRejectionKind] = useState<'' | 'capacity' | 'other'>('')
  const [search, setSearch] = useState('')
  const [date, setDate] = useState('')
  const [trackingScope, setTrackingScope] = useState<'today' | 'all' | 'active' | 'incidents' | null>(null)
  const [filter, setFilter] = useState('')
  const [queuePage, setQueuePage] = useState(1)
  const [waitingPage, setWaitingPage] = useState(1)
  const monitoringFilterKey = `${search}|${date}|${trackingScope}|${filter}`
  const [monitoringPageState, setMonitoringPageState] = useState({ key: monitoringFilterKey, page: 1 })
  const monitoringPage = monitoringPageState.key === monitoringFilterKey ? monitoringPageState.page : 1
  const setMonitoringPage = (nextPage: number) => setMonitoringPageState({ key: monitoringFilterKey, page: nextPage })
  const [dashboardView, setDashboardView] = useState<DashboardView>(() => {
    try { return dashboardViews.find(([view]) => view === localStorage.getItem(DASHBOARD_VIEW_KEY))?.[0] ?? 'board' } catch { return 'board' }
  })
  const [chosenDate, setChosenDate] = useState<'ALL' | string | null>(null)
  // Remember only the dispatcher's explicit choice; shortcuts that jump to the queue do not change it.
  function chooseDashboardView(view: DashboardView) {
    setDashboardView(view)
    try { localStorage.setItem(DASHBOARD_VIEW_KEY, view) } catch { /* preference is optional */ }
  }
  function showRequestQueue() {
    setDashboardView('board')
    requestAnimationFrame(() => {
      const heading = document.getElementById('queue-title')
      heading?.focus({ preventScroll: true })
      heading?.scrollIntoView({ block: 'start' })
    })
  }
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const trackingSectionRef = useRef<HTMLElement>(null)
  const [readinessFeedback, setReadinessFeedback] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const main = useRef<HTMLElement>(null)
  function scrollToTrackingTop() {
    requestAnimationFrame(() => {
      const el = trackingSectionRef.current
      if (!el) return
      const wrap = el.querySelector<HTMLElement>('.service-table-wrap')
      if (wrap) wrap.scrollTop = 0
      const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
    })
  }
  const reloadRef = useRef(remote.silentReload)
  useEffect(() => { reloadRef.current = remote.silentReload }, [remote.silentReload])
  useEffect(() => {
    if (!notice || notice.assignmentId) return
    const timeout = window.setTimeout(() => setNotice(null), 5000)
    return () => window.clearTimeout(timeout)
  }, [notice])
  useEffect(() => {
    if (!readinessFeedback) return
    const timeout = window.setTimeout(() => setReadinessFeedback(''), 10000)
    return () => window.clearTimeout(timeout)
  }, [readinessFeedback])
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer) }, [])
  useEffect(() => {
    if (window.location.search.includes('focus=readiness')) return
    window.scrollTo(0, 0)
    main.current?.querySelector<HTMLHeadingElement>('h1')?.focus()
  }, [pathname])
  const today = bangkokDate(now)
  const queue = state.bookings.filter(b => b.status === 'pending')
    .sort((a, b) => Date.parse(a.appointmentAt) - Date.parse(b.appointmentAt) || a.id.localeCompare(b.id))
  const waiting = state.bookings.filter(b => b.status === 'approved' && !b.schedule)
    .sort((a, b) => Date.parse(a.appointmentAt) - Date.parse(b.appointmentAt) || a.id.localeCompare(b.id))
  // While assigning, trips past their day can only be closed, so they come last (FR-056).
  const pastIds = new Set(waiting.filter(b => isPastAppointment(b, now)).map(b => b.id))
  const assignable = [...waiting.filter(b => !pastIds.has(b.id)), ...waiting.filter(b => pastIds.has(b.id))]
  const assigned = state.bookings.filter(isTripBooking)
  const isActiveIncident = (b: Booking) => Boolean((b.incidentOpen || b.resourceHold) && !['COMPLETED', 'CANCELLED', 'REJECTED', 'ABORTED'].includes(b.apiStatus || ''))
  const activeIncidentBookings = state.bookings
    .filter(isActiveIncident)
    .sort((a, b) => Number(Boolean(b.incidentOpen)) - Number(Boolean(a.incidentOpen)) || Date.parse(a.schedule?.pickupAt || a.appointmentAt) - Date.parse(b.schedule?.pickupAt || b.appointmentAt))
  const inProgressTripsCount = assigned.filter(hasStartedTrip).length
  const todaysJobs = assigned.filter(b => bangkokDate(Date.parse((b.schedule?.pickupAt || b.appointmentAt))) === today)
  const completedTodayCount = todaysJobs.filter(b => b.status === 'completed').length
  const selectedId = params.get('booking')
  const selected = selectedId ? waiting.find(b => b.id === selectedId) : waiting.find(b => !pastIds.has(b.id))
  // The approval notice leads to this booking's scheduling; while that assignment form is open it has done its job
  // and must not cover the form's confirm actions in the bottom-right corner.
  const visibleNotice = notice?.assignmentId && screen === 'assignment' && selected?.id === notice.assignmentId ? null : notice
  const selectedCard = useRef<HTMLElement>(null)
  const modalBooking = state.bookings.find(b => b.id === selectedId)
  const modalRow = remote.data?.rows.find(row => row.id === selectedId)
  const modalVillage = remote.data?.catalog.villages?.find(village => village.id === modalRow?.villageId)?.name
  // A typed address has no point; the server estimates travel from the village (FR-015).
  const withoutPickupPoint = modalRow?.latitude == null || modalRow.longitude == null
  const dialog = params.get('dialog')
  const bookingDialogOpen = dialog === 'details' || dialog === 'tracking'
  const modalIsTrip = Boolean(bookingDialogOpen && modalBooking && isTripBooking(modalBooking))
  const assignmentToReveal = screen === 'assignment' && !dialog && selected?.id === selectedId ? selectedId : null
  useEffect(() => {
    if (!assignmentToReveal) return
    const frame = requestAnimationFrame(() => {
      if (selectedCard.current) revealAssignmentCard(selectedCard.current)
    })
    return () => cancelAnimationFrame(frame)
  }, [assignmentToReveal])
  const latitude = verifiedLatitude.trim() ? Number(verifiedLatitude) : NaN
  const longitude = verifiedLongitude.trim() ? Number(verifiedLongitude) : NaN
  const verifiedPickup = Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : undefined
  useEffect(() => {
    // Keep the read-only trip view live; pause while a decision dialog may hold unsaved input.
    if (busy || (dialog && dialog !== 'tracking')) return
    const onDemoStorage = (event: StorageEvent) => {
      if (event.key === INTERACTIVE_DEMO_DATABASE_KEY && !submitting.current) reloadRef.current()
    }
    if (demoActive) window.addEventListener('storage', onDemoStorage)
    const timer = window.setInterval(() => {
      if (!submitting.current && document.visibilityState === 'visible') {
        reloadRef.current()
      }
    }, AUTO_REFRESH_MS)
    return () => {
      window.clearInterval(timer)
      if (demoActive) window.removeEventListener('storage', onDemoStorage)
    }
  }, [busy, demoActive, dialog])
  const closeModal = () => {
    if (submitting.current) return
    setError('')
    setVerifiedLatitude('')
    setVerifiedLongitude('')
    setCoordinatesOpen(false)
    setParams(screen === 'assignment' && selectedId ? { booking: selectedId } : {}, { replace: true })
  }
  function openDetails(b: Booking) {
    setError('')
    setReason('')
    setRejectionKind('')
    setVerifiedLatitude('')
    setVerifiedLongitude('')
    setCoordinatesOpen(false)
    setParams({ booking: b.id, dialog: isTripBooking(b) ? 'tracking' : 'details' })
  }
  function openRejection() {
    if (!selectedId || submitting.current) return
    setError('')
    if (!dialog) { setReason(''); setRejectionKind('') }
    setVerifiedLatitude('')
    setVerifiedLongitude('')
    setCoordinatesOpen(false)
    setParams({ booking: selectedId, dialog: 'reject' }, { replace: true })
  }
  function checkApprovalPickup() {
    if (!withoutPickupPoint || verifiedPickup || (!verifiedLatitude.trim() && !verifiedLongitude.trim())) return true
    setError('กรุณาระบุละติจูดและลองจิจูดให้ถูกต้องทั้งสองค่า หรือเว้นว่างทั้งสองช่อง')
    setCoordinatesOpen(true)
    if (dialog === 'approve' && modalBooking) {
      setParams({ booking: modalBooking.id, dialog: 'details' }, { replace: true })
    } else {
      requestAnimationFrame(() => document.getElementById('verified-latitude')?.focus())
    }
    return false
  }
  function openApprovalConfirmation() {
    if (!modalBooking || !checkApprovalPickup()) return
    setError('')
    setParams({ booking: modalBooking.id, dialog: 'approve' }, { replace: true })
  }
  function returnToApprovalDetails() {
    if (!modalBooking || submitting.current) return
    setError('')
    setParams({ booking: modalBooking.id, dialog: 'details' }, { replace: true })
  }
  async function decide(decision: 'approved' | 'rejected', booking = modalBooking, quick = false) {
    const inDialog = !quick && Boolean(dialog)
    if (booking?.status !== 'pending' || submitting.current || remote.loading) return
    if (decision === 'rejected' && !rejectionKind) { setError('กรุณาเลือกสาเหตุที่ปฏิเสธ'); document.getElementById('rejection-capacity')?.focus(); return }
    if (decision === 'rejected' && !reason.trim()) { setError('กรุณาระบุเหตุผลการปฏิเสธ'); document.getElementById('rejection-reason')?.focus(); return }
    const confirming = inDialog && decision === 'approved' && dialog === 'approve'
    if (confirming && !checkApprovalPickup()) return
    const pickup = confirming && withoutPickupPoint ? verifiedPickup : undefined
    submitting.current = true; setBusy(true); setError('')
    if (!inDialog) { setQuickApprovalError(null); setQuickSaving(true) }
    try {
      const result = await bookingCommand(booking, decision === 'approved' ? { type: 'APPROVE', ...(pickup ? { pickup } : {}) } : { type: 'REJECT', reason: reason.trim(), rejectionKind }) as { revision?: number } | undefined
      submitting.current = false
      if (inDialog) closeModal()
      remote.reload()
      if (decision === 'approved') {
        // Approved now; the toast lets the same dispatcher take it back for a few seconds.
        setNotice(null)
        setUndoSecondsLeft(APPROVAL_UNDO_TOAST_MS / 1000)
        setUndoableApproval({ booking: { ...booking, revision: result?.revision ?? (booking.revision ?? 0) + 1 }, endsAt: undoDeadline() })
        requestAnimationFrame(() => undoButton.current?.focus())
      } else setNotice({ message: `ปฏิเสธคำขอ ${booking.reference ?? booking.id} แล้ว` })
    }
    catch (e) {
      const message = dispatcherError(e)
      if (inDialog) setError(message)
      else setQuickApprovalError({ bookingId: booking.id, message })
      if (decision === 'rejected') requestAnimationFrame(() => document.getElementById('rejection-reason')?.focus())
    }
    finally { submitting.current = false; setBusy(false); setQuickSaving(false) }
  }
  const quickApproval = { onApprove: (booking: Booking) => void decide('approved', booking, true), disabled: busy || remote.loading || undoing, error: quickApprovalError }
  // FR-056: the appointment day passed before the trip started; the dispatcher confirms and the booking
  // goes to history as เลยวันนัด. No message is sent to the requester or driver.
  function openExpire(booking: Booking) {
    if (submitting.current) return
    closeModal(); setExpireError(''); setExpiring(booking)
  }
  async function closeExpired() {
    if (!expiring || submitting.current) return
    submitting.current = true; setBusy(true); setExpireError('')
    try {
      await bookingCommand(expiring, { type: 'CANCEL', reason: EXPIRED_REASON, expired: true })
      setNotice({ message: `ปิดงาน ${expiring.reference ?? expiring.id} เป็น "${expiredLabel(expiring.apiStatus === 'ASSIGNED')}" แล้ว` })
      setExpiring(null)
      if (screen === 'assignment' && selectedId === expiring.id) setParams({}, { replace: true })
      remote.reload()
    } catch (e) { setExpireError(dispatcherError(e)) }
    finally { submitting.current = false; setBusy(false) }
  }
  const undoButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!undoableApproval || undoing) return
    const tick = window.setInterval(() => setUndoSecondsLeft(Math.max(1, Math.ceil((undoableApproval.endsAt - Date.now()) / 1000))), 250)
    // When the window closes the approval simply stands; keep the usual next-step notice.
    const close = window.setTimeout(() => {
      setUndoableApproval(null)
      setNotice({ message: `อนุมัติคำขอ ${undoableApproval.booking.reference ?? undoableApproval.booking.id} แล้ว`, assignmentId: undoableApproval.booking.id })
    }, Math.max(0, undoableApproval.endsAt - Date.now()))
    return () => { window.clearInterval(tick); window.clearTimeout(close) }
  }, [undoableApproval, undoing])
  async function undoApproval() {
    if (!undoableApproval || undoing) return
    const { booking } = undoableApproval
    const ref = booking.reference ?? booking.id
    setUndoing(true)
    try {
      await bookingCommand(booking, { type: 'UNDO_APPROVE' })
      setNotice({ message: `เลิกทำการอนุมัติ ${ref} แล้ว คำขอกลับไปรอตรวจสอบ` })
    } catch (e) {
      setNotice({ message: `เลิกทำการอนุมัติ ${ref} ไม่ได้: ${dispatcherError(e)}`, assignmentId: booking.id })
    } finally {
      setUndoableApproval(null)
      setUndoing(false)
      remote.reload()
    }
  }
  useEffect(() => {
    if (screen !== 'dashboard' || dashboardView !== 'board') return
    const wraps = [...document.querySelectorAll<HTMLElement>('.dispatch-dashboard-queue .service-table-wrap')]
    const update = (el: HTMLElement) => el.classList.toggle('has-more-below', el.scrollHeight - el.scrollTop - el.clientHeight > 4)
    const handlers = wraps.map(el => { const onScroll = () => update(el); update(el); el.addEventListener('scroll', onScroll, { passive: true }); return onScroll })
    const resize = new ResizeObserver(() => wraps.forEach(update))
    wraps.forEach(el => resize.observe(el))
    return () => { resize.disconnect(); wraps.forEach((el, i) => el.removeEventListener('scroll', handlers[i])) }
  }, [screen, dashboardView, queue.length, waiting.length, queuePage, waitingPage, remote.data])
  // A trip whose incident ended it (stopped, failed pickup, cancelled after start) still needs the
  // dispatcher until its vehicle and driver are confirmed ready, so tracking keeps flagging it.
  const endedIncidentHolds = new Map((remote.data?.catalog.holds ?? []).filter(hold => hold.bookingId && hold.event && hold.event.command !== 'CONFIRM_HANDOVER').map(hold => [hold.bookingId!, hold]))
  const needsIncidentAttention = (b: Booking) => isActiveIncident(b) || endedIncidentHolds.has(b.id)
  const incidentAttentionCount = assigned.filter(needsIncidentAttention).length
  // Until the dispatcher chooses, and when a chosen group empties: today, or everything on a day without trips.
  const defaultTrackingScope = todaysJobs.length ? 'today' : 'all'
  const effectiveTrackingScope = !trackingScope || (trackingScope === 'incidents' && incidentAttentionCount === 0) || (trackingScope === 'active' && inProgressTripsCount === 0) ? defaultTrackingScope : trackingScope
  const monitoring = assigned.filter(b => {
    const needle = search.trim().toLocaleLowerCase()
    const driver = state.drivers.find(d => d.id === b.driverId)?.name || ''
    const pickupDay = bangkokDate(Date.parse((b.schedule?.pickupAt || b.appointmentAt)))
    const matchesScope = effectiveTrackingScope === 'incidents'
      ? needsIncidentAttention(b)
      : effectiveTrackingScope === 'active' && !date
      ? hasStartedTrip(b)
      : date
      ? pickupDay === date
      : effectiveTrackingScope === 'today'
      ? pickupDay === today
      : true
    return matchesScope && (!filter || b.apiStatus === filter) && (!needle || `${b.id} ${b.patientName} ${driver}`.toLocaleLowerCase().includes(needle))
  }).sort((a, b) => {
    const incA = needsIncidentAttention(a) ? 0 : 1
    const incB = needsIncidentAttention(b) ? 0 : 1
    if (incA !== incB) return incA - incB
    const dayA = bangkokDate(Date.parse((a.schedule?.pickupAt || a.appointmentAt)))
    const dayB = bangkokDate(Date.parse((b.schedule?.pickupAt || b.appointmentAt)))
    if (dayA !== dayB) return dayA === today ? -1 : dayB === today ? 1 : dayA.localeCompare(dayB)
    const priority = { in_transit: 0, approved: 1, completed: 2, cancelled: 3, pending: 4, rejected: 4 }
    return priority[a.status] - priority[b.status] || Date.parse((a.schedule?.pickupAt || a.appointmentAt)) - Date.parse((b.schedule?.pickupAt || b.appointmentAt)) || a.id.localeCompare(b.id)
  })
  const DISPATCHER_PAGE_SIZE = 50
  const pagedQueue = queue.slice((queuePage - 1) * DISPATCHER_PAGE_SIZE, queuePage * DISPATCHER_PAGE_SIZE)
  const pagedWaiting = waiting.slice((waitingPage - 1) * DISPATCHER_PAGE_SIZE, waitingPage * DISPATCHER_PAGE_SIZE)
  const pagedMonitoring = monitoring.slice((monitoringPage - 1) * DISPATCHER_PAGE_SIZE, monitoringPage * DISPATCHER_PAGE_SIZE)

  // Compute compact fleet capacity & per-date conflict lookup once for rendered rows.
  const fleetVehiclesForCap: CapacityVehicleInput[] = remote.data?.catalog.vehicles?.length
    ? remote.data.catalog.vehicles.filter(v => !v.deleted).map(v => ({ ...v, label: `${v.name} · ${v.plate}` }))
    : state.vehicles
  const totalFleetCount = fleetVehiclesForCap.length
  const activeFleetVehicles = fleetVehiclesForCap.filter(v => v.active)
  // One date for the calendar, map and timeline (FR-059): today, or the next day with trips, until the dispatcher chooses.
  const tripDays = state.bookings.filter(b => !['CANCELLED', 'REJECTED'].includes(b.apiStatus ?? '')).map(b => bangkokDateFromMs(Date.parse(b.schedule?.pickupAt || b.appointmentAt)))
  const dashboardDate = chosenDate ?? tripDays.filter(day => day >= today).sort()[0] ?? today
  // While assigning, the vehicle counts describe the chosen trip's day (FR-061).
  const fleetDay = screen === 'assignment' && selected ? bangkokDateFromMs(Date.parse(selected.appointmentAt)) : today
  const fleetTrips = state.bookings.filter(b => {
    if (!b.vehicleId || !isNonTerminalBooking(b)) return false
    if (hasStartedTrip(b) && fleetDay === today) return true
    const tripDate = bangkokDateFromMs(Date.parse(b.schedule?.pickupAt || b.appointmentAt))
    return tripDate === fleetDay
  })
  const busyVehicleIds = new Set(fleetTrips.map(b => b.vehicleId!))
  const shortHospital = (name?: string) => (name ? name.replace(/^โรงพยาบาล/, 'รพ.') : 'โรงพยาบาล')
  // Where a trip ends: the hospital, or on a trip home the patient's home (FR-058).
  const tripEnd = (b: Booking) => b.direction === 'TO_HOME' ? 'บ้านผู้ป่วย' : shortHospital(b.details?.hospital)
  const driverLabelFor = (driverId?: string) =>
    driverId ? (state.drivers.find(d => d.id === driverId)?.name || remote.data?.catalog.drivers.find(d => d.id === driverId)?.name || driverId) : ''

  // Why a vehicle or driver waits for the dispatcher: an incident, or a normal drop-off not yet confirmed ready.
  const holds = remote.data?.catalog.holds ?? []
  const attentionFor = (held: boolean, hold?: ResourceHold, incident?: Booking): ResourceAttention | undefined =>
    incident ? 'incident' : !held ? undefined : hold?.event && hold.event.command !== 'CONFIRM_HANDOVER' ? 'incident' : 'check'
  const statusTrips = (trips: Booking[]) => trips.flatMap(b => {
    const window = tripWindow(b)
    return window ? [{ startMs: window.startMs, endMs: window.endMs, started: hasStartedTrip(b) }] : []
  })
  const todaysTripsOf = (match: (b: Booking) => boolean) => state.bookings
    .filter(b => match(b) && isNonTerminalBooking(b) && (hasStartedTrip(b) || tripDay(b) === today))
    .sort((a, b) => Date.parse(a.schedule?.pickupAt || a.appointmentAt) - Date.parse(b.schedule?.pickupAt || b.appointmentAt))
  const finishedToday = (match: (b: Booking) => boolean) => state.bookings
    .filter(b => match(b) && b.status === 'completed' && tripDay(b) === today)
    .sort((a, b) => Date.parse(b.schedule?.arrivalAt || b.appointmentAt) - Date.parse(a.schedule?.arrivalAt || a.appointmentAt))

  const fleetLiveStatus = fleetVehiclesForCap.map(v => {
    const incidentTrip = state.bookings.find(b => isActiveIncident(b) && b.vehicleId === v.id)
    const vehicleTrips = todaysTripsOf(b => b.vehicleId === v.id)
    const workingTrip = vehicleTrips.find(hasStartedTrip)
    const currentTrip = workingTrip ?? vehicleTrips[0]
    const completedTodayTrip = finishedToday(b => b.vehicleId === v.id)[0]
    const referenceTrip = incidentTrip ?? currentTrip ?? completedTodayTrip
    const win = currentTrip ? tripWindow(currentTrip) : null
    const capabilities = parseVehicleCapabilities(v)
    const hold = holds.find(item => item.vehicleIds.includes(v.id))
    const attention = attentionFor(Boolean(v.held), hold, incidentTrip)
    const status = resourceStatus({ active: v.active, attention,
      trips: statusTrips(vehicleTrips), finished: Boolean(completedTodayTrip), nowMs: now, clock: bangkokClockFromMs })
    const waitingCheck = status.kind === 'incident' || status.kind === 'check'
    const locationText = status.kind === 'incident'
      ? incidentTrip ? `มีเหตุขัดข้อง · งาน ${incidentTrip.reference ?? incidentTrip.id}` : 'ระงับการใช้งาน · รอยืนยันความพร้อม'
      : status.kind === 'check'
      ? completedTodayTrip ? `ส่งผู้ป่วยถึง${tripEnd(completedTodayTrip)}แล้ว` : 'จบงานล่าสุดแล้ว'
      : currentTrip
      ? `${status.kind === 'working' ? 'กำลังรับ-ส่ง' : 'งานถัดไป'} · ปลายทาง ${tripEnd(currentTrip)}`
      : completedTodayTrip
      ? `จบงานล่าสุดที่ ${tripEnd(completedTodayTrip)}${completedTodayTrip.direction === 'TO_HOME' ? '' : ' (พร้อมต่อรอบ)'}`
      : `ประจำที่ศูนย์รถ ${municipality.shortName}`
    const locationTone = status.kind === 'incident' ? 'incident' : status.kind === 'check' ? 'check'
      : currentTrip ? 'active' : completedTodayTrip ? 'completed' : 'depot'
    return {
      id: v.id,
      label: v.label || v.id,
      needsIncidentResolution: !!incidentTrip,
      incidentTripId: incidentTrip?.id,
      capabilities,
      driverName: driverLabelFor(referenceTrip?.driverId) || 'ยังไม่ระบุคนขับ',
      status,
      attention,
      waitingCheck,
      hold,
      locationText,
      locationTone,
      tripId: (incidentTrip ?? currentTrip)?.id ?? '',
      tripRef: (incidentTrip ?? currentTrip)?.reference ?? (incidentTrip ?? currentTrip)?.id ?? '',
      // While running, the status itself says when the vehicle is free.
      planText: currentTrip && win && status.kind !== 'working' && status.kind !== 'incident' ? `ออกรถ ${win.departureClock} น. · ว่าง ${win.freeClock} น.` : '',
    }
  })
  // Counts match the cards today; while assigning they describe the chosen trip's day (FR-061).
  const fleetCount = (...kinds: ResourceStatusKind[]) => fleetLiveStatus.filter(unit => kinds.includes(unit.status.kind)).length
  const countsToday = fleetDay === today
  const fleetInUseCount = countsToday ? fleetCount('working', 'late', 'later') : busyVehicleIds.size
  const fleetAvailableCount = countsToday ? fleetCount('free') : Math.max(0, activeFleetVehicles.length - busyVehicleIds.size)
  const fleetDoneCount = countsToday ? fleetCount('done') : 0
  const fleetCheckCount = countsToday ? fleetCount('check') : 0
  const fleetIncidentCount = countsToday ? fleetCount('incident') : 0

  // Driver status today (dashboard): on a trip, held, has work, free, day off or turned off.
  // workingToday comes from the server (service-hours window today, not a day off).
  const driverLiveStatus = (remote.data?.catalog.drivers ?? []).filter(d => !d.deleted).map(d => {
    const trips = todaysTripsOf(b => b.driverId === d.id)
    const workingTrip = trips.find(hasStartedTrip)
    const nextTrip = trips.find(b => !hasStartedTrip(b))
    const incidentTrip = state.bookings.find(b => isActiveIncident(b) && b.driverId === d.id)
    const currentTrip = workingTrip ?? nextTrip
    const finished = finishedToday(b => b.driverId === d.id).length
    const hold = holds.find(item => item.driverIds.includes(d.id))
    const status = resourceStatus({ active: d.active, attention: attentionFor(d.held, hold, incidentTrip), trips: statusTrips(trips),
      finished: finished > 0, dayOff: d.workingToday === false, nowMs: now, clock: bangkokClockFromMs })
    const vehicle = currentTrip?.vehicleId ? fleetVehiclesForCap.find(v => v.id === currentTrip.vehicleId) : undefined
    const next = nextTrip?.schedule ? ` · รับถัดไป ${dispatchTime(nextTrip.schedule.pickupAt)} น.` : ''
    const workText = status.kind === 'inactive' ? '' : status.kind === 'dayoff' ? 'ไม่ได้ทำงานวันนี้'
      : trips.length ? `${finished ? `เสร็จแล้ว ${finished} · ` : ''}เหลือ ${trips.length} งาน${next}`
      : finished ? `เสร็จแล้ว ${finished} งาน` : status.kind === 'free' ? 'ไม่มีงานวันนี้' : 'ไม่มีงานเหลือวันนี้'
    return { id: d.id, name: d.name, status, workText, vehicleText: vehicle ? (vehicle.label || vehicle.id) : '', incidentTripId: incidentTrip?.id, hold }
  }).sort((a, b) => driverOrder.indexOf(a.status.kind) - driverOrder.indexOf(b.status.kind) || a.name.localeCompare(b.name, 'th'))
  const driverCount = (...kinds: ResourceStatusKind[]) => driverLiveStatus.filter(d => kinds.includes(d.status.kind)).length
  const driversWorkingToday = driverLiveStatus.length - driverCount('inactive', 'dayoff')
  const wheelchairCapCount = activeFleetVehicles.filter(v => parseVehicleCapabilities(v).includes('wheelchair')).length
  const stretcherCapCount = activeFleetVehicles.filter(v => parseVehicleCapabilities(v).includes('stretcher')).length
  const queueRowsById = new Map(remote.data?.rows.map(row => [row.id, row]))
  /** What still needs checking in a waiting trip's schedule. */
  const readiness = (booking: Booking) => {
    const row = queueRowsById.get(booking.id), reviewing = booking.apiStatus === 'REQUESTED'
    const blocked = !reviewing && row?.scheduleReviewRequired
    const proposal = reviewing || blocked ? null : row?.proposedSchedule
    const note = blocked ? 'ต้องตรวจตารางอีกครั้ง' : proposal ? 'มีตารางเสนอ' : row?.latitude == null || row.longitude == null ? 'เวลาเดินทางโดยประมาณ' : null
    return note && <div className="dispatch-dashboard-readiness">
      <span className={blocked ? 'dispatch-dashboard-blocker' : 'dispatch-dashboard-secondary'}>{note}</span>
      {proposal && <time className="dispatch-dashboard-secondary" dateTime={proposal.pickupAt}>เวลารับตามแผน {dispatchDate(proposal.pickupAt)} · {dispatchTime(proposal.pickupAt)} น.</time>}
    </div>
  }
  /** The table's, map's and calendar's shared trip details and buttons. */
  const tripActions: TripCardActions = { now, busy, approval: quickApproval, readiness, onOpen: openDetails, onExpire: openExpire,
    onAssign: booking => navigate(`/dispatcher/assignment?booking=${encodeURIComponent(booking.id)}`) }
  const queueVillagesById = new Map(remote.data?.catalog.villages?.map(village => [village.id, village.name]))

  if (!Object.hasOwn(headers, screen)) return <Navigate to="/dispatcher" replace />
  const [title, subtitle] = headers[screen as keyof typeof headers]
  const heldVehiclesCount = remote.data?.catalog.vehicles.filter(v => v.held).length ?? 0
  const heldDriversCount = remote.data?.catalog.drivers.filter(d => d.held).length ?? 0
  const sidebarIncidentCount = Math.max(activeIncidentBookings.length, heldVehiclesCount, heldDriversCount)

  const renderSidebarIndicator = (path: string) => {
    if (path === '/dispatcher') {
      return queue.length > 0 ? <i className="nav-badge-count amber" aria-hidden="true">{queue.length > 99 ? '99+' : queue.length}</i> : null
    }
    if (path.endsWith('assignment')) {
      return waiting.length > 0 ? <i className="nav-badge-count info" aria-hidden="true">{waiting.length > 99 ? '99+' : waiting.length}</i> : null
    }
    if (path.endsWith('tracking')) {
      if (sidebarIncidentCount > 0) {
        return <i className="nav-badge-count danger" aria-hidden="true">{sidebarIncidentCount > 99 ? '99+' : sidebarIncidentCount}</i>
      }
      if (inProgressTripsCount > 0) {
        return <i className="nav-status-dot active" aria-hidden="true" />
      }
    }
    return null
  }
  const mobileMenuDot: 'danger' | 'amber' | null =
    sidebarIncidentCount > 0
      ? 'danger'
      : (screen !== 'dashboard' && queue.length > 0) || (screen !== 'assignment' && waiting.length > 0)
      ? 'amber'
      : null
  const vehicleAttention = new Map(fleetLiveStatus.filter(unit => unit.attention).map(unit => [unit.id, unit.attention!]))
  const fleetOverview = totalFleetCount > 0 && (
    <section className="dispatch-fleet-bar" aria-label="สถานะรถรับส่งทั้งหมด">
      <div className="dispatch-fleet-bar-top">
        <div className="dispatch-fleet-pill">
          <span>เปิดใช้งาน</span>
          <strong>{activeFleetVehicles.length} จาก {totalFleetCount} คัน</strong>
        </div>
        <div className="dispatch-fleet-pill busy">
          <span>มีงาน{fleetDay === today ? 'วันนี้' : ` ${dispatchDate(fleetDay)}`}</span>
          <strong>{fleetInUseCount} คัน</strong>
        </div>
        <div className="dispatch-fleet-pill free">
          <span>ว่างทั้งวัน{fleetDay !== today && ` ${dispatchDate(fleetDay)}`}</span>
          <strong>{fleetAvailableCount} คัน</strong>
        </div>
        {fleetDoneCount > 0 && <div className="dispatch-fleet-pill free"><span>เสร็จงานวันนี้แล้ว</span><strong>{fleetDoneCount} คัน</strong></div>}
        {fleetCheckCount > 0 && <div className="dispatch-fleet-pill check"><span>รอยืนยันความพร้อม</span><strong>{fleetCheckCount} คัน</strong></div>}
        {fleetIncidentCount > 0 && <div className="dispatch-fleet-pill incident"><span>มีเหตุขัดข้อง</span><strong>{fleetIncidentCount} คัน</strong></div>}
        <div className="dispatch-fleet-caps">
          <span className="dispatch-mobility-badge wheelchair"><ServiceSymbol kind="wheel" />รถเข็น {wheelchairCapCount} คัน</span>
          <span className="dispatch-mobility-badge stretcher"><ServiceSymbol kind="bed" />เปลนอน {stretcherCapCount} คัน</span>
        </div>
      </div>
      {screen === 'dashboard' && (
        <div className="dispatch-fleet-matrix-wrap">
          <div className="dispatch-fleet-matrix-head">
            <strong>สถานะรถวันนี้</strong>
            <span className="dispatch-fleet-source-note">ตำแหน่งอ้างอิงจากงานล่าสุด</span>
          </div>
          <div className="dispatch-fleet-matrix" aria-label="สถานะรถแต่ละคันวันนี้">
            {fleetLiveStatus.map(unit => (
              <article key={unit.id} className={`dispatch-fleet-unit is-${unit.status.tone}`}>
                <div className="dispatch-fleet-unit-head">
                  <strong>{unit.label}</strong>
                  <span className={`dispatch-unit-badge ${unit.status.tone}`}>
                    {unit.status.kind === 'working' && <span className="dispatch-fleet-beacon" aria-hidden="true" />}
                    {unit.status.label}
                  </span>
                </div>
                <div className="dispatch-fleet-unit-caps" aria-label="อุปกรณ์ที่รองรับ">
                  {unit.capabilities.map(cap => (
                    <span key={cap} className={`dispatch-unit-cap ${cap}`}>
                      <ServiceSymbol kind={cap === 'stretcher' ? 'bed' : cap === 'wheelchair' ? 'wheel' : 'walk'} />
                      {cap === 'stretcher' ? 'เปลนอน' : cap === 'wheelchair' ? 'รถเข็น' : 'เดินได้'}
                    </span>
                  ))}
                </div>
                {unit.status.kind !== 'inactive' && <div className="dispatch-fleet-unit-details">
                  <span className="dispatch-fleet-driver"><ServiceSymbol kind="person" />{unit.driverName}</span>
                  <span className={`dispatch-fleet-loc tone-${unit.locationTone}`}>{unit.locationText}</span>
                </div>}
                {unit.waitingCheck ? (
                  <>
                    <p className="dispatch-fleet-unit-meta">
                      {unit.needsIncidentResolution ? 'ระงับคิวชั่วคราวจนกว่าเจ้าหน้าที่จะคลี่คลายเหตุและยืนยันความพร้อม' : 'รอเจ้าหน้าที่ตรวจสอบตำแหน่งและยืนยันความพร้อม'}
                    </p>
                    <button
                      type="button"
                      className={`dispatch-fleet-action-btn is-${unit.status.tone}`}
                      onClick={() => {
                        // An incident on a running trip is resolved in that trip; a held vehicle is released in one pop-up.
                        if (unit.needsIncidentResolution && unit.incidentTripId) navigate(`/dispatcher/tracking?booking=${encodeURIComponent(unit.incidentTripId)}&dialog=tracking`)
                        else if (unit.hold) setReadyHold(unit.hold)
                        else navigate('/dispatcher/tracking')
                      }}
                    >
                      {unit.needsIncidentResolution ? 'คลี่คลายเหตุ / ยืนยันความพร้อม →' : 'ยืนยันความพร้อม →'}
                    </button>
                  </>
                ) : unit.tripId ? (
                  <p className="dispatch-fleet-unit-meta">
                    <button
                      type="button"
                      className="dispatch-fleet-trip-link"
                      onClick={() => navigate(`/dispatcher/tracking?booking=${encodeURIComponent(unit.tripId)}&dialog=tracking`)}
                    >
                      งาน {unit.tripRef} →
                    </button>
                    {unit.planText && ` · ${unit.planText}`}
                  </p>
                ) : null}
              </article>
            ))}
          </div>
          {driverLiveStatus.length > 0 && <>
            <div className="dispatch-fleet-matrix-head dispatch-driver-head">
              <strong>สถานะคนขับวันนี้</strong>
              <span className="dispatch-driver-pills">
                <span>ทำงานวันนี้ <b>{driversWorkingToday}</b> คน</span>
                <span>มีงาน <b>{driverCount('working', 'late', 'later')}</b></span>
                <span>ว่าง <b>{driverCount('free', 'done')}</b></span>
                {driverCount('check') > 0 && <span>รอยืนยันความพร้อม <b>{driverCount('check')}</b></span>}
                {driverCount('incident') > 0 && <span>มีเหตุขัดข้อง <b>{driverCount('incident')}</b></span>}
                <span>หยุด / ลา <b>{driverCount('dayoff')}</b></span>
              </span>
            </div>
            <div className="dispatch-fleet-matrix dispatch-driver-matrix" aria-label="สถานะคนขับแต่ละคนวันนี้">
              {driverLiveStatus.map(driver => (
                <article key={driver.id} className={`dispatch-fleet-unit dispatch-driver-unit is-${driver.status.tone}`}>
                  <div className="dispatch-fleet-unit-head">
                    <strong><ServiceSymbol kind="person" />{driver.name}</strong>
                    <span className={`dispatch-unit-badge ${driver.status.tone}`}>
                      {driver.status.kind === 'working' && <span className="dispatch-fleet-beacon" aria-hidden="true" />}
                      {driver.status.label}
                    </span>
                  </div>
                  {driver.workText && <p className="dispatch-driver-work">{driver.workText}</p>}
                  {driver.vehicleText && <p className="dispatch-driver-vehicle">{driver.vehicleText.startsWith('รถ') ? '' : 'รถ '}{driver.vehicleText}</p>}
                  {['incident', 'check'].includes(driver.status.kind) && (driver.incidentTripId || driver.hold) && <button type="button" className={`dispatch-fleet-action-btn is-${driver.status.tone}`}
                    onClick={() => { if (driver.incidentTripId) navigate(`/dispatcher/tracking?booking=${encodeURIComponent(driver.incidentTripId)}&dialog=tracking`); else if (driver.hold) setReadyHold(driver.hold) }}>
                    {driver.incidentTripId ? 'คลี่คลายเหตุ / ยืนยันความพร้อม →' : 'ยืนยันความพร้อม →'}
                  </button>}
                </article>
              ))}
            </div>
          </>}
        </div>
      )}
    </section>
  )
  const pickupAndContactSections = (b: Booking) => <>
      <section className="dispatch-detail-section">
        <h3><ServiceSymbol kind="pin" />{staffWording(b.direction).placeSection}</h3>
        <dl>
          <div><dt>{staffWording(b.direction).place}</dt><dd>{b.details?.pickup?.label || staffWording(b.direction).placeMissing}</dd>{modalVillage && <dd className="dispatch-detail-note">หมู่บ้านในเขตบริการ · {modalVillage}</dd>}</div>
          <div><dt>ความช่วยเหลือ</dt><dd>{b.details?.assistance ? <AssistanceBadges booking={b} /> : 'ไม่มีข้อมูล'}</dd></div>
        </dl>
        <DispatcherPickupMap key={b.id} pickup={b.details?.pickup} direction={b.direction} />
        {withoutPickupPoint && b.status === 'pending' && <details className="dispatch-pickup-map" open={coordinatesOpen} onToggle={event => setCoordinatesOpen(event.currentTarget.open)}><summary>ระบุพิกัดเอง (ไม่บังคับ)</summary><fieldset className="dispatch-review-coordinates">
          <legend>{staffWording(b.direction).placeCoordinates}</legend>
          <label className="booking-field">ละติจูด<input id="verified-latitude" type="number" step="any" disabled={busy} value={verifiedLatitude} onChange={event => setVerifiedLatitude(event.target.value)} /></label>
          <label className="booking-field">ลองจิจูด<input type="number" step="any" disabled={busy} value={verifiedLongitude} onChange={event => setVerifiedLongitude(event.target.value)} /></label>
        </fieldset></details>}
      </section>
      <section className="dispatch-detail-section">
        <h3><ServiceSymbol kind="person" />ผู้ติดต่อ</h3>
        <dl>
          {b.details?.bookingFor === 'other' && b.details.contactName && <div><dt>ชื่อผู้ติดต่อ</dt><dd>{b.details.contactName}{b.details.relationship && ` · ${b.details.relationship}`}</dd></div>}
          <div><dt>เบอร์ติดต่อ</dt><dd>{b.details?.phone ? <a href={`tel:${b.details.phone}`}>{formatPhone(b.details.phone)}</a> : 'ไม่มีข้อมูล'}</dd></div>
        </dl>
      </section>
    </>
  return <div className={`dispatch-shell ${sidebarCollapsed ? 'dispatch-sidebar-collapsed' : ''}`}><a className="skip-link" href="#dispatcher-main">ข้ามไปยังเนื้อหา</a>
    <aside id="dispatcher-sidebar" className="dispatch-sidebar"><div className="dispatch-sidebar-tools"><MunicipalLogo /></div><div className="workspace-nav-heading">ระบบรับส่งผู้ป่วย</div><p className="workspace-role-label">เจ้าหน้าที่จัดรถ</p><ResponsiveNavigation footer={<StaffSidebarProfile />} id="dispatcher-navigation" label="เมนูเจ้าหน้าที่จัดรถ" statusDot={mobileMenuDot}>{nav.map(item => <NavLink end to={item.path} key={item.path} title={item.label}><ServiceSymbol kind={item.path.endsWith('assignment') ? 'calendar' : item.path.endsWith('tracking') ? 'route' : 'home'} /><span>{item.label}</span>{renderSidebarIndicator(item.path)}</NavLink>)}</ResponsiveNavigation><button type="button" className="dispatch-sidebar-toggle" aria-label={sidebarCollapsed ? 'ขยายเมนูด้านข้าง' : 'ย่อเมนูด้านข้าง'} title={sidebarCollapsed ? 'ขยายเมนูด้านข้าง' : 'ย่อเมนูด้านข้าง'} aria-expanded={!sidebarCollapsed} aria-controls="dispatcher-sidebar" onClick={() => setSidebarCollapsed(hidden => !hidden)}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d={sidebarCollapsed ? "m5 6 6 6-6 6m8-12 6 6-6 6" : "m11 6-6 6 6 6m8-12-6 6 6 6"} /></svg></button>
      <StaffSidebarProfile />
    </aside>
    <main tabIndex={-1} ref={main} id="dispatcher-main" className={`dispatch-main dispatch-${screen}`}>
      <header className="dispatch-page-header dispatch-workspace-header">
        <div>
          {screen === 'dashboard' && <p className="dispatch-workspace-date">{dispatchDate(new Date(now).toISOString())}</p>}
          <h1 tabIndex={-1}>{title}</h1>
          {screen !== 'dashboard' && <p>{subtitle}</p>}
        </div>
        <div className="dispatch-workspace-actions">
          {screen === 'tracking' && <div className="dispatch-tracking-exports"><DailyManifestExport /><MonthlyReportExport /></div>}
          {remote.updatedAt && <p className="dispatch-updated-at" title={`อัปเดตอัตโนมัติทุก ${AUTO_REFRESH_MS / 1000} วินาที`}>
            <i aria-hidden="true" />อัปเดตล่าสุด {dispatchTime(new Date(remote.updatedAt).toISOString())} น.
          </p>}
          <RefreshIconButton disabled={remote.loading || busy} busy={remote.loading} onClick={remote.reload} />
        </div>
      </header>
      {remote.loading && !remote.data && <Loading page>กำลังโหลดข้อมูล…</Loading>}<WaitingLayer saving={quickSaving} loading={remote.loading && !!remote.data} />{remote.error && <p className="dispatch-alert" role="alert">{remote.error}</p>}{/* On the dashboard ต้องทำตอนนี้ lists these trips. */}{screen !== 'dashboard' && remote.data?.rows.some(row => row.scheduleReviewRequired) && <p className="dispatch-alert">มีตารางที่ต้องตรวจสอบหลังเปลี่ยนการตั้งค่า ตารางเดิมยังมีผล</p>}{(undoableApproval || notice) && <div className="dispatch-toasts">
        {undoableApproval && <div className="dispatch-notice dispatch-undo-toast">
          <div>
            <p role="status">อนุมัติคำขอ {undoableApproval.booking.reference ?? undoableApproval.booking.id} · {undoableApproval.booking.patientName} แล้ว</p>
            <span className="dispatch-undo-caption">{undoing ? 'กำลังเลิกทำ…' : `เลิกทำได้อีก ${undoSecondsLeft} วินาที`}</span>
            <span key={undoableApproval.booking.id} className={`dispatch-undo-progress${undoing ? ' is-undoing' : ''}`} aria-hidden="true"><i style={{ '--undo-time': `${APPROVAL_UNDO_TOAST_MS}ms` } as CSSProperties} /></span>
          </div>
          <button ref={undoButton} type="button" className="dispatch-undo-button" disabled={undoing} aria-busy={undoing} onClick={() => void undoApproval()}>{undoing && <i className="loading-ring" aria-hidden="true" />}เลิกทำ</button>
        </div>}
        {visibleNotice && <div className="dispatch-notice"><div><p role="status">{visibleNotice.message}</p>{visibleNotice.assignmentId && <Link className="dispatch-details-link" to={`/dispatcher/assignment?booking=${encodeURIComponent(visibleNotice.assignmentId)}`} onClick={() => setNotice(null)}>จัดตารางสำหรับคำขอนี้ →</Link>}</div><button aria-label="ปิดข้อความ" type="button" onClick={() => setNotice(null)}>×</button></div>}
      </div>}

      {remote.data && remote.hasMore && <div className="dispatch-dialog-actions"><p>จำนวนและตัวกรองครอบคลุมเฉพาะรายการที่โหลดแล้ว</p><DispatchButton secondary disabled={remote.loading || busy} onClick={remote.loadMore}>โหลดรายการเพิ่มเติม</DispatchButton></div>}

      {screen === 'assignment' && fleetOverview}

      {screen === 'dashboard' && <>
        {remote.data && <UrgentWork bookings={state.bookings} catalog={remote.data.catalog} reviewIds={new Set(remote.data.rows.filter(row => row.scheduleReviewRequired).map(row => row.id))} now={now} disabled={busy}
          onOpen={openDetails} onAssign={b => navigate(`/dispatcher/assignment?booking=${encodeURIComponent(b.id)}`)} onReady={setReadyHold} onExpire={openExpire}
          onChangeTime={b => navigate(`/dispatcher/assignment?booking=${encodeURIComponent(b.id)}`)} />}
        {remote.data && <MissedMessages refreshKey={remote.updatedAt} onOpen={id => {
          const booking = state.bookings.find(b => b.id === id)
          if (booking) openDetails(booking); else navigate(`/dispatcher/tracking?booking=${encodeURIComponent(id)}&dialog=tracking`)
        }} />}
        <section className="dispatch-work-actions" aria-label="ภาพรวมคำขอ">
          <button type="button" className="dispatch-work-card dispatch-work-card-priority" onClick={showRequestQueue}>
            <span className="dispatch-work-icon"><ServiceSymbol kind="list" /></span>
            <span className="dispatch-work-copy"><strong>ตรวจสอบคำขอ</strong><span>รอตรวจสอบ</span></span>
            <span className="dispatch-work-count">{remote.data ? queue.length : '—'}</span>
            <span className="dispatch-work-arrow" aria-hidden="true">→</span>
          </button>
          <Link className="dispatch-work-card" to="/dispatcher/assignment">
            <span className="dispatch-work-icon"><ServiceSymbol kind="calendar" /></span>
            <span className="dispatch-work-copy"><strong>จัดรถและคนขับ</strong><span>รอจัดตาราง</span></span>
            <span className="dispatch-work-count">{remote.data ? waiting.length : '—'}</span>
            <span className="dispatch-work-arrow" aria-hidden="true">→</span>
          </Link>
          <Link className="dispatch-work-card" to="/dispatcher/tracking">
            <span className="dispatch-work-icon"><ServiceSymbol kind="route" /></span>
            <span className="dispatch-work-copy"><strong>ติดตามงานรับส่ง</strong><span>งานวันนี้</span></span>
            <span className="dispatch-work-count">{remote.data ? todaysJobs.length : '—'}</span>
            <span className="dispatch-work-arrow" aria-hidden="true">→</span>
          </Link>
        </section>
        <div className="dispatch-work-view-heading">
          <h2>คิวงานรับส่ง</h2>
          <div className="dispatch-view-switcher" role="group" aria-label="รูปแบบการแสดงผลงานจัดรถ">
            {dashboardViews.map(([view, label]) => <button type="button" key={view} className={`dispatch-view-btn ${dashboardView === view ? 'active' : ''}`} aria-pressed={dashboardView === view} onClick={() => chooseDashboardView(view)}>{label}</button>)}
          </div>
        </div>

        {dashboardView === 'map' ? (
          <DailyDispatchMapView
            bookings={state.bookings}
            date={dashboardDate}
            onDateChange={setChosenDate}
            actions={tripActions}
            depot={mapDepot}
          />
        ) : dashboardView === 'calendar' && remote.data ? (
          <DispatchCalendarView bookings={state.bookings} catalog={remote.data!.catalog} day={dashboardDate === 'ALL' ? '' : dashboardDate} onDayChange={setChosenDate} actions={tripActions} hasMore={remote.hasMore} />
        ) : <div className="dispatch-dashboard-queues">
          {[
            { id: 'dispatch-queue', titleId: 'queue-title', title: 'คำขอรอตรวจสอบ', description: 'ตรวจสอบข้อมูล แล้วอนุมัติหรือปฏิเสธคำขอ', jobs: queue, pagedJobs: pagedQueue, page: queuePage, onPageChange: setQueuePage, paginationLabel: 'แบ่งหน้าคำขอรอตรวจสอบ', empty: 'ไม่มีคำขอรอตรวจสอบ', status: 'pending' },
            { id: 'dispatch-assignment-queue', titleId: 'assignment-queue-title', title: 'รอจัดรถและคนขับ', description: 'อนุมัติแล้ว เลือกรถและคนขับเพื่อยืนยันงาน', jobs: waiting, pagedJobs: pagedWaiting, page: waitingPage, onPageChange: setWaitingPage, paginationLabel: 'แบ่งหน้ารายการรอจัดรถ', empty: 'ไม่มีงานรอจัดรถและคนขับ', status: 'approved' },
          ].map(panel => <section key={panel.id} id={panel.id} className={`dispatch-queue dispatch-dashboard-queue ${panel.status}`} aria-labelledby={panel.titleId}>
            <header><h2 id={panel.titleId} tabIndex={-1}>{panel.title}</h2><span className="dispatch-queue-count">{panel.jobs.length} รายการ</span></header>
            <p>{panel.description}</p>
            <ServiceTable headings={['ผู้ป่วย / หมู่บ้าน', 'เวลานัด / โรงพยาบาล', 'การช่วยเหลือ', panel.status === 'pending' ? 'สิ่งที่ต้องตรวจสอบ' : 'ความพร้อมจัดรถ']} label={panel.title}>
              {panel.pagedJobs.length ? panel.pagedJobs.map((b, rowIndex) => {
                const primaryClass = rowIndex > 0 || panel.page > 1 ? 'dispatch-button-tonal' : undefined
                return <tr key={b.id} data-booking-id={b.id}>
                  <th scope="row">
                    <TripPerson booking={b} />
                  </th>
                  <td>
                    <TripWhen booking={b} now={now} />
                  </td>
                  <td className="dispatch-dashboard-assistance-cell">
                    <AssistanceBadges booking={b} />
                  </td>
                  <td className="dispatch-dashboard-action-cell">
                    <div className="dispatch-dashboard-action">
                      {readiness(b)}
                      <TripActions booking={b} actions={tripActions} primaryClass={primaryClass} />
                    </div>
                  </td>
                </tr>
              }) : <tr><td colSpan={4} className="dispatch-empty">{panel.empty}</td></tr>}
            </ServiceTable>
            <PaginationControls totalItems={panel.jobs.length} pageSize={DISPATCHER_PAGE_SIZE} page={panel.page} onPageChange={panel.onPageChange} label={panel.paginationLabel} />
          </section>)}
        </div>}
        {/* Shared by all views: the switch changes only how the work queue is shown. */}
        {fleetOverview}
        <VehicleTimelineView bookings={state.bookings} vehicles={state.vehicles} catalogVehicles={remote.data?.catalog.vehicles} date={dashboardDate} onDateChange={setChosenDate} onSelectBooking={openDetails}
          attention={vehicleAttention} nowMs={now} />
      </>}
      {screen === 'assignment' && (
        <div className="dispatch-assignment-grid">
          <section className="dispatch-panel dispatch-waiting">
            <h2>1. เลือกงานที่รอจัดตาราง</h2>
            {waiting.length ? (
              <div className="dispatch-waiting-list">
                {assignable.map(b => {
                  const row = queueRowsById.get(b.id)
                  const village = row?.villageId ? queueVillagesById.get(row.villageId) : undefined
                  const hasPickup = row?.latitude != null && row.longitude != null
                  const isSelected = selected?.id === b.id
                  const past = pastIds.has(b.id), late = isLateWaiting(b, now)
                  return (
                    <article ref={isSelected ? selectedCard : undefined} key={b.id} data-booking-id={b.id} className={`dispatch-assignment-card${isSelected ? ' selected' : ''}`}>
                      <div>
                        <h3 className="dispatch-dashboard-patient">{b.patientName}</h3>
                        <span className="dispatch-dashboard-secondary">{village ?? (hasPickup ? staffWording(b.direction).placePoint : 'ไม่ระบุหมู่บ้าน')}</span>
                        <DirectionLabel direction={b.direction} />
                      </div>
                      <div>
                        <TripWhen booking={b} now={now} />
                      </div>
                      <AssistanceBadges booking={b} />
                      <div className={`dispatch-dashboard-action-buttons${past || late ? ' has-call' : ''}`}>
                        {past || late ? <CallContact booking={b} /> : <DispatchButton secondary onClick={() => openDetails(b)}>ดูรายละเอียด</DispatchButton>}
                        {past ? <ExpireButton disabled={busy} onClick={() => openExpire(b)} /> : <DispatchButton aria-pressed={isSelected} onClick={() => { setError(''); setParams({ booking: b.id }) }}>
                          {isSelected ? '✓ เลือกแล้ว' : late ? 'เปลี่ยนวันเวลา →' : 'เลือกงานนี้ →'}
                        </DispatchButton>}
                        {late && <DispatchButton secondary disabled={busy} onClick={() => openDetails(b)}>ยกเลิกงาน →</DispatchButton>}
                      </div>
                    </article>
                  )
                })}
              </div>
            ) : <p className="dispatch-empty">ไม่มีงานรอจัดตาราง กรุณาอนุมัติคำขอจากแดชบอร์ดก่อน</p>}
          </section>
          {selected && isPastAppointment(selected, now) ? (
            <section className="dispatch-panel dispatch-assignment-past" aria-labelledby="dispatch-assignment-past-title">
              <h2 id="dispatch-assignment-past-title">เลยวันนัดแล้ว</h2>
              <p><strong>{selected.patientName}</strong> · {dispatchDate(selected.appointmentAt)} {dispatchTime(selected.appointmentAt)} น.</p>
              <p className="dispatch-alert">จัดรถให้งานนี้ไม่ได้แล้ว กรุณาโทรหาผู้จองก่อน แล้วปิดงาน</p>
              <div className="dispatch-dashboard-action-buttons has-call"><CallContact booking={selected} /><ExpireButton disabled={busy} onClick={() => openExpire(selected)} /></div>
            </section>
          ) : selected ? (
            <ApiDispatchAssignment
              key={`${selected.id}:${selected.revision}`}
              booking={remote.data!.rows.find(row => row.id === selected.id)!}
              catalog={remote.data!.catalog}
              bookings={remote.data!.rows}
              reload={remote.reload}
              refreshing={remote.loading}
              startWithNewTime={isLateWaiting(selected, now)}
              onAssigned={() => {
                remote.reload()
                setNotice({ message: `มอบหมายงาน ${selected.id} แล้ว` })
                // Open the list on this trip's day, so the new assignment is in view.
                const day = bangkokDate(Date.parse(selected.appointmentAt))
                setTrackingScope(null); setFilter(''); setSearch(''); setDate(day === today ? '' : day)
                navigate('/dispatcher/tracking')
              }}
            />
          ) : (
            <section className="dispatch-panel dispatch-empty">
              <h2>{selectedId ? 'ไม่พบงานที่รอจัดตารางนี้' : 'เลือกงานที่รอจัดตาราง'}</h2>
              <p>{!selectedId && waiting.length ? 'งานที่เหลือเลยวันนัดแล้ว กรุณาปิดงานในรายการ' : 'งานอาจถูกมอบหมายแล้ว หรือยังไม่ได้รับอนุมัติ'}</p>
              <Link to="/dispatcher">กลับแดชบอร์ด</Link>
            </section>
          )}
        </div>
      )}
      {screen === 'tracking' && <>{remote.data && <HeldTrips catalog={remote.data.catalog} onOpen={setReadyHold} />}
        <section className="dispatch-tracking-metrics" aria-label="ภาพรวมการรับส่ง">
          {([
            { key: 'today', label: 'งานวันนี้', value: todaysJobs.length, hint: dispatchDate(new Date(now).toISOString()), tone: 'neutral', pressed: !date && !filter && effectiveTrackingScope === 'today', disabled: false, apply: () => { setTrackingScope('today'); setFilter('') } },
            { key: 'active', label: 'กำลังรับส่ง', value: inProgressTripsCount, hint: inProgressTripsCount ? 'รถออกงานแล้ว' : 'ยังไม่มีรถออกงาน', tone: 'active', pressed: !date && !filter && effectiveTrackingScope === 'active', disabled: false, apply: () => { setTrackingScope('active'); setFilter('') } },
            { key: 'done', label: 'เสร็จแล้ววันนี้', value: completedTodayCount, hint: 'ส่งผู้ป่วยถึงปลายทาง', tone: 'done', pressed: !date && filter === 'COMPLETED' && effectiveTrackingScope === 'today', disabled: false, apply: () => { setTrackingScope('today'); setFilter('COMPLETED') } },
            { key: 'incidents', label: 'มีเหตุขัดข้อง', value: incidentAttentionCount, hint: incidentAttentionCount ? 'ต้องดำเนินการ' : 'ไม่มีเหตุค้าง', tone: incidentAttentionCount ? 'danger' : 'neutral', pressed: !date && effectiveTrackingScope === 'incidents', disabled: incidentAttentionCount === 0, apply: () => { setTrackingScope('incidents'); setFilter('') } },
          ] as const).map(card => (
            <button
              type="button"
              key={card.key}
              className={`dispatch-tracking-card tone-${card.tone}`}
              aria-pressed={card.pressed}
              disabled={card.disabled}
              onClick={() => { card.apply(); setDate(''); scrollToTrackingTop() }}
            >
              <span className="dispatch-tracking-card-label">{card.key === 'active' && card.value > 0 && <span className="dispatch-fleet-beacon" aria-hidden="true" />}{card.label}</span>
              <strong>{card.value}</strong>
              <span className="dispatch-tracking-secondary">{card.hint}</span>
            </button>
          ))}
        </section>
        <div className="dispatch-filters dispatch-tracking-filters">
          <div className="dispatch-tracking-scopes" role="group" aria-label="ช่วงเวลาของงานรับส่ง">
            {/* The cards above filter by today, moving trips and incidents. */}
            <button type="button" aria-pressed={!date && !filter && effectiveTrackingScope === 'all'} onClick={() => { setTrackingScope('all'); setFilter(''); setDate(''); scrollToTrackingTop() }}>ทั้งหมด</button>
          </div>
          <label className="dispatch-search"><span className="sr-only">ค้นหารหัสงาน ชื่อผู้ป่วย หรือคนขับ</span><svg className="dispatch-search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg><input type="search" value={search} placeholder="ค้นหารหัสงาน ชื่อผู้ป่วย หรือคนขับ" onChange={e => { setSearch(e.target.value); scrollToTrackingTop() }} /></label>
          <DateFilterButton value={date} label="วันรับผู้ป่วย" placeholder="เลือกวันรับผู้ป่วย" onChange={value => { setDate(value); scrollToTrackingTop() }} />
          <label><span className="sr-only">กรองสถานะ</span><select aria-label="กรองสถานะ" value={filter} onChange={e => { setFilter(e.target.value); scrollToTrackingTop() }}><option value="">สถานะทั้งหมด</option>{Object.entries(combinedStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </div>
        <section ref={trackingSectionRef} className="dispatch-panel dispatch-monitoring">
          <h2>{effectiveTrackingScope === 'incidents' ? 'รายการที่มีเหตุขัดข้องเร่งด่วน' : date ? dispatchDate(date) : effectiveTrackingScope === 'active' ? 'งานที่กำลังรับส่ง' : effectiveTrackingScope === 'today' ? 'รายการงานวันนี้' : 'รายการงานรับส่งทั้งหมด'} · {monitoring.length} งาน</h2>
          <p className="dispatch-muted">งานที่มีเหตุขัดข้องแสดงบนสุด ตามด้วยงานกำลังเดินทางและงานรอรับในแต่ละวัน</p>
          <ServiceTable className="dispatch-tracking-table" headings={['ผู้ป่วย / งาน', 'วัน / เวลารับ', 'โรงพยาบาล', 'รถ / คนขับ', 'สถานะ', 'รายละเอียด']} label="ตารางงานรับส่ง">{pagedMonitoring.length ? pagedMonitoring.map(b => {
            const activeInc = isActiveIncident(b)
            const endedHold = endedIncidentHolds.get(b.id)
            const underway = hasStartedTrip(b)
            const minutesLate = departureMinutesLate(b, now)
            const driverPhone = minutesLate !== null && remote.data?.catalog.drivers.find(d => d.id === b.driverId)?.phone
            const vehicleLabel = state.vehicles.find(v => v.id === b.vehicleId)?.label || remote.data?.catalog.vehicles.find(v => v.id === b.vehicleId)?.name || b.vehicleId || 'ยังไม่ระบุรถ'
            const driverName = driverLabelFor(b.driverId) || 'ยังไม่ระบุคนขับ'
            return <tr key={b.id} className={[activeInc || endedHold ? 'dispatch-row-incident' : '', underway ? 'is-working' : ''].filter(Boolean).join(' ') || undefined}>
              <th scope="row"><span className="dispatch-tracking-patient">{b.patientName}</span><span className="dispatch-tracking-secondary dispatch-tracking-ref">{b.reference ?? b.id}</span><DirectionLabel direction={b.direction} /></th>
              <td><strong>{b.schedule ? dispatchTime(b.schedule.pickupAt) + ' น.' : 'ไม่มีเวลารับที่ยืนยัน'}</strong><span className="dispatch-tracking-secondary">{b.schedule ? dispatchDate(b.schedule.pickupAt) : `${staffWording(b.direction).when} ${dispatchDate(b.appointmentAt)}`}</span></td>
              <td>{b.details?.hospital || 'ไม่มีข้อมูลโรงพยาบาล'}</td>
              <td><span className="dispatch-tracking-vehicle">{vehicleLabel.split(' · ').map((part, index) => <span key={index}>{index > 0 && ' · '}<span className="dispatch-nowrap">{part}</span></span>)}</span><span className="dispatch-tracking-secondary">{driverName}</span></td>
              <td><div className="dispatch-status-stack">
                <StatusBadge booking={b} glyph />
                <TripProgress booking={b} />
                {minutesLate !== null && <span className="dispatch-incident-row-badge">เลยเวลาออก {minutesLate} นาที</span>}
                {activeInc && <span className="dispatch-incident-row-badge">มีเหตุขัดข้อง — รอจัดรถใหม่</span>}
                {isPastAppointment(b, now) && <span className="dispatch-incident-row-badge">เลยวันนัด — รอปิดงาน</span>}
                {!activeInc && endedHold && <span className="dispatch-incident-row-badge">{endedHold.event?.command === 'FAILED_PICKUP' ? 'รับผู้ป่วยไม่สำเร็จ' : 'เกิดเหตุขัดข้อง'} — รอยืนยันพร้อมรับงาน</span>}
              </div></td>
              <td><div className="dispatch-tracking-actions"><DispatchButton secondary onClick={() => openDetails(b)}>ดูสถานะ →</DispatchButton>
                {driverPhone && <a className="dispatch-urgent-call" href={`tel:${driverPhone.replace(/[^0-9+]/g, '')}`}><ServiceSymbol kind="phone" />โทรคนขับ</a>}</div></td>
            </tr>
          }) : <tr><td colSpan={6} className="dispatch-empty">{!date && effectiveTrackingScope === 'today' && !search && !filter ? 'ไม่มีงานรับส่งวันนี้ เลือกทั้งหมดเพื่อดูงานวันอื่น' : 'ไม่พบงานรับส่งที่ตรงกับตัวกรอง'}</td></tr>}</ServiceTable>
          <PaginationControls totalItems={monitoring.length} pageSize={DISPATCHER_PAGE_SIZE} page={monitoringPage} onPageChange={nextPage => { setMonitoringPage(nextPage); scrollToTrackingTop() }} label="แบ่งหน้าตารางติดตามงานรับส่ง" />
          <p className="dispatch-small">สถานะอัปเดตอัตโนมัติทุก {AUTO_REFRESH_MS / 1000} วินาที · แสดงหน้าละ {DISPATCHER_PAGE_SIZE} รายการ</p>
        </section>
      </>}
    </main>
    {readyHold && remote.data && <ResourceReadyDialog hold={readyHold} catalog={remote.data.catalog} onClose={() => setReadyHold(null)} onSaved={() => { setReadyHold(null); remote.reload(); setNotice({ message: 'ยืนยันพร้อมรับงานแล้ว' }) }} />}
    {expiring && <DispatchModal title="ยืนยันปิดงานเลยวันนัด" kind="dispatch-release-modal" onClose={() => { if (!busy) setExpiring(null) }}
      footer={<div className="dispatch-dialog-actions">
        <DispatchButton secondary data-initial-focus disabled={busy} onClick={() => setExpiring(null)}>กลับ</DispatchButton>
        <DispatchButton danger disabled={busy} onClick={() => void closeExpired()}>{busy ? <Busy>กำลังปิดงาน…</Busy> : 'ยืนยันปิดงาน'}</DispatchButton>
      </div>}
    >
      <div className="dispatch-ready-body">
        <p className="dispatch-ready-question">วันนัดผ่านไปแล้วโดยยังไม่ได้เริ่มเดินทาง ปิดงานนี้?</p>
        <dl className="dispatch-ready-facts">
          <div><dt>ผู้ป่วย</dt><dd>{expiring.patientName}<small>{expiring.reference ?? expiring.id}</small></dd></div>
          <div><dt>{staffWording(expiring.direction).whenTitle}</dt><dd>{dispatchDate(expiring.appointmentAt)} · {dispatchTime(expiring.appointmentAt)} น.<small>{expiring.details?.hospital || 'ไม่มีข้อมูลโรงพยาบาล'}</small></dd></div>
          {expiring.driverId && <div><dt>คนขับ</dt><dd>{driverLabelFor(expiring.driverId) || expiring.driverId}</dd></div>}
        </dl>
        <ul className="dispatch-expire-effects">
          <li>ย้ายไปประวัติด้วยสถานะ “{expiredLabel(expiring.apiStatus === 'ASSIGNED')}”</li>
          <li>ไม่ส่งข้อความแจ้งผู้จองหรือคนขับ</li>
        </ul>
        {expiring.driverId && <p className="dispatch-ready-note">หากผู้ป่วยอาจได้เดินทางจริงแล้ว กรุณาสอบถามคนขับก่อนปิดงาน</p>}
        {expiring.apiStatus !== 'ASSIGNED' && <><p className="dispatch-ready-note">งานนี้ไม่เคยได้จัดรถ กรุณาโทรหาผู้จองก่อนปิดงาน และแนะนำให้จองใหม่หากยังต้องเดินทาง</p>
          {expiring.details?.phone && <a className="dispatch-urgent-call" href={`tel:${expiring.details.phone.replace(/[^0-9+]/g, '')}`}><ServiceSymbol kind="phone" />โทรผู้จอง {formatPhone(expiring.details.phone)}</a>}</>}
        {expireError && <p className="dispatch-alert" role="alert">{expireError}</p>}
      </div>
    </DispatchModal>}
    {dialog && !modalBooking && <DispatchModal title="ไม่พบคำขอนี้" onClose={closeModal}><p>รายการนี้ไม่มีอยู่แล้ว กรุณาตรวจสอบรายการล่าสุด</p><DispatchButton secondary onClick={closeModal}>กลับไปตรวจสอบ</DispatchButton></DispatchModal>}
    {bookingDialogOpen && !modalIsTrip && modalBooking && <DispatchModal
      title="รายละเอียดงาน" kind="dispatch-details-modal dispatch-booking-review" onClose={closeModal}
      footer={isPastAppointment(modalBooking, now) ? <div className="dispatch-dialog-actions">{<ExpireButton disabled={busy} onClick={() => openExpire(modalBooking)} />}</div> : modalBooking.status === 'pending' && <>
        {error && <p className="dispatch-alert dispatch-review-error" role="alert">{error}</p>}
        <div className="dispatch-dialog-actions">
          <DispatchButton secondary danger disabled={busy} onClick={() => openRejection()}>ปฏิเสธคำขอ</DispatchButton>
          <DispatchButton disabled={busy || remote.loading} onClick={openApprovalConfirmation}>อนุมัติคำขอ</DispatchButton>
        </div>
      </>}
    >
      <div className="dispatch-details-heading">
        <div>
          <h3>{modalBooking.patientName}</h3>
          <div className="dispatch-copy-inline">
            <p>เลขที่คำขอ · {modalBooking.reference ?? modalBooking.id}</p>
            <CopyInlineButton value={modalBooking.reference ?? modalBooking.id} subject="เลขที่คำขอ" />
          </div>
          {modalBooking.createdAt && <p>ส่งคำขอ {dispatchDate(modalBooking.createdAt)} {dispatchTime(modalBooking.createdAt)} น.</p>}
        </div>
        <StatusBadge booking={modalBooking} />
      </div>
      {modalBooking.schedule && <TripProgress booking={modalBooking} labelled />}
      <section className="dispatch-appointment">
        <h3><ServiceSymbol kind="calendar" />{staffWording(modalBooking.direction).whenTitle}</h3>
        <DirectionLabel direction={modalBooking.direction} />
        <strong>{modalBooking.details?.hospital || 'ไม่มีข้อมูลโรงพยาบาล'}</strong>
        <time dateTime={modalBooking.appointmentAt}>{dispatchDate(modalBooking.appointmentAt)} · <span>{dispatchTime(modalBooking.appointmentAt)} น.</span></time>
      </section>
      {!['COMPLETED', 'CANCELLED', 'REJECTED', 'ABORTED'].includes(modalBooking.apiStatus ?? '') && <PossibleDuplicates key={`${modalBooking.id}/${modalBooking.appointmentAt}`} bookingId={modalBooking.id} />}
      {pickupAndContactSections(modalBooking)}
      {modalBooking.schedule && <section className="dispatch-detail-section">
        <h3><ServiceSymbol kind="vehicle" />รถและคนขับที่ได้รับมอบหมาย</h3>
        <dl>
          <div><dt>รถรับส่ง</dt><dd>{state.vehicles.find(v => v.id === modalBooking.vehicleId)?.label || modalBooking.vehicleId || 'ยังไม่ระบุรถ'}</dd></div>
          <div><dt>คนขับ</dt><dd>{state.drivers.find(d => d.id === modalBooking.driverId)?.name || modalBooking.driverId || 'ยังไม่ระบุคนขับ'}</dd></div>
        </dl>
        <ScheduleSummary booking={modalBooking} schedule={modalBooking.schedule} showAppointment={false} />
      </section>}
      {isPastAppointment(modalBooking, now) && <p className="dispatch-alert">เลยวันนัดแล้ว และยังไม่ได้เริ่มเดินทาง จัดรถหรืออนุมัติไม่ได้ กรุณาปิดงานนี้</p>}
      {modalBooking.status === 'approved' && !modalBooking.schedule && !isPastAppointment(modalBooking, now) && <DispatchButton onClick={() => { setError(''); navigate(`/dispatcher/assignment?booking=${encodeURIComponent(modalBooking.id)}`) }}>ไปจัดรถและคนขับ →</DispatchButton>}
      {remote.data && ['APPROVED', 'SCHEDULED'].includes(modalBooking.apiStatus ?? '') && !isPastAppointment(modalBooking, now) && <DispatcherOperations key={`${modalBooking.id}:${modalBooking.revision}`} booking={remote.data.rows.find(row => row.id === modalBooking.id)!} catalog={remote.data.catalog} bookings={remote.data.rows} onBusyChange={value => { submitting.current = value; setBusy(value) }} onSaved={() => { submitting.current = false; setBusy(false); closeModal(); remote.reload(); setNotice({ message: 'บันทึกการดำเนินการแล้ว' }) }} />}
    </DispatchModal>}
    {dialog === 'approve' && modalBooking && <DispatchModal
      title="ยืนยันอนุมัติคำขอ" onClose={returnToApprovalDetails}
      footer={<div className="dispatch-dialog-actions">
        <DispatchButton secondary data-initial-focus disabled={busy} onClick={returnToApprovalDetails}>กลับไปตรวจสอบ</DispatchButton>
        <DispatchButton disabled={busy || remote.loading || modalBooking.status !== 'pending'} onClick={() => void decide('approved')}>{busy ? <Busy>กำลังอนุมัติ…</Busy> : 'ยืนยันอนุมัติ'}</DispatchButton>
      </div>}
    >
      <p>{modalBooking.patientName}</p>
      <DirectionLabel direction={modalBooking.direction} />
      <p>เลขที่คำขอ · {modalBooking.reference ?? modalBooking.id}</p>
      {modalBooking.status !== 'pending' && <p className="dispatch-alert" role="alert">คำขอนี้ได้รับการพิจารณาแล้ว</p>}
      {error && <p className="dispatch-alert" role="alert">{error}</p>}
    </DispatchModal>}
    {dialog === 'reject' && modalBooking && <DispatchModal title="ปฏิเสธคำขอ" kind="dispatch-reject-modal" onClose={closeModal}>
      <form id="dispatcher-reject-form" noValidate onSubmit={e => { e.preventDefault(); decide('rejected') }}>
        <fieldset className="dispatch-rejection-kinds" disabled={busy} aria-describedby={error && !rejectionKind ? 'rejection-error' : undefined}>
          <legend className="dispatch-rejection-label">สาเหตุที่ปฏิเสธ</legend>
          {([['capacity', 'ไม่มีรถหรือคนขับว่าง'], ['other', 'เหตุผลอื่น']] as const).map(([kind, label], index) => <label key={kind}>
            <input id={`rejection-${kind}`} type="radio" name="rejection-kind" required data-initial-focus={index === 0 ? true : undefined} checked={rejectionKind === kind} onChange={() => { setRejectionKind(kind); setError('') }} />{label}
          </label>)}
        </fieldset>
        <label className="dispatch-rejection-label" htmlFor="rejection-reason">เหตุผลการปฏิเสธ<FieldNeed /></label>
        <div className="booking-field"><textarea id="rejection-reason" required rows={4} disabled={busy} value={reason} maxLength={500} placeholder="ระบุเหตุผลให้ผู้จองทราบ" aria-invalid={!!error && !!rejectionKind} aria-describedby={error && rejectionKind ? 'rejection-error' : undefined} onChange={e => { setReason(e.target.value); setError('') }} /></div>
        {error && <p id="rejection-error" role="alert" className="dispatch-alert">{error}</p>}
      </form>
      <div className="dispatch-dialog-actions"><DispatchButton secondary disabled={busy} onClick={() => { setError(''); setParams({ booking: modalBooking.id, dialog: 'details' }, { replace: true }) }}>กลับไปตรวจสอบ</DispatchButton><DispatchButton danger disabled={busy || remote.loading || modalBooking.status !== 'pending'} type="submit" form="dispatcher-reject-form">ยืนยันปฏิเสธคำขอ</DispatchButton></div>
    </DispatchModal>}
    {modalIsTrip && modalBooking && <DispatchModal
      title="ติดตามสถานะงานรับส่ง" kind="dispatch-details-modal dispatch-booking-review dispatch-tracking-modal dispatch-trip-modal" onClose={closeModal}
    >
      <div className="dispatch-details-heading">
        <div>
          <h3>{modalBooking.patientName}</h3>
          <div className="dispatch-copy-inline">
            <p>เลขที่คำขอ · {modalBooking.reference ?? modalBooking.id}</p>
            <CopyInlineButton value={modalBooking.reference ?? modalBooking.id} subject="เลขที่คำขอ" />
          </div>
        </div>
        <StatusBadge booking={modalBooking} />
      </div>
      <section className="dispatch-tracking-progress">
        <h3><ServiceSymbol kind="route" />ความคืบหน้าของงาน</h3>
        {modalBooking.cancellation && <p className="dispatch-alert">ยกเลิกแล้ว · {modalBooking.cancellation.reason}</p>}
        <TripProgress booking={modalBooking} labelled />
        {(!tripProgress(modalBooking) || modalBooking.incidentOpen || modalBooking.resourceHold) && <ol className="dispatch-tracking-steps">
          {!tripProgress(modalBooking) && <li>{dispatchStatus(modalBooking)}</li>}
          {modalBooking.incidentOpen && <li>มีเหตุขัดข้องที่ยังไม่คลี่คลาย</li>}
          {modalBooking.resourceHold && <li>รถหรือคนขับยังถูกระงับความพร้อม</li>}
        </ol>}
        <p className="dispatch-small">อัปเดตตามที่คนขับรายงานล่าสุด</p>
      </section>
      <section className="dispatch-appointment">
        <h3><ServiceSymbol kind="calendar" />กำหนดการรับส่ง</h3>
        <DirectionLabel direction={modalBooking.direction} />
        <strong>{modalBooking.details?.hospital || 'ไม่มีข้อมูลโรงพยาบาล'}</strong>
        <p>{staffWording(modalBooking.direction).whenTitle} · <time dateTime={modalBooking.appointmentAt}>{dispatchDate(modalBooking.appointmentAt)} · <span>{dispatchTime(modalBooking.appointmentAt)} น.</span></time></p>
        {/* On a trip home the planned pickup is the chosen time itself, so it is shown once. */}
        {!(modalBooking.direction === 'TO_HOME' && modalBooking.schedule) && <p>เวลารับตามแผน · {modalBooking.schedule
          ? <time dateTime={modalBooking.schedule.pickupAt}>{dispatchDate(modalBooking.schedule.pickupAt)} · <span>{dispatchTime(modalBooking.schedule.pickupAt)} น.</span></time>
          : 'ยังไม่ได้มอบหมาย'}</p>}
        <dl className="dispatch-tracking-resources">
          <div><dt>รถรับส่ง</dt><dd>{state.vehicles.find(v => v.id === modalBooking.vehicleId)?.label || 'ยังไม่มีรถ'}</dd></div>
          <div><dt>คนขับ</dt><dd>{state.drivers.find(d => d.id === modalBooking.driverId)?.name || 'ยังไม่มีคนขับ'}</dd></div>
        </dl>
      </section>
      {modalBooking.schedule && <section className="dispatch-detail-section">
        <h3><ServiceSymbol kind="clock" />เวลาเดินทางตามแผน</h3>
        <ScheduleSummary booking={modalBooking} schedule={modalBooking.schedule} showAppointment={false} />
      </section>}
      {pickupAndContactSections(modalBooking)}
      {isPastAppointment(modalBooking, now) ? <section className="dispatch-detail-section">
        <h3>เลยวันนัดแล้ว</h3>
        <p className="dispatch-alert">งานนี้เลยวันนัดแล้วและคนขับยังไม่ได้เริ่มงาน กรุณาปิดงาน</p>
        {<ExpireButton disabled={busy} onClick={() => openExpire(modalBooking)} />}
      </section> : remote.data && <DispatcherOperations onReady={hold => { closeModal(); setReadyHold(hold) }} key={`${modalBooking.id}:${modalBooking.revision}`} booking={remote.data.rows.find(row => row.id === modalBooking.id)!} catalog={remote.data.catalog} bookings={remote.data.rows} onBusyChange={value => { submitting.current = value; setBusy(value) }} onSaved={() => { submitting.current = false; setBusy(false); closeModal(); remote.reload(); setNotice({ message: 'บันทึกการดำเนินการแล้ว' }) }} />}
    </DispatchModal>}
  </div>
}
