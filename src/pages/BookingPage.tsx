import { Busy, Loading } from '../components/Loading'
import { formatMunicipalPhone } from '../utils/municipalPhone'
import { PickupMap } from '../components/LocationMap'
import { BookingHistoryCard, BookingSummaryCard } from '../components/BookingSummaryCard'
import { OwnSameDayBookings } from '../components/SameDayBookings'
import { groupByMonth, HISTORY_FIRST, nearDateLabel, noVehicleNotice } from '../services/citizenBookingList'
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { BookingTripTimeline } from '../components/BookingTripTimeline'
import { AppointmentPicker } from '../components/AppointmentPicker'
import { BookingButton, BookingCard, BookingHeader, BookingIcon, BookingModal, BookingProgress, EmergencyLink } from '../components/BookingUI'
import { emptyBooking, formatPhone, PATIENT_TITLES, patientNameWithTitle, relationshipLabels, thaiDate, validatePatient, validatePickup } from '../services/booking'
import type { BookingDetails } from '../services/booking'
import { ServiceSymbol } from '../components/ServiceSymbol'
import { DirectionLabel } from '../components/DirectionLabel'
import { bookingWording, pinLabel } from '../services/bookingWording'
import { directionLabels, type TripDirection } from '../domain/direction'
import { bookingStatusLabel } from '../services/dispatcherApi'
import { bookingPages } from '../services/bookingPages'
import { citizenRequest, citizenError, initializeCitizen, refreshCitizenConfig, useCitizenSession } from '../services/citizenSession'
import { ApiError } from '../services/api'
import { applyProfile, canCitizenCancel, citizenBooking, intakeFields, profileFields, type CitizenBooking, type CitizenCatalog, type PatientProfile } from '../services/citizenApi'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import '../booking.css'

/** FR-067: the same interval as the driver and dispatcher pages. */
const AUTO_UPDATE_MS = 25_000
const finishedStatuses = ['COMPLETED', 'CANCELLED', 'REJECTED', 'ABORTED']

const TERMINAL_STATUSES = new Set(['COMPLETED', 'CANCELLED', 'REJECTED', 'ABORTED'])
// Citizens look for their next trip first: unfinished bookings by nearest appointment, then finished ones newest first.
function citizenListGroups<T extends { apiStatus?: string; appointmentAt: string }>(bookings: T[]) {
  const time = (row: T) => Date.parse(row.appointmentAt)
  const active = bookings.filter(row => !TERMINAL_STATUSES.has(row.apiStatus ?? '')).sort((a, b) => time(a) - time(b))
  const finished = bookings.filter(row => TERMINAL_STATUSES.has(row.apiStatus ?? '')).sort((a, b) => time(b) - time(a))
  return [{ title: 'การจองที่กำลังดำเนินการ', bookings: active }, { title: 'ประวัติการจอง', bookings: finished }].filter(group => group.bookings.length)
}

const initialBookingForm = (): BookingDetails => ({ ...emptyBooking(), pickupAddress: '', villageId: '', landmark: '' })
export function BookingPage({ singleSavedProfile = false, allowManualPickupCoordinates = true, showSeparateProfileSave = true, showManualRefresh = true }: {
  singleSavedProfile?: boolean
  allowManualPickupCoordinates?: boolean
  showSeparateProfileSave?: boolean
  showManualRefresh?: boolean
}) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const path = pathname.replace(/^\/booking\/?/, '').split('/')
  const screen = path[0]
  const session = useCitizenSession()
  const [catalog, setCatalog] = useState<CitizenCatalog>({ hospitals: [], villages: [] })
  const [rows, setRows] = useState<CitizenBooking[]>([])
  const [profiles, setProfiles] = useState<PatientProfile[]>([])
  const [loadedKey, setLoadedKey] = useState('')
  const [loadError, setLoadError] = useState('')
  const [version, setVersion] = useState(0)
  const [listRange, setListRange] = useState({ owner: '', pages: 1 })
  const [allHistory, setAllHistory] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [consent, setConsent] = useState<{ id: string; version: string; owner: string } | null>(null)
  const [consentBusy, setConsentBusy] = useState<'' | 'accept' | 'decline'>('')
  const [consentError, setConsentError] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const [saveProfile, setSaveProfile] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [profileBusy, setProfileBusy] = useState(false)
  const detailId = path[1]
  const pages = listRange.owner === session.user?.id ? listRange.pages : 1
  const requestKey = `${session.user?.id ?? ''}/${detailId ?? ''}/${detailId || screen === 'bookings' ? screen : ''}/${version}/${pages}`
  const loading = loadedKey !== requestKey
  const state = { bookings: rows.map(row => citizenBooking(row, catalog)) }
  const [draft, setDraft] = useState<BookingDetails>(initialBookingForm)
  const words = bookingWording(draft.direction)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [picker, setPicker] = useState<'date' | 'time' | null>(null)
  // FR-057: which hours of the chosen day are fully booked. The server checks again at submission.
  const [slots, setSlots] = useState<{ date: string; fullHours: number[] }>({ date: '', fullHours: [] })
  const [slotsChecked, setSlotsChecked] = useState('')
  const checkingHours = !!draft.date && slotsChecked !== draft.date && slots.date !== draft.date
  const fullHours = slots.date === draft.date ? slots.fullHours : []
  const chosenHourFull = !!draft.time && fullHours.includes(Number(draft.time.slice(0, 2)))
  const [cancelError, setCancelError] = useState('')
  const [updated, setUpdated] = useState<{ at: string; stale: boolean } | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [cancelConfirmId, setCancelConfirmId] = useState<string | null>(null)
  const [privacyOpen, setPrivacyOpen] = useState(false)
  const [consentDeclined, setConsentDeclined] = useState(false)
  const [locationError, setLocationError] = useState('')
  const [locatingPath, setLocatingPath] = useState<string | null>(null)
  const locating = locatingPath === pathname
  const addressPickup = draft.pickupMethod === 'address'
  const savedProfile = singleSavedProfile ? profiles[0] : undefined
  const profileIdToSave = draft.patientProfileId ?? savedProfile?.id
  const locationRequest = useRef(0)
  const gpsActive = draft.pickup?.accuracy !== undefined
  const [sending, setSending] = useState(false)
  const [intakeUncertain, setIntakeUncertain] = useState(false)
  const [saveError, setSaveError] = useState('')
  const sendingRef = useRef(false)
  const submittedId = useRef<string | null>(null)
  const pendingIntake = useRef<(ReturnType<typeof intakeFields> & { requestId: string }) | null>(null)
  const root = useRef<HTMLElement>(null)
  const scrollRestore = useRef<{ pathname: string; top: number } | null>(null)
  const errorFocusPending = useRef(false)
  const saved = state.bookings.find(b => b.id === path[1])
  const savedRow = rows.find(row => row.id === path[1])
  const citizenCanCancel = () => canCitizenCancel(savedRow)
  const currentConsent = consent?.owner === session.user?.id && consent?.version === session.config?.noticeVersion ? consent : null
  const previousOwner = useRef<string | null>(null)
  useEffect(() => { void initializeCitizen() }, [])
  useEffect(() => {
    if (!session.user) return
    if (previousOwner.current && previousOwner.current !== session.user.id) {
      setDraft(initialBookingForm()); setConsent(null); submittedId.current = null; pendingIntake.current = null; setIntakeUncertain(false)
    }
    previousOwner.current = session.user.id
  }, [session.user])
  useEffect(() => {
    if (!session.user) return
    let active = true
    Promise.all([citizenRequest<CitizenCatalog>('/catalog'), bookingPages<CitizenBooking>(citizenRequest, '/bookings', pages), citizenRequest<{ profiles: PatientProfile[] }>('/profiles'),
      detailId ? citizenRequest<CitizenBooking>(`/bookings/${encodeURIComponent(detailId)}`) : Promise.resolve(null)]).then(([master, bookings, savedProfiles, detail]) => {
      if (!active) return
      setLoadError(''); setCatalog(master); setProfiles(savedProfiles.profiles)
      setHasMore(bookings.hasMore)
      setUpdated({ at: new Date().toISOString(), stale: false }); setAnnouncement('')
      setRows(detail ? [...bookings.bookings.filter(row => row.id !== detail.id), detail] : bookings.bookings)
    }).catch(error => { if (active) { setRows([]); setLoadError(citizenError(error)) } }).finally(() => { if (active) setLoadedKey(requestKey) })
    return () => { active = false }
  // Revalidate each detail/status/cancellation entry, without reloading on draft edits.
  }, [session.user, detailId, requestKey, pages])
  // FR-067: follow changes quietly while a status or list is on screen. Forms, the cancellation confirmation and
  // finished bookings never refresh.
  const autoUpdate = !!session.user && !loading && !loadError && !(detailId && cancelConfirmId === detailId)
    && (screen === 'bookings' || (screen === 'status' && !!savedRow && !finishedStatuses.includes(savedRow.status)))
  useEffect(() => {
    if (!autoUpdate) return
    let active = true, checking = false
    const check = async () => {
      if (checking || document.visibilityState === 'hidden') return
      checking = true
      try {
        const next = detailId
          ? { bookings: [await citizenRequest<CitizenBooking>(`/bookings/${encodeURIComponent(detailId)}`)], hasMore: null }
          : await bookingPages<CitizenBooking>(citizenRequest, '/bookings', pages)
        if (!active) return
        const changed = next.bookings.filter(row => rows.some(old => old.id === row.id && bookingStatusLabel(citizenBooking(old, catalog)) !== bookingStatusLabel(citizenBooking(row, catalog))))
        if (changed.length) setAnnouncement(changed.map(row => `${row.patientName}: ${bookingStatusLabel(citizenBooking(row, catalog))}`).join(', '))
        setUpdated({ at: new Date().toISOString(), stale: false })
        if (next.hasMore !== null) setHasMore(next.hasMore)
        setRows(detailId ? [...rows.filter(row => row.id !== detailId), ...next.bookings] : next.bookings)
      } catch (error) {
        if (!active) return
        // An outage keeps the last status on screen; lost access never does.
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) { setRows([]); setLoadError(citizenError(error)) }
        else setUpdated(current => current && { ...current, stale: true })
      } finally { checking = false }
    }
    const timer = window.setInterval(() => void check(), AUTO_UPDATE_MS)
    const onReturn = () => void check()
    document.addEventListener('visibilitychange', onReturn)
    window.addEventListener('online', onReturn)
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', onReturn); window.removeEventListener('online', onReturn) }
  }, [autoUpdate, detailId, pages, rows, catalog])
  useEffect(() => {
    if (!session.user || screen !== 'patient' || !draft.date) return
    let active = true
    citizenRequest<{ date: string; fullHours: number[] }>(`/booking-slots?date=${draft.date}`)
      .then(result => { if (active && Array.isArray(result.fullHours)) setSlots(result) }).catch(() => undefined).finally(() => { if (active) setSlotsChecked(draft.date) })
    return () => { active = false }
  // Refresh when the picker opens, so an hour taken meanwhile shows as full.
  }, [session.user, screen, draft.date, picker])
  const go = (next = '', scrollTop?: number) => {
    const destination = `/booking${next ? `/${next}` : ''}`
    scrollRestore.current = scrollTop === undefined ? null : { pathname: destination, top: scrollTop }
    setErrors({})
    navigate(destination)
  }
  const rememberScroll = () => {
    if (scrollRestore.current?.pathname !== pathname) scrollRestore.current = { pathname, top: window.scrollY }
  }
  const refresh = () => { rememberScroll(); setVersion(value => value + 1) }
  const update = <K extends keyof BookingDetails>(key: K, value: BookingDetails[K]) => {
    setDraft(d => ({ ...d, [key]: value }))
    setErrors(e => { const next = { ...e }; delete next[key === 'patientTitle' ? 'patientName' : key]; return next })
  }
  useLayoutEffect(() => {
    if (scrollRestore.current?.pathname !== pathname) {
      scrollRestore.current = null
      window.scrollTo(0, 0)
    }
    root.current?.querySelector<HTMLHeadingElement>('h1')?.focus({ preventScroll: true })
  }, [pathname])
  useEffect(() => {
    const position = scrollRestore.current
    if (!loading && !loadError && position?.pathname === pathname) {
      const frame = requestAnimationFrame(() => {
        if (scrollRestore.current !== position) return
        scrollRestore.current = null
        window.scrollTo({ top: position.top, behavior: 'instant' })
      })
      return () => cancelAnimationFrame(frame)
    }
  }, [loading, loadError, pathname])
  useEffect(() => {
    if (!sending && errorFocusPending.current) {
      const invalid = root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
      if (invalid) { errorFocusPending.current = false; invalid.focus() }
    }
  }, [errors, sending, pathname])
  useEffect(() => {
    return () => { locationRequest.current += 1 }
  }, [pathname])
  function useCurrentLocation() {
    if (locating) return
    setLocationError('')
    if (!window.isSecureContext || !navigator.geolocation) {
      setLocationError('อุปกรณ์หรือการเชื่อมต่อนี้ไม่รองรับตำแหน่ง กรุณาเปิดผ่าน HTTPS หรือเลือกจุดรับเอง')
      return
    }
    const request = ++locationRequest.current
    setLocatingPath(pathname)
    navigator.geolocation.getCurrentPosition(position => {
      if (request !== locationRequest.current) { setLocatingPath(null); return }
      setLocatingPath(null)
      const { latitude, longitude, accuracy } = position.coords
      const pickup = { x: 50, y: 50, latitude, longitude, accuracy, label: `ตำแหน่งปัจจุบัน (${latitude.toFixed(6)}, ${longitude.toFixed(6)})` }
      update('pickup', pickup)
    }, error => {
      if (request !== locationRequest.current) { setLocatingPath(null); return }
      setLocatingPath(null)
      setLocationError(error.code === 1 ? 'กรุณาอนุญาตให้เว็บไซต์เข้าถึงตำแหน่งในการตั้งค่าเบราว์เซอร์ หรือเลือกจุดรับเอง' : error.code === 3 ? 'ใช้เวลาค้นหาตำแหน่งนานเกินไป กรุณาลองอีกครั้ง หรือเลือกจุดรับเอง' : 'ไม่สามารถรับตำแหน่งจากอุปกรณ์ได้ กรุณาลองอีกครั้ง หรือเลือกจุดรับเอง')
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 })
  }
  function showErrors(next: Record<string, string>) {
    errorFocusPending.current = true
    setErrors(next)
  }
  function showFieldError(error: unknown) {
    if (error instanceof ApiError && error.field) {
      const field = ({ contactPhone: 'phone', requesterName: 'contactName', latitude: 'pickup', longitude: 'pickup', hospitalId: 'hospital', mobility: 'assistance', assistance: 'extras' } as Record<string, string>)[error.field] ?? error.field
      go(['patientName', 'contactName', 'relationship', 'phone', 'hospital', 'time'].includes(field) ? 'patient' : 'assistance')
      showErrors({ [field]: ['PICKUP_VILLAGE_UNAVAILABLE', 'BOOKING_HOUR_FULL', 'BOOKING_NOT_HOURLY'].includes(error.code ?? '') ? citizenError(error, draft.direction) : 'กรุณาตรวจสอบข้อมูลในช่องนี้อีกครั้ง' })
    }
  }
  function patientNext() {
    const next = validatePatient(draft)
    if (!next.time && chosenHourFull) next.time = 'ชั่วโมงนี้มีผู้จองเต็มแล้ว กรุณาเลือกเวลาอื่น'
    if (Object.keys(next).length) showErrors(next)
    else go('assistance')
  }
  function assistanceNext() {
    const next = validatePickup(draft)
    if (Object.keys(next).length) { showErrors(next); return }
    go('review')
  }
  async function submit() {
    if (sendingRef.current) return
    const scrollTop = window.scrollY
    if (submittedId.current) { go(`submitted/${submittedId.current}`, scrollTop); return }
    if (!pendingIntake.current) {
      const next = validatePatient(draft)
      if (Object.keys(next).length) { go('patient'); showErrors(next); return }
      if (!currentConsent) { go('privacy'); return }
      const pickupErrors = validatePickup(draft)
      if (Object.keys(pickupErrors).length) { go('assistance'); showErrors(pickupErrors); return }
    }
    sendingRef.current = true
    setSending(true)
    setSaveError('')
    // Yield a paint so the reference's submitting state is announced before the local save.
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    try {
      if (!pendingIntake.current) {
        if (!currentConsent) { go('privacy'); return }
        const latestErrors = validatePatient(draft)
        if (Object.keys(latestErrors).length) { go('patient'); showErrors(latestErrors); return }
        const config = await refreshCitizenConfig()
        if (config.noticeVersion !== currentConsent.version) { setConsent(null); update('acknowledged', false); go('privacy'); return }
        let submission = draft
        if (saveProfile) {
          const profile = await citizenRequest<PatientProfile>(profileIdToSave ? `/profiles/${profileIdToSave}` : '/profiles', { ...profileFields(draft), consentId: currentConsent.id })
          setProfiles(current => [...current.filter(row => row.id !== profile.id), profile])
          update('patientProfileId', profile.id); setSaveProfile(false)
          submission = { ...draft, patientProfileId: profile.id }
        }
        pendingIntake.current = { ...intakeFields(submission, currentConsent.id), requestId: crypto.randomUUID() }
      }
      const booking = await citizenRequest<CitizenBooking>('/bookings', pendingIntake.current)
      pendingIntake.current = null; setIntakeUncertain(false)
      setRows(current => [...current.filter(row => row.id !== booking.id), booking])
      submittedId.current = booking.id
      go(`submitted/${booking.id}`, scrollTop)
    } catch (error) {
      if (error instanceof ApiError && [400,403,404,409,415,422].includes(error.status)) pendingIntake.current = null
      setIntakeUncertain(!!pendingIntake.current)
      setSaveError(citizenError(error, draft.direction))
      if (error instanceof ApiError && error.field === 'consentId') {
        setConsent(null); update('acknowledged', false); setConsentError('กรุณาอ่านประกาศและบันทึกการตัดสินใจล่าสุดอีกครั้ง')
        await refreshCitizenConfig().catch(() => undefined)
        go('privacy'); return
      }
      showFieldError(error)
    }
    finally { setSending(false); sendingRef.current = false }
  }
  const field = (key: 'patientName' | 'contactName' | 'phone', label: string, placeholder: string) => <div className="booking-field"><label htmlFor={key}>{label} *</label><input id={key} name={key} required value={draft[key]} type={key === 'phone' ? 'tel' : 'text'} inputMode={key === 'phone' ? 'tel' : 'text'} autoComplete={key === 'phone' ? 'tel' : key === 'contactName' || draft.bookingFor === 'self' ? 'name' : 'off'} placeholder={placeholder}  aria-invalid={!!errors[key]} aria-describedby={errors[key] ? `${key}-error` : undefined} onChange={e => update(key, e.target.value)} />{error(key)}</div>
  const error = (key: string) => errors[key] ? <span className="booking-error" id={`${key}-error`} role="alert">{errors[key]}</span> : null
  const selection = (key: 'hospital' | 'relationship', label: string, placeholder: string, values: string[]) => <div className="booking-field"><label htmlFor={key}>{label} *</label><select id={key} required value={draft[key]} aria-invalid={!!errors[key]} aria-describedby={errors[key] ? `${key}-error` : undefined} onChange={e => update(key, e.target.value)}><option value="">{placeholder}</option>{values.map(value => <option key={value}>{value}</option>)}</select>{error(key)}</div>
  const edit = (target: string, label: string) => <button type="button" disabled={profileBusy || sending || intakeUncertain} className="booking-edit" aria-label={`แก้ไข ${label}`} onClick={() => go(target)}>แก้ไข</button>
  function start() {
    const next = initialBookingForm()
    submittedId.current = null
    pendingIntake.current = null
    setIntakeUncertain(false)
    setDraft(next)
    setLocationError('')
    setConsent(null); setSaveProfile(false); setProfileError(''); setSaveError('')
    go('direction')
  }
  // FR-058: the chosen time means something else in the other direction, so it is asked again; the rest stays.
  function chooseDirection(direction: TripDirection) {
    setDraft(current => current.direction === direction ? current : { ...current, direction, time: '' })
    go(currentConsent ? 'patient' : 'privacy')
  }
  function openPin() { root.current?.querySelector<HTMLElement>('.pickup-map-frame')?.focus() }
  function selectPoint(latitude: number, longitude: number, label?: string) {
    locationRequest.current += 1
    setLocatingPath(null)
    update('pickup', { x: 50, y: 50, latitude, longitude, label: label || words.pinned })
  }
  function showAllHistory() {
    setAllHistory(true)
    // The button is gone now; continue from the first trip it revealed.
    requestAnimationFrame(() => document.querySelectorAll<HTMLElement>('.booking-summary-card.is-history')[HISTORY_FIRST]?.focus())
  }
  async function decideConsent(accepted: boolean) {
    if (consentBusy || !session.config || !session.user) return
    setConsentBusy(accepted ? 'accept' : 'decline'); setConsentError('')
    try {
      const config = await refreshCitizenConfig()
      if (!config || config.noticeVersion !== session.config.noticeVersion || config.noticeText !== session.config.noticeText) {
        setConsent(null); update('acknowledged', false); setConsentError('ประกาศเปลี่ยนแล้ว กรุณาอ่านประกาศล่าสุดและยืนยันอีกครั้ง'); return
      }
      const result = await citizenRequest<{ id: string }>('/consents', { accepted, noticeVersion: config.noticeVersion })
      if (accepted) { setConsent({ id: result.id, version: config.noticeVersion, owner: session.user.id }); go('patient') }
      else { setConsent(null); update('acknowledged', false); setConsentDeclined(true) }
    } catch (error) { setConsentError(citizenError(error)) }
    finally { setConsentBusy('') }
  }
  async function persistProfile() {
    if (profileBusy || !currentConsent) return
    setProfileBusy(true); setProfileError('')
    try {
      const profile = await citizenRequest<PatientProfile>(profileIdToSave ? `/profiles/${profileIdToSave}` : '/profiles', { ...profileFields(draft), consentId: currentConsent.id })
      setProfiles(current => [...current.filter(row => row.id !== profile.id), profile]); update('patientProfileId', profile.id)
      setSaveProfile(false)
    } catch (error) {
      setProfileError(`บันทึกข้อมูลผู้ป่วยไม่สำเร็จ: ${citizenError(error, draft.direction)}`)
      if (error instanceof ApiError && error.field === 'consentId') {
        setConsent(null); update('acknowledged', false); go('privacy'); return
      }
      showFieldError(error)
    }
    finally { setProfileBusy(false) }
  }
  async function cancelOwn() {
    if (!savedRow || loading || cancelling || !canCitizenCancel(savedRow)) return
    setCancelling(true); setCancelError('')
    try {
      const result = await citizenRequest<CitizenBooking>(`/bookings/${savedRow.id}/commands`, { eventId: crypto.randomUUID(), expectedRevision: savedRow.revision, expectedExecutionVersion: savedRow.executionVersion, command: { type: 'CANCEL', reason: 'ผู้จองยกเลิกก่อนคนขับเริ่มงาน' } })
      setRows(current => current.map(row => row.id === result.id ? result : row))
      setCancelConfirmId(null)
      if (screen === 'cancel') go(`status/${result.id}`, window.scrollY)
    } catch (error) {
      setCancelError(citizenError(error))
      if (screen === 'status' && error instanceof ApiError && error.status === 409) refresh()
    }
    finally { setCancelling(false) }
  }
  let content: ReactNode
  const updatedLine = autoUpdate && updated && <p className={`booking-updated-at${updated.stale ? ' is-stale' : ''}`}><i aria-hidden="true" />{updated.stale ? `เชื่อมต่อไม่ได้ กำลังลองใหม่ · ข้อมูลเมื่อ ${dispatchTime(updated.at)} น.` : `อัปเดตล่าสุด ${dispatchTime(updated.at)} น.`}</p>
  const municipalContact = session.config?.contactPhone && <a className="booking-home-link" href={`tel:${session.config.contactPhone}`}>ติดต่อเทศบาล {formatMunicipalPhone(session.config.contactPhone)}</a>
  const callMunicipality = session.config?.contactPhone ? <a className="booking-button booking-link-button" href={`tel:${session.config.contactPhone}`}>โทรติดต่อเทศบาล {formatMunicipalPhone(session.config.contactPhone)}</a> : <p>ยังไม่ได้ตั้งค่าหมายเลขเทศบาล กรุณาติดต่อผ่าน LINE OA</p>
  const noVehicle = saved ? noVehicleNotice(saved) : ''
  const contactFooter = <footer className="booking-contact-footer"><EmergencyLink />{municipalContact}</footer>
  if (!session.user || session.busy) return <div className="booking-shell"><main className="booking-screen"><BookingHeader title="จองรถรับส่งผู้ป่วย" />{session.busy ? <Loading page>กำลังยืนยันตัวตนผ่าน LINE…</Loading> : <p role="status">{session.error}</p>}{!session.busy && <BookingButton onClick={() => void initializeCitizen(true)}>ลองเชื่อมต่อ LINE อีกครั้ง</BookingButton>}{contactFooter}</main></div>
  if (['privacy', 'patient', 'assistance', 'pickup', 'review'].includes(screen) && !draft.direction) return <Navigate to="/booking/direction" replace />
  if (['patient', 'assistance', 'pickup', 'review'].includes(screen) && !currentConsent) return <Navigate to="/booking/privacy" replace />
  if (['submitted', 'status', 'cancel'].includes(screen) && !saved && !loading && !loadError) return <Navigate to="/booking/bookings" replace />
  // Home reminds the citizen of unfinished bookings, nearest appointment first, so they need not know to open the list.
  const activeHomeBookings = screen === '' ? citizenListGroups(state.bookings).find(group => group.title === 'การจองที่กำลังดำเนินการ')?.bookings ?? [] : []
  if (loading || loadError) content = <><BookingHeader title="รายการจองรถ" />{loadError ? <p role="alert">{loadError}</p> : <Loading page>กำลังโหลดข้อมูล…</Loading>}{(showManualRefresh || loadError) && <BookingButton disabled={loading} onClick={refresh}>{showManualRefresh ? 'โหลดข้อมูลล่าสุด' : 'ลองอีกครั้ง'}</BookingButton>}</>
  else if (screen === '') content = <>
    <BookingHeader title="จองรถรับส่งผู้ป่วย" />
    <section className="booking-hero"><div className="booking-hero-icons"><BookingIcon name="medical" /><BookingIcon name="ambulance" /><BookingIcon name="pin" /></div><h2>ไปโรงพยาบาลหรือกลับบ้าน</h2><p>จองง่ายใน 3 ขั้นตอน</p></section>
    {activeHomeBookings.length > 0 && <button type="button" className="booking-home-active" onClick={() => go(activeHomeBookings.length === 1 ? `status/${activeHomeBookings[0].id}` : 'bookings')}>
      <ServiceSymbol kind="clock" />
      <span className="booking-home-active-text">
        <strong>{activeHomeBookings.length === 1 ? 'คุณมีการจองที่กำลังดำเนินการ' : `คุณมีการจองที่กำลังดำเนินการ ${activeHomeBookings.length} รายการ`}</strong>
        {activeHomeBookings.length === 1 && <span>{activeHomeBookings[0].patientName} · {bookingStatusLabel(activeHomeBookings[0])}</span>}
        <span>{bookingWording(activeHomeBookings[0].direction)[activeHomeBookings.length === 1 ? 'reminder' : 'nextReminder']}{' '}<span className="booking-nowrap">{dispatchDate(activeHomeBookings[0].appointmentAt)} {dispatchTime(activeHomeBookings[0].appointmentAt)} น.</span></span>
      </span>
      <span className="booking-home-active-open">{activeHomeBookings.length === 1 ? 'ดูสถานะ' : 'ดูทั้งหมด'} <span aria-hidden="true">›</span></span>
    </button>}
    <BookingButton onClick={start}>เริ่มจองรถ →</BookingButton><BookingButton secondary onClick={() => go('bookings')}>ดูสถานะการจอง</BookingButton>
    <ol className="booking-entry-steps">{['กรอกข้อมูล', 'เลือกจุดรับ', 'รอการยืนยัน'].map((label, i) => <li key={label}><strong>{i + 1}</strong><span>{label}</span></li>)}</ol><p className="booking-notice">จองล่วงหน้า 2 วัน (48 ชั่วโมง)</p>
  </>
  else if (screen === 'direction') content = <>
    <BookingHeader title="เลือกเที่ยวเดินทาง" />
    <Link className="booking-home-link booking-list-back" to="/booking" onClick={() => setErrors({})}>← กลับหน้าหลัก</Link>
    <div className="booking-directions" role="group" aria-label="เที่ยวเดินทาง">{(['TO_HOSPITAL', 'TO_HOME'] as const).map(value => <button type="button" key={value} aria-pressed={draft.direction === value} onClick={() => chooseDirection(value)}>
      <span className="booking-direction-icons" aria-hidden="true"><ServiceSymbol kind={value === 'TO_HOME' ? 'hospital' : 'home'} />→<ServiceSymbol kind={value === 'TO_HOME' ? 'home' : 'hospital'} /></span>
      <strong>{directionLabels[value]}</strong>
      <span>{value === 'TO_HOME' ? 'รับผู้ป่วยที่โรงพยาบาล ไปส่งที่บ้าน' : 'รับผู้ป่วยที่บ้าน ไปส่งโรงพยาบาลก่อนเวลานัด'}</span>
    </button>)}</div>
    <p className="booking-notice">จองล่วงหน้า 2 วัน (48 ชั่วโมง)</p>
  </>
  else if (screen === 'privacy') content = <>
    <BookingHeader title="ข้อมูลส่วนบุคคล" />
    <Link className="booking-home-link booking-list-back" to="/booking" onClick={() => setErrors({})}>← กลับหน้าหลัก</Link>
    <section className="booking-hero"><BookingIcon name="shield" /><h2>ดูแลข้อมูลส่วนบุคคล</h2></section><h2 className="booking-section-title">ข้อมูลที่จำเป็น</h2>
    <BookingCard icon="user" title="ข้อมูลผู้ป่วย"><p>ชื่อและเบอร์ติดต่อ</p></BookingCard><BookingCard icon="smallPin" title={words.placeTitle}><p>สำหรับวางแผนการรับส่ง</p></BookingCard><BookingCard icon="smallMedical" title="ข้อมูลการเดินทาง"><p>{draft.direction === 'TO_HOME' ? 'วันเดินทาง' : 'วันนัด'}และความช่วยเหลือ</p></BookingCard>
    <button type="button" className="booking-text-link" onClick={() => setPrivacyOpen(true)}>อ่านประกาศความเป็นส่วนตัว</button><label className="booking-checkbox"><input type="checkbox" checked={draft.acknowledged} onChange={e => update('acknowledged', e.target.checked)} /><span>รับทราบการใช้ข้อมูล<span className="booking-consent-detail">ยินยอมให้ใช้เพื่อจัดรถรับส่ง</span></span></label>
    {!session.config?.noticeText.trim() && <p role="alert" className="booking-error-box">ประกาศความเป็นส่วนตัวยังไม่พร้อม กรุณาติดต่อเทศบาล</p>}
    {consentError && <p role="alert" className="booking-error-box">{consentError}</p>}
    <BookingButton disabled={!draft.acknowledged || !!consentBusy || !session.config?.noticeText.trim()} onClick={() => void decideConsent(true)}>{consentBusy === 'accept' ? <Busy>กำลังบันทึก…</Busy> : 'รับทราบและถัดไป'}</BookingButton>
    <BookingButton secondary disabled={!!consentBusy} onClick={() => void decideConsent(false)}>{consentBusy === 'decline' ? <Busy>กำลังบันทึก…</Busy> : 'ไม่ยินยอมใช้ข้อมูล'}</BookingButton>
  </>
  else if (screen === 'patient') content = <>
    <BookingHeader title="ข้อมูลผู้ป่วย" /><BookingProgress step={1} place={words.place} />
    <div className="booking-direction-current"><DirectionLabel direction={draft.direction} large /><button type="button" className="booking-edit" aria-label="เปลี่ยน เที่ยวเดินทาง" onClick={() => go('direction')}>เปลี่ยน</button></div>
    <div className="booking-tabs" role="group" aria-label="ประเภทการจอง">{(['self', 'other'] as const).map(value => <button type="button" aria-pressed={draft.bookingFor === value} key={value} onClick={() => { update('bookingFor', value); setErrors({}) }}>{value === 'self' ? 'จองให้ตนเอง' : 'จองให้ผู้อื่น'}</button>)}</div>
    <form className="booking-form" noValidate onSubmit={e => { e.preventDefault(); patientNext() }}>
      {singleSavedProfile ? savedProfile && <button type="button" className="booking-text-link" onClick={() => {
        locationRequest.current += 1
        setDraft(current => applyProfile(current, savedProfile))
      }}>ใช้ข้อมูลบันทึกไว้</button> : profiles.length > 0 && <label className="booking-field">ข้อมูลผู้ป่วยที่บันทึกไว้<select value={draft.patientProfileId ?? ''} onChange={event => { const profile = profiles.find(row => row.id === event.target.value); locationRequest.current += 1; setDraft(current => profile ? applyProfile(current, profile) : { ...current, patientProfileId: undefined }) }}><option value="">กรอกข้อมูลเอง</option>{profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.patientName}</option>)}</select></label>}
      <div className="booking-name-fields">
        <div className="booking-field">
          <label htmlFor="patientTitle">คำนำหน้า</label>
          <select id="patientTitle" name="patientTitle" value={draft.patientTitle ?? ''} onChange={event => update('patientTitle', PATIENT_TITLES.find(title => title === event.target.value))}>
            <option value="">ไม่ระบุ</option>
            {PATIENT_TITLES.map(title => <option key={title} value={title}>{title}</option>)}
          </select>
        </div>
        {field('patientName', 'ชื่อผู้ป่วย', 'ชื่อและนามสกุล')}
      </div>
      {draft.bookingFor === 'other' && field('contactName', 'ชื่อผู้ดูแล / ผู้ติดต่อ', 'ชื่อผู้จองหรือผู้ดูแล')}
      {field('phone', draft.bookingFor === 'self' ? 'เบอร์โทรศัพท์ของคุณ' : 'เบอร์โทรศัพท์ผู้ติดต่อ', '08X-XXX-XXXX')}
      {draft.bookingFor === 'other' && selection('relationship', 'ความสัมพันธ์กับผู้ป่วย', 'เลือกความสัมพันธ์ เช่น บุตร / ญาติ / ผู้ดูแล', Object.values(relationshipLabels))}
      <div className="booking-field"><label htmlFor="hospital">โรงพยาบาล *</label><select id="hospital" value={draft.hospital} required aria-invalid={!!errors.hospital} onChange={event => update('hospital', event.target.value)}><option value="">เลือกโรงพยาบาล</option>{catalog.hospitals.map(hospital => <option key={hospital.id} value={hospital.id}>{hospital.name}</option>)}</select>{error('hospital')}</div>
      {(['date', 'time'] as const).map(kind => <div className="booking-field" key={kind}><label id={`${kind}-label`}>{words[kind]} *</label><button type="button" className="booking-input-trigger" aria-labelledby={`${kind}-label ${kind}-value`} aria-haspopup="dialog" aria-invalid={!!errors[kind]} aria-describedby={errors[kind] ? `${kind}-error` : undefined} onClick={() => setPicker(kind)}><ServiceSymbol kind={kind === 'date' ? 'calendar' : 'clock'} /><span id={`${kind}-value`}>{kind === 'date' ? draft.date ? thaiDate(draft.date, true) : words.pickDate : draft.time ? `${draft.time} น.` : 'เลือกชั่วโมงและนาที'}</span><span aria-hidden="true">›</span></button>{error(kind)}{kind === 'time' && !errors.time && chosenHourFull && <span className="booking-error" role="alert">ชั่วโมงนี้มีผู้จองเต็มแล้ว กรุณาเลือกเวลาอื่น</span>}</div>)}
      <p className="booking-notice">จองล่วงหน้า 2 วัน (48 ชั่วโมง)</p><BookingButton type="submit">ถัดไป →</BookingButton>
    </form><BookingButton secondary onClick={() => go('privacy')}>ย้อนกลับ</BookingButton>
  </>
  else if (screen === 'assistance') content = <>
    <BookingHeader title={words.assistanceTitle} /><BookingProgress step={2} place={words.place} /><h2 className="booking-section-title">การช่วยเหลือ</h2>
    <div className="booking-assistance" role="group" aria-label="การช่วยเหลือ" tabIndex={errors.assistance ? -1 : undefined} aria-invalid={!!errors.assistance} aria-describedby={errors.assistance ? 'assistance-error' : undefined}>{(['เดินได้', 'รถเข็น', 'เปลนอน'] as const).map((label, i) => <button type="button" key={label} aria-pressed={draft.assistance === label} onClick={() => update('assistance', label)}><BookingIcon name={(['walk', 'wheel', 'bed'] as const)[i]} />{label}</button>)}</div>{error('assistance')}
    <h2 className="booking-section-title">ต้องการให้ช่วยอะไรอีก?</h2>
    <div className="booking-extras" role="group" aria-label="ความช่วยเหลือเพิ่มเติม" tabIndex={errors.extras ? -1 : undefined} aria-invalid={!!errors.extras} aria-describedby={errors.extras ? 'extras-error' : undefined}><label className="booking-checkbox"><input type="checkbox" checked={draft.extras.length === 0} onChange={() => update('extras', [])} />ไม่ต้องการความช่วยเหลือเพิ่มเติม</label>{['ต้องการผู้ช่วยพยุงขึ้น-ลงรถ', 'มีผู้ดูแลเดินทางไปด้วย'].map(label => <label className="booking-checkbox" key={label}><input type="checkbox" checked={draft.extras.includes(label)} onChange={e => update('extras', e.target.checked ? [...draft.extras, label] : draft.extras.filter(x => x !== label))} />{label}</label>)}</div>{error('extras')}
    <h2 className="booking-section-title">{words.placeTitle}</h2>
    <fieldset className="booking-extras" aria-label={`วิธีระบุ${words.place}`}>
      {(['map', 'address'] as const).map(method => <label className="booking-checkbox" key={method}>
        <input type="radio" name="pickup-method" checked={(draft.pickupMethod ?? 'map') === method} onChange={() => {
          locationRequest.current += 1
          setLocatingPath(null)
          update('pickupMethod', method)
        }} />{method === 'map' ? 'เลือกจุดบนแผนที่' : 'กรอกที่อยู่แทนแผนที่'}
      </label>)}
    </fieldset>
    <label className="booking-field">หมู่บ้านในเขตบริการ *<select value={draft.villageId ?? ''} aria-invalid={!!errors.villageId} onChange={event => update('villageId', event.target.value)}><option value="">เลือกหมู่บ้าน</option>{catalog.villages.map(village => <option key={village.id} value={village.id}>หมู่ {village.number} · {village.name}</option>)}</select>{error('villageId')}</label>
    {!addressPickup && <div className="booking-location-controls">
      <PickupMap value={draft.pickup} onChange={selectPoint} locationName={words.place} locationControl={
        <BookingButton secondary className="booking-location-button" aria-pressed={gpsActive} disabled={locating} onClick={useCurrentLocation}>{locating ? <Busy>กำลังค้นหาตำแหน่ง…</Busy> : gpsActive ? '✓ ใช้ตำแหน่งปัจจุบันแล้ว' : 'ใช้ตำแหน่งปัจจุบัน'}</BookingButton>
      } />
    </div>}
    {addressPickup && <>
    <label className="booking-field">{words.placeAddress} *<input value={draft.pickupAddress ?? ''} autoComplete="street-address" placeholder="บ้านเลขที่ หมู่บ้าน ตำบล" aria-invalid={!!errors.pickupAddress} onChange={event => update('pickupAddress', event.target.value)} />{error('pickupAddress')}</label>
    <label className="booking-field">จุดสังเกต<input value={draft.landmark ?? ''} aria-invalid={!!errors.landmark} onChange={event => update('landmark', event.target.value)} />{error('landmark')}</label></>}
    {!addressPickup && <>{allowManualPickupCoordinates && <details className="booking-address-fallback"><summary>เลือกจุดบนแผนที่ไม่ได้? ระบุพิกัดด้วยตนเอง</summary>{(['latitude', 'longitude'] as const).map(key => <label key={key} className="booking-field">{key === 'latitude' ? 'ละติจูด' : 'ลองจิจูด'}<input type="number" step="any" value={draft.pickup?.[key] ?? ''} onChange={event => { locationRequest.current += 1; setLocatingPath(null); const value = event.target.value === '' ? undefined : Number(event.target.value); update('pickup', { x: 50, y: 50, label: words.typed, ...draft.pickup, [key]: value, accuracy: undefined }) }} /></label>)}</details>}
    <section className="booking-pickup-value" tabIndex={errors.pickup ? -1 : undefined} aria-invalid={!!errors.pickup} aria-describedby={errors.pickup ? 'pickup-error' : undefined}><p>{words.placeChosen}</p>{(draft.pickup || !errors.pickup) && <strong>{pinLabel(draft.pickup?.label, draft.direction) || words.placeMissing}</strong>}{error('pickup')}</section></>}

    <div className="booking-pickup-actions"><BookingButton onClick={assistanceNext}>ถัดไป →</BookingButton><BookingButton secondary onClick={() => go('patient')}>ย้อนกลับ</BookingButton></div>
  </>
  else if (screen === 'pickup') return <Navigate to="/booking/assistance" replace />
  else if (screen === 'review') content = <>
    <BookingHeader title="ตรวจสอบข้อมูล" /><BookingProgress step={3} place={words.place} />
    <section className="booking-review-section"><header><h2>เที่ยวเดินทาง</h2>{edit('direction', 'เที่ยวเดินทาง')}</header><DirectionLabel direction={draft.direction} large /></section>
    <section className="booking-review-section"><header><h2>ข้อมูลผู้ป่วย</h2>{edit('patient', 'ข้อมูลผู้ป่วย')}</header><dl>
      <div><dt>ชื่อผู้ป่วย</dt><dd>{patientNameWithTitle(draft)}</dd></div>
      <div><dt>{draft.bookingFor === 'self' ? 'เบอร์โทรศัพท์' : 'เบอร์โทรศัพท์ผู้ติดต่อ'}</dt><dd>{formatPhone(draft.phone)}</dd></div>
      {draft.bookingFor === 'other' && <><div><dt>ชื่อผู้ดูแล / ผู้ติดต่อ</dt><dd>{draft.contactName}</dd></div><div><dt>ความสัมพันธ์กับผู้ป่วย</dt><dd>{draft.relationship}</dd></div></>}
    </dl></section>
    <section className="booking-review-section booking-review-appointment"><header><h2>{words.date}</h2>{edit('patient', words.date)}</header><dl>
      <div><dt>โรงพยาบาล</dt><dd>{catalog.hospitals.find(row => row.id === draft.hospital)?.name}</dd></div>
      <div><dt>{draft.direction === 'TO_HOME' ? words.date : 'วันที่นัดหมาย'}</dt><dd>{thaiDate(draft.date)}</dd></div>
      <div><dt>{words.time}</dt><dd className="booking-review-time">{draft.time} น.</dd></div>
    </dl></section>
    <section className="booking-review-section"><header><h2>ความช่วยเหลือ</h2>{edit('assistance', 'ความช่วยเหลือ')}</header><dl>
      <div><dt>การเดินทางของผู้ป่วย</dt><dd>{draft.assistance}</dd></div>
      <div><dt>ความช่วยเหลือเพิ่มเติม</dt><dd>{draft.extras.length ? <ul className="booking-review-pills">{draft.extras.map(extra => <li key={extra}><ServiceSymbol kind={extra.includes('ผู้ดูแลเดินทาง') ? 'people' : 'person'} />{extra.includes('พยุงขึ้น-ลงรถ') ? 'ช่วยพยุงขึ้น-ลงรถ' : extra.includes('ผู้ดูแลเดินทาง') ? 'มีผู้ดูแลร่วมเดินทาง' : extra}</li>)}</ul> : 'ไม่ต้องการความช่วยเหลือเพิ่มเติม'}</dd></div>
    </dl></section>
    <section className="booking-review-section"><header><h2>{words.placeTitle}</h2>{edit('assistance', words.placeTitle)}</header><dl><div><dt>{words.placeRow}</dt><dd>{addressPickup ? draft.pickupAddress : pinLabel(draft.pickup?.label, draft.direction)}</dd></div><div><dt>หมู่บ้าน</dt><dd>{catalog.villages.find(row => row.id === draft.villageId)?.name}</dd></div>{addressPickup && draft.landmark && <div><dt>จุดสังเกต</dt><dd>{draft.landmark}</dd></div>}</dl></section>
    <label className="booking-checkbox"><input type="checkbox" checked={saveProfile} disabled={sending} onChange={event => setSaveProfile(event.target.checked)} />บันทึกข้อมูลผู้ป่วยไว้ใช้ครั้งต่อไป</label>
    {showSeparateProfileSave && saveProfile && <BookingButton secondary disabled={profileBusy || sending} onClick={() => void persistProfile()}>{profileBusy ? <Busy>กำลังบันทึก…</Busy> : profileIdToSave ? 'อัปเดตข้อมูลผู้ป่วยที่บันทึกไว้' : 'บันทึกข้อมูลผู้ป่วย'}</BookingButton>}
    {draft.direction && draft.date && <OwnSameDayBookings patientName={patientNameWithTitle(draft)} date={draft.date} direction={draft.direction} />}
    {profileError && <p role="alert" className="booking-error-box">{profileError}</p>}
    {saveError && <p role="alert" className="booking-error-box">{saveError}</p>}
    {intakeUncertain && <p role="status">กำลังตรวจสอบคำขอก่อนหน้า การลองอีกครั้งจะใช้คำขอเดิมเพื่อป้องกันรายการซ้ำ</p>}
    <BookingButton disabled={profileBusy || sending} onClick={() => void submit()}>{sending ? <Busy>กำลังส่งคำขอ…</Busy> : saveError ? 'ลองส่งคำขออีกครั้ง' : 'ยืนยันและส่งคำขอ'}</BookingButton><BookingButton secondary disabled={profileBusy || sending || intakeUncertain} onClick={() => go('assistance')}>ย้อนกลับ</BookingButton>
  </>
  else if (screen === 'submitted' && saved) content = <>
    <BookingHeader title="ส่งคำขอแล้ว" />
    <Link className="booking-home-link booking-list-back" to="/booking" onClick={() => setErrors({})}>← กลับหน้าหลัก</Link>
    <BookingSummaryCard booking={saved} statusLabel={bookingStatusLabel(saved)} />
    <BookingCard icon="clock" title="ขั้นตอนถัดไป"><p>เจ้าหน้าที่จะตรวจสอบคำขอ และแจ้งผลทาง LINE</p></BookingCard>
    <BookingButton onClick={() => go(`status/${saved.id}`)}>ดูสถานะการจอง</BookingButton>
  </>
  else if (screen === 'bookings') content = <>
    <BookingHeader title="รายการจองของฉัน" />
    <Link className="booking-home-link booking-list-back" to="/booking" onClick={() => setErrors({})}>← กลับหน้าหลัก</Link>
    {updatedLine}
    {showManualRefresh && <BookingButton secondary onClick={refresh}>โหลดข้อมูลล่าสุด</BookingButton>}
    {state.bookings.length ? <>{hasMore && <p className="booking-list-loaded">{state.bookings.length} รายการที่โหลดแล้ว</p>}{citizenListGroups(state.bookings).map(group => <section key={group.title} className="booking-list-group" aria-label={group.title}>
      <div className="booking-list-title"><h2>{group.title}</h2><span>{group.bookings.length} รายการ</span></div>
      {group.title === 'ประวัติการจอง' ? <>
        {groupByMonth(allHistory ? group.bookings : group.bookings.slice(0, HISTORY_FIRST)).map(month => <Fragment key={month.month}>
          <h3 className="booking-history-month">{month.title}</h3>
          {month.bookings.map(b => <BookingHistoryCard key={b.id} booking={b} statusLabel={bookingStatusLabel(b)} to={`/booking/status/${b.id}`} />)}
        </Fragment>)}
        {!allHistory && group.bookings.length > HISTORY_FIRST && <BookingButton secondary onClick={showAllHistory}>ดูประวัติเพิ่มอีก {group.bookings.length - HISTORY_FIRST} รายการ</BookingButton>}
      </> : group.bookings.map(b => <BookingSummaryCard key={b.id} booking={b} statusLabel={bookingStatusLabel(b)} nearDate={nearDateLabel(b.appointmentAt)} to={`/booking/status/${b.id}`} />)}
    </section>)}{hasMore && <BookingButton secondary disabled={loading} onClick={() => { rememberScroll(); setAllHistory(true); setListRange({ owner: session.user!.id, pages: pages + 1 }) }}>โหลดรายการเพิ่มเติม</BookingButton>}</> : <><section className="booking-empty"><span aria-hidden="true">▱</span><h2>ยังไม่มีรายการจอง</h2><p>เริ่มส่งคำขอจองรถได้เลย</p></section><BookingButton onClick={start}>เริ่มจองรถ</BookingButton></>}
  </>
  else if (screen === 'cancel' && saved) content = <>
    <BookingHeader title="ยกเลิกการจอง" />
    <BookingCard title="หมายเลขการจอง"><p>{saved.reference} · {saved.details?.hospital || 'นัดหมายโรงพยาบาล'}</p></BookingCard>
    <BookingCard title="สถานะที่ยกเลิกได้"><p>ก่อนคนขับเริ่มงานเท่านั้น</p></BookingCard>
    <BookingCard title="หลังยืนยัน"><p>รายการจะถูกยกเลิกและคืนการจองรถและคนขับ</p></BookingCard>
    {!citizenCanCancel() && <p className="booking-error-box" role="alert">ไม่สามารถยกเลิกได้ กรุณาติดต่อเทศบาล</p>}
    {cancelError && <p className="booking-error-box" role="alert">{cancelError}</p>}
    {showManualRefresh && <BookingButton secondary disabled={cancelling} onClick={refresh}>โหลดข้อมูลล่าสุด</BookingButton>}
    <BookingButton danger disabled={!citizenCanCancel() || cancelling} onClick={() => void cancelOwn()}>{cancelling ? <Busy>กำลังยกเลิก…</Busy> : 'ยืนยันยกเลิกการจอง'}</BookingButton>
    <BookingButton secondary disabled={cancelling} onClick={() => go(`status/${saved.id}`)}>กลับไปดูรายละเอียด</BookingButton>
  </>
  else if (screen === 'status' && saved) content = <>
    <BookingHeader title="สถานะการจอง" />
    <Link className="booking-home-link booking-list-back" to="/booking" onClick={() => setErrors({})}>← กลับหน้าหลัก</Link>
    <BookingSummaryCard booking={saved} statusLabel={bookingStatusLabel(saved)} />
    {updatedLine}
    {showManualRefresh && <BookingButton secondary onClick={refresh}>โหลดข้อมูลล่าสุด</BookingButton>}
    {saved.apiStatus === 'ABORTED' ? <BookingCard title="ยุติการเดินทาง"><p>{bookingWording(saved.direction).aborted}</p></BookingCard> : saved.noVehicle ? <BookingCard title="ไม่ได้จัดรถ"><p>ขออภัย {saved.direction === 'TO_HOME' ? 'วันเดินทาง' : 'วันนัด'}นี้ผ่านไปแล้วโดยเทศบาลไม่ได้จัดรถให้ เจ้าหน้าที่จึงปิดรายการนี้</p><p>หากยังต้องการเดินทาง กรุณาจองใหม่หรือติดต่อเทศบาล</p>{municipalContact}</BookingCard> : saved.expired ? <BookingCard title="เลยวันนัด"><p>{saved.direction === 'TO_HOME' ? 'วันเดินทาง' : 'วันนัด'}นี้ผ่านไปแล้วโดยยังไม่ได้เดินทาง เจ้าหน้าที่จึงปิดรายการนี้</p><p>หากยังต้องการเดินทาง กรุณาจองใหม่หรือติดต่อเทศบาล</p>{municipalContact}</BookingCard> : saved.status === 'cancelled' ? <BookingCard title="ยกเลิกการจองแล้ว">{saved.cancellation?.reason && <p>เหตุผลจากเจ้าหน้าที่: {saved.cancellation.reason}</p>}<p>การยกเลิกได้รับการบันทึกแล้ว</p></BookingCard> : saved.status === 'rejected' ? <BookingCard title="ผลการพิจารณา"><p>ไม่อนุมัติคำขอนี้</p><p>เหตุผล: {saved.rejectionReason || 'ยังไม่มีเหตุผลที่บันทึกไว้'}</p><p>หากต้องการความช่วยเหลือ กรุณาติดต่อเทศบาล</p></BookingCard> : saved.status === 'completed' ? <BookingCard title="ผลการเดินทาง"><p>{bookingWording(saved.direction).completed}</p><p>หมายเลขการจอง {saved.reference}</p></BookingCard> : <>{noVehicle && <BookingCard title={noVehicle === 'passed' ? 'ยังไม่มีรถไปรับ' : 'ยังไม่ได้จัดรถ'}><p>{noVehicle === 'passed' ? `เลย${saved.direction === 'TO_HOME' ? 'เวลาที่ให้ไปรับ' : 'เวลานัด'}แล้ว และยังไม่มีรถสำหรับการเดินทางนี้ กรุณาโทรหาเทศบาล` : `การเดินทาง${noVehicle}ยังไม่มีรถและเวลารับ กรุณาโทรสอบถามเทศบาล`}</p>{callMunicipality}</BookingCard>}<h2 className="booking-section-title">ความคืบหน้า</h2><BookingTripTimeline booking={saved} /></>}
    {['REJECTED', 'CANCELLED', 'ABORTED'].includes(saved.apiStatus ?? '') && <BookingButton onClick={start}>จองใหม่ →</BookingButton>}
    <BookingButton secondary onClick={() => go('bookings')}>รายการจองของฉัน</BookingButton>{citizenCanCancel() && <BookingButton secondary danger onClick={() => {
      setCancelError('')
      setCancelConfirmId(saved.id)
    }}>ยกเลิกการจอง</BookingButton>}
  </>
  else return <Navigate to="/booking" replace />
  return <div className="booking-shell"><a className="skip-link" href="#booking-main">ข้ามไปยังเนื้อหา</a><div className="booking-workspace"><main tabIndex={-1} ref={root} id="booking-main" className={`booking-screen booking-screen-${screen || 'entry'} ${screen === 'status' ? `booking-state-${saved?.status}` : ''} ${screen === 'patient' && draft.bookingFor === 'other' ? 'booking-caregiver' : ''}`}>
    {content}
    <p className="visually-hidden" role="status" data-testid="booking-announcement">{announcement}</p>
    {contactFooter}
  </main></div>
    {screen === 'status' && saved && cancelConfirmId === saved.id && <BookingModal title="ต้องการยกเลิกการจองนี้หรือไม่?" onClose={() => {
      if (!cancelling) setCancelConfirmId(null)
    }}>
      <p className="booking-cancel-target"><strong>{saved.patientName}</strong><span>{dispatchDate(saved.appointmentAt)} · {dispatchTime(saved.appointmentAt)} น.</span><span>{saved.details?.hospital || 'นัดหมายโรงพยาบาล'}</span></p>
      {cancelError && <p className="booking-error-box" role="alert">{cancelError}</p>}
      <BookingButton secondary data-initial-focus disabled={cancelling} onClick={() => setCancelConfirmId(null)}>กลับ</BookingButton>
      <BookingButton danger disabled={loading || cancelling || !citizenCanCancel()} onClick={() => void cancelOwn()}>{cancelling ? <Busy>กำลังยกเลิก…</Busy> : 'ยืนยันยกเลิกการจอง'}</BookingButton>
    </BookingModal>}
    {picker && <AppointmentPicker kind={picker} direction={draft.direction} date={draft.date} time={draft.time} fullHours={fullHours} checkingHours={checkingHours} onClose={() => setPicker(null)} onConfirm={value => { update(picker, value); setPicker(null) }} />}
    {consentDeclined && <BookingModal title="ต้องยินยอมก่อนจองรถ" onClose={() => setConsentDeclined(false)} footer={<>
      {callMunicipality}
      <Link className="booking-button booking-secondary booking-link-button" to="/booking" onClick={() => { setConsentDeclined(false); setErrors({}) }}>← กลับหน้าหลัก</Link>
    </>}>
      <p>คุณยังไม่ได้ยินยอมใช้ข้อมูล จึงยังไม่สามารถกรอกแบบฟอร์มจองรถได้</p>
      <p>หากมีข้อสงสัยเรื่องการใช้ข้อมูล โทรสอบถามเทศบาลได้</p>
    </BookingModal>}
    {privacyOpen && <BookingModal title="ข้อมูลส่วนบุคคล" onClose={() => setPrivacyOpen(false)} footer={<BookingButton onClick={() => setPrivacyOpen(false)}>ปิด</BookingButton>}><p style={{ whiteSpace: 'pre-wrap' }}>{session.config?.noticeText}</p></BookingModal>}
    {locationError && <BookingModal title="ไม่พบตำแหน่งปัจจุบัน" onClose={() => setLocationError('')} footer={<><BookingButton onClick={() => { setLocationError(''); openPin() }}>{words.pickOnMap}</BookingButton><BookingButton secondary onClick={() => setLocationError('')}>ย้อนกลับ</BookingButton></>}><p className="booking-modal-lead">{locationError}</p><p>ยังจองรถต่อได้โดยปักหมุดเอง</p></BookingModal>}
  </div>
}
