import { Busy, Loading } from './Loading'
import { useEffect, useRef, useState } from 'react'
import type { ClipboardEvent, FormEvent } from 'react'
import { staffRequest } from '../services/staffSession'
import { adminError } from '../services/adminApi'
import { AdminButton, AdminField, AdminToggle } from './AdminForms'
import { Toast } from './Toast'
import { BookingModal } from './BookingUI'
import { dayOffLabel } from '../services/booking'
import { DateField } from './DatePicker'
import { TimeField } from './TimeField'
import { PickupMap } from './LocationMap'
import { ServiceSymbol } from './ServiceSymbol'
import { ServiceTable } from './ServiceTable'
import { useUnsavedGuard } from './useUnsavedGuard'
import { getMunicipality } from '../services/municipality'
import { dispatchDate } from '../services/dispatch'
import { formatMunicipalPhone } from '../utils/municipalPhone'
import { clockMinutes, DEFAULT_SERVICE_HOURS, MIN_SERVICE_WINDOW_MINUTES, validServiceHours } from '../domain/appointmentHours'

interface Master { id?: string; name?: string; active?: boolean; latitude?: number | null; longitude?: number | null; revision: number; number?: number; date?: string; reason?: string; opensAt?: string; closesAt?: string; bookingsPerHour?: number; contactPhone?: string | null; contactPhoneSource?: 'settings' | 'deployment' | 'none' }
interface ServiceData { hospitals: Master[]; villages: Master[]; settings: Master | null; closures: Master[]; pendingReviewCount: number }
type Editor = {kind: 'hospital' | 'village' | 'depot' | 'closure' | 'hours' | 'limit' | 'phone'; previous?: Master}


type Section = 'general' | 'hospitals' | 'villages' | 'closures' | 'fixed'

export function AdminServiceSettings({ onChanged, refreshKey, visible = true, startAtVillages = false }: {onChanged: () => void; refreshKey: number | null; visible?: boolean; startAtVillages?: boolean}) {
  const [data, setData] = useState<ServiceData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [version, setVersion] = useState(0)
  const [tab, setTab] = useState<Section>(startAtVillages ? 'villages' : 'general')
  const [editor, setEditor] = useState<Editor | null>(null)
  const [removing, setRemoving] = useState('')
  const [deleting, setDeleting] = useState(false)
  async function deleteClosure(row: Master, label: string) {
    if (deleting) return
    setDeleting(true);setError('')
    try {
      await staffRequest(`/admin/closures/${row.date}/delete`, {expectedRevision:row.revision})
      setNotice(row.active ? `ลบวันปิดบริการ ${label} แล้ว เปิดให้จองวันนั้นได้อีกครั้ง` : `ลบ ${label} ออกจากรายการแล้ว`)
      reload();onChanged()
    } catch (error) {setError(adminError(error))}
    finally {setRemoving('');setDeleting(false)}
  }
  useEffect(() => {
    let active = true
    staffRequest<ServiceData>('/admin/service-data').then(result => {if (active) {setData(result);setError('')}}).catch(error => {if (active) {setData(null);setError(adminError(error))}}).finally(() => {if (active) setLoading(false)})
    return () => {active = false}
  }, [version, refreshKey])
  function reload() {setLoading(true);setError('');setVersion(current => current + 1)}
  const missing = data ? missingPoints(data) : [], activeVillages = data?.villages.filter(village => village.active).length ?? 0
  // Saving reloads the page data; come back to the village list instead of the top, ready for the next village.
  const villageSection = useRef<HTMLDivElement>(null)
  const returnToVillages = useRef(startAtVillages)
  useEffect(() => {
    if (!returnToVillages.current || !data || loading || !visible || !villageSection.current) return
    returnToVillages.current = false
    villageSection.current.scrollIntoView({ block: 'start' })
    villageSection.current.querySelector<HTMLElement>('.admin-setup-note button')?.focus({ preventScroll: true })
  }, [data, loading, visible])
  const sections: [Section, string, number?][] = [['general', 'ทั่วไป'], ['hospitals', 'โรงพยาบาล', data?.hospitals.length], ['villages', 'หมู่บ้าน', data?.villages.length], ['closures', 'วันปิดบริการ', data?.closures.length], ['fixed', 'เงื่อนไขคงที่']]
  return <section className="admin-panel admin-settings">
    <div className="admin-tabs" role="group" aria-label="หมวดการตั้งค่า">{sections.map(([id, label, count]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}{!!count && <span className="admin-tab-count">{count}</span>}{id === 'villages' && missing.length > 0 && <span className="admin-point-unsaved">ต้องตั้งค่า {missing.length}</span>}</button>)}</div>
    {loading && !data && <Loading>กำลังโหลดการตั้งค่า…</Loading>}{error && <p role="alert" className="admin-error">{error}</p>}<Toast message={notice} onClose={() => setNotice('')} />
    {tab === 'fixed' ? <><h2>เงื่อนไขคงที่</h2><p className="admin-muted">กำหนดไว้ในระบบ แก้ไขไม่ได้จากหน้านี้</p>
      <dl className="admin-audit-facts admin-fixed-rules"><div><dt>จองล่วงหน้า</dt><dd>อย่างน้อย 48 ชั่วโมง ไม่จำกัดระยะจองสูงสุด</dd></div><div><dt>ถึงโรงพยาบาลก่อนนัด</dt><dd>20 นาที</dd></div><div><dt>จุดเริ่มต้นของรถ</dt><dd>ศูนย์รถ 1 จุด</dd></div><div><dt>เวลานัด</dt><dd>ต้องอยู่ในเวลาให้บริการ (ตั้งค่าได้ในแท็บทั่วไป) รถอาจออกก่อนเวลาเปิดหรือกลับหลังเวลาปิดได้ภายในวันเดียวกัน</dd></div></dl></> : data && <>
      {data.pendingReviewCount > 0 && <p className="admin-warning">ข้อเสนอที่รอเจ้าหน้าที่จัดรถตรวจสอบ {data.pendingReviewCount} รายการ ตารางเดิมยังมีผล</p>}
      {tab === 'general' && <>
      <h2>ข้อมูลทั่วไป</h2>
      <ServiceTable label="ตารางข้อมูลทั่วไป" headings={['รายการ','ค่าปัจจุบัน','ดำเนินการ']}><tr><th scope="row">ศูนย์รถ</th><td>{data.settings?.name ?? 'ยังไม่ได้ตั้งค่า'}<small>{data.settings?.latitude}, {data.settings?.longitude}</small></td><td><AdminButton secondary onClick={() => setEditor({kind:'depot',previous:data.settings ?? undefined})}>จัดการศูนย์รถ</AdminButton></td></tr><tr><th scope="row">เวลาให้บริการ</th><td>{data.settings ? `${data.settings.opensAt}–${data.settings.closesAt} น.` : 'ยังไม่ได้ตั้งค่า'}<small>เวลานัดต้องอยู่ในช่วงนี้ และเป็นเวลาทำงานของคนขับทุกคน</small></td><td><AdminButton secondary disabled={!data.settings} onClick={() => data.settings && setEditor({kind:'hours',previous:data.settings})}>แก้ไขเวลาให้บริการ</AdminButton></td></tr><tr><th scope="row">จำนวนการจองต่อชั่วโมง</th><td>{data.settings ? `${data.settings.bookingsPerHour ?? 1} การจอง` : 'ยังไม่ได้ตั้งค่า'}<small>เมื่อครบแล้ว ผู้จองคนอื่นเลือกเวลานัดในชั่วโมงนั้นไม่ได้</small></td><td><AdminButton secondary disabled={!data.settings} onClick={() => data.settings && setEditor({kind:'limit',previous:data.settings})}>แก้ไขจำนวนการจอง</AdminButton></td></tr><tr><th scope="row">เบอร์โทรติดต่อเทศบาล</th><td>{data.settings?.contactPhone ? formatMunicipalPhone(data.settings.contactPhone) : 'ยังไม่ได้ตั้งค่า'}<small>{data.settings?.contactPhoneSource === 'deployment' ? 'ค่าจากการติดตั้งระบบ · ' : ''}ผู้จองเห็นเบอร์นี้ในหน้าจองและเมื่อไม่ยินยอม</small></td><td><AdminButton secondary disabled={!data.settings} onClick={() => data.settings && setEditor({kind:'phone',previous:data.settings})}>แก้ไขเบอร์โทร</AdminButton></td></tr></ServiceTable>
      </>}
      {tab === 'hospitals' && <>
      <div className="admin-panel-heading"><h2>โรงพยาบาล</h2><AdminButton onClick={() => setEditor({kind:'hospital'})}>+ เพิ่มโรงพยาบาล</AdminButton></div>
      <ServiceTable label="ตารางโรงพยาบาล" headings={['ชื่อ','พิกัด','สถานะ','ดำเนินการ']}>{data.hospitals.map(row => <tr key={row.id}><th scope="row">{row.name}</th><td>{row.latitude}, {row.longitude}</td><td><span className={`admin-badge ${row.active ? '' : 'inactive'}`}>{row.active ? 'เปิดใช้งาน' : 'ปิดใช้งาน'}</span></td><td><AdminButton secondary onClick={() => setEditor({kind:'hospital',previous:row})}>จัดการโรงพยาบาล</AdminButton></td></tr>)}</ServiceTable>
      </>}
      {tab === 'villages' && <>
      <div ref={villageSection} id="villages" className="admin-village-heading"><div className="admin-panel-heading"><h2>หมู่บ้านในเขตบริการ</h2><div className="admin-heading-action-stack"><AdminButton disabled={data.villages.length >= 99} aria-describedby={data.villages.length >= 99 ? 'village-limit-hint' : undefined} onClick={() => setEditor({kind:'village'})}>+ เพิ่มหมู่บ้าน</AdminButton>{data.villages.length >= 99 && <small id="village-limit-hint" className="admin-muted">ครบ 99 หมู่บ้านแล้ว แก้ไขหมู่บ้านเดิมแทน</small>}</div></div>
      {missing.length > 0 && <div className="admin-case-note admin-setup-note"><ServiceSymbol kind="alert" /><div className="admin-setup-copy" role="status">
        <strong>ต้องตั้งจุดอ้างอิงอีก {missing.length} หมู่บ้าน</strong>
        <p>ตั้งแล้ว {activeVillages - missing.length} จาก {activeVillages} หมู่บ้าน · ระหว่างนี้ระบบใช้จุดกลางเทศบาล ซึ่งแม่นยำน้อยกว่า</p>
        <progress max={activeVillages} value={activeVillages - missing.length} aria-label="ตั้งจุดอ้างอิงหมู่บ้านแล้ว" />
      </div><AdminButton secondary onClick={() => setEditor({kind:'village',previous:missing[0]})}>ตั้งค่า หมู่ {missing[0].number} {missing[0].name} <span aria-hidden="true">→</span></AdminButton></div>}
      </div>
      <ServiceTable label="ตารางหมู่บ้าน" headings={['หมู่บ้าน','จุดอ้างอิงหมู่บ้าน','สถานะ','ดำเนินการ']}>{data.villages.map(row => <tr key={row.id}><th scope="row">หมู่ {row.number} {row.name}</th><td>{row.latitude != null ? 'ตั้งค่าแล้ว' : row.active ? <span className="admin-point-unsaved">ต้องตั้งค่า</span> : 'ยังไม่ได้ตั้งค่า'}</td><td><span className={`admin-badge ${row.active ? '' : 'inactive'}`}>{row.active ? 'เปิดใช้งาน' : 'ปิดใช้งาน'}</span></td><td><AdminButton secondary onClick={() => setEditor({kind:'village',previous:row})}>จัดการหมู่บ้าน</AdminButton></td></tr>)}</ServiceTable>
      </>}
      {tab === 'closures' && <>
      <div className="admin-panel-heading"><h2>วันปิดบริการ</h2><AdminButton onClick={() => setEditor({kind:'closure'})}>+ เพิ่มวันปิดบริการ</AdminButton></div>
      <ServiceTable label="ตารางวันปิดบริการ" headings={['วันที่','สถานะ','เหตุผล','ดำเนินการ']}>{!data.closures.length && <tr><td colSpan={4} className="admin-empty">ยังไม่มีวันปิดบริการ</td></tr>}{data.closures.map(row => {const label = dispatchDate(`${row.date}T00:00:00+07:00`);return <tr key={row.date}><th scope="row">{label}</th><td>{row.active ? 'ปิดบริการ' : 'เปิดบริการอีกครั้ง'}</td><td>{row.reason}</td><td>{removing === row.date ? <span className="admin-closure-actions admin-day-off-confirm">
        <button type="button" className="admin-day-off-remove-confirm" disabled={deleting} aria-label={`ยืนยันลบ วันปิดบริการ ${label}`} onClick={() => void deleteClosure(row, label)}>{deleting ? <Busy>กำลังลบ…</Busy> : 'ยืนยันลบ'}</button>
        <button type="button" className="admin-day-off-keep" disabled={deleting} onClick={() => setRemoving('')}>เก็บไว้</button>
      </span> : <span className="admin-closure-actions">
        {row.active && <AdminButton secondary aria-label={`แก้ไขเหตุผล ${label}`} onClick={() => setEditor({kind:'closure',previous:row})}>แก้ไขเหตุผล</AdminButton>}
        <button type="button" className="admin-danger-outline" disabled={deleting} aria-label={`ลบ วันปิดบริการ ${label}`} onClick={() => setRemoving(row.date!)}><ServiceSymbol kind="trash" />ลบ</button>
      </span>}</td></tr>})}</ServiceTable>
      </>}
    </>}
    {editor && <ServiceForm editor={editor} onClose={() => setEditor(null)} onSaved={affected => {const kind = editor.kind;if (kind === 'village' && missing.length) returnToVillages.current = true;setEditor(null);setNotice(kind === 'phone' ? 'บันทึกเบอร์โทรติดต่อเทศบาลแล้ว ผู้จองจะเห็นเบอร์ใหม่เมื่อเปิดหน้าจองครั้งถัดไป' : `บันทึกข้อมูลแล้ว มี ${affected} งานที่ต้องตรวจสอบ ตารางเดิมยังมีผลจนกว่าจะยืนยันใหม่`);reload();onChanged()}} />}
  </section>
}

const missingPoints = (data: ServiceData) => data.villages.filter(village => village.active && village.latitude == null)
/** Admin overview: setup reminder until every active village has its point (FR-015); nothing when complete. */
export function VillagePointAlert({ onOpen }: { onOpen: () => void }) {
  const [missing, setMissing] = useState(0)
  useEffect(() => {
    let active = true
    staffRequest<ServiceData>('/admin/service-data').then(data => {if (active) setMissing(missingPoints(data).length)}).catch(() => {if (active) setMissing(0)})
    return () => {active = false}
  }, [])
  if (!missing) return null
  return <div className="admin-case-note admin-setup-note"><ServiceSymbol kind="alert" /><div className="admin-setup-copy" role="status"><strong>ตั้งค่าเริ่มต้นยังไม่ครบ: ยังไม่ได้ตั้งจุดอ้างอิง {missing} หมู่บ้าน</strong><p>เวลาเดินทางของผู้ที่กรอกที่อยู่โดยไม่ปักหมุดจะแม่นยำน้อยลง</p></div><AdminButton secondary onClick={onOpen}>ไปตั้งค่าหมู่บ้าน <span aria-hidden="true">→</span></AdminButton></div>
}
function ServiceForm({ editor, onClose, onSaved }: {editor: Editor; onClose: () => void; onSaved: (affected: number) => void}) {
  const previous = editor.previous
  const [name, setName] = useState(previous?.name ?? '')
  const [latitude, setLatitude] = useState(String(previous?.latitude ?? ''))
  const [longitude, setLongitude] = useState(String(previous?.longitude ?? ''))
  // Typed coordinates are a draft until ตรวจสอบ puts them on the map.
  const [draftLatitude, setDraftLatitude] = useState(latitude)
  const [draftLongitude, setDraftLongitude] = useState(longitude)
  const [manualError, setManualError] = useState('')
  const [active, setActive] = useState(previous?.active ?? true)
  const [number, setNumber] = useState(String(previous?.number ?? ''))
  const [date, setDate] = useState(previous?.date ?? '')
  const [opensAt, setOpensAt] = useState(previous?.opensAt ?? DEFAULT_SERVICE_HOURS.opensAt)
  const [closesAt, setClosesAt] = useState(previous?.closesAt ?? DEFAULT_SERVICE_HOURS.closesAt)
  const [phone, setPhone] = useState(previous?.contactPhoneSource === 'settings' && previous.contactPhone ? previous.contactPhone : '')
  const [limit, setLimit] = useState(String(previous?.bookingsPerHour ?? 1))
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const {kind} = editor
  const values = JSON.stringify([name, latitude, longitude, draftLatitude, draftLongitude, active, number, date, opensAt, closesAt, phone, limit, reason])
  const { savedValues, dirty, leave, unsavedDialog } = useUnsavedGuard(values)
  const pointChanged = latitude !== (JSON.parse(savedValues) as string[])[1] || longitude !== (JSON.parse(savedValues) as string[])[2]
  // After a paste, show the chosen coordinates above the fixed save bar.
  const pointStatus = useRef<HTMLParagraphElement>(null)
  const [method, setMethod] = useState<'google' | 'map' | null>(null)
  const locationSection = useRef<HTMLElement>(null)
  useEffect(() => { if (method) locationSection.current?.querySelector('.admin-method.is-open')?.scrollIntoView({ block: 'start' }) }, [method])
  useEffect(() => {
    if (pointChanged && document.activeElement?.closest('.admin-point-inputs')) pointStatus.current?.scrollIntoView({ block: 'nearest' })
  }, [latitude, longitude, pointChanged])
  const requestClose = () => { if (!pending.current) leave(onClose) }
  // Depot, hospital and village points: current location, map (search, tap or drag) or typed coordinates.
  // The village point is required while the village is active; it only estimates travel for typed addresses (FR-015).
  const hasPoint = kind === 'depot' || kind === 'hospital' || kind === 'village'
  const pointName = kind === 'depot' ? 'ศูนย์รถ' : kind === 'village' ? 'จุดอ้างอิงหมู่บ้าน' : 'โรงพยาบาล'
  // FR-046: service hours and closing a day ask why; the contact phone and deleting a closed day do not.
  const reasonNeeded = kind === 'hours' || kind === 'closure'
  const [locating, setLocating] = useState(false)
  const [locationError, setLocationError] = useState('')
  const locationRequest = useRef(0)
  useEffect(() => () => { locationRequest.current += 1 }, [])
  const lat = Number(latitude), lng = Number(longitude)
  const point = latitude.trim() && longitude.trim() && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? { x: 50, y: 50, latitude: lat, longitude: lng, label: name } : null
  function selectPoint(nextLatitude: number, nextLongitude: number) {
    locationRequest.current += 1
    setLocating(false); setLocationError('')
    const nextLat = nextLatitude.toFixed(6), nextLng = nextLongitude.toFixed(6)
    setLatitude(nextLat); setLongitude(nextLng); setDraftLatitude(nextLat); setDraftLongitude(nextLng); setManualError('')
  }
  // Google Maps copies a point as one "latitude, longitude" text; pasting it fills both fields and moves the pin.
  function fillPair(text: string) {
    const pair = /^\s*\(?\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*\)?\s*$/.exec(text.replace(/[\u200b-\u200f\u202a-\u202e]/g, ''))
    if (!pair) return false
    setDraftLatitude(pair[1]); setDraftLongitude(pair[2]); checkManual(pair[1], pair[2])
    return true
  }
  function pasteCoordinates(event: ClipboardEvent) {
    if (fillPair(event.clipboardData.getData('text'))) event.preventDefault()
  }
  // Phone keyboards can insert copied text without a paste event, so a pair that arrives in one go is split too.
  function changeCoordinate(next: string, previousValue: string, setDraft: (value: string) => void) {
    if (next.length - previousValue.length > 1 && fillPair(next)) return
    setDraft(next); setManualError('')
  }
  // Only the village pop-up has a section heading above the two cards.
  const PointHeading = kind === 'village' ? 'h4' : 'h3'
  // The two ways to set a point are separate: one is open at a time, and switching drops anything typed but not applied.
  function chooseMethod(next: 'google' | 'map') {
    locationRequest.current += 1
    setLocating(false); setLocationError(''); setManualError(''); setError('')
    setDraftLatitude(latitude); setDraftLongitude(longitude)
    setMethod(method === next ? null : next)
  }
  const methodHeading = (id: 'google' | 'map', titleId: string, title: string, detail: string) => <PointHeading className="admin-method-heading"><button type="button" aria-expanded={method === id} aria-controls={method === id ? `${titleId}-body` : undefined} aria-describedby={`${titleId}-detail`} onClick={() => chooseMethod(id)}>
    <span className="admin-method-dot" aria-hidden="true" />
    <span className="admin-method-copy"><span id={titleId}>{title}</span><small id={`${titleId}-detail`}>{detail}</small></span>
    {method === id && <span className="admin-method-current">กำลังใช้วิธีนี้</span>}
    <svg className="admin-method-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
  </button></PointHeading>
  const pointResult = <div className="admin-point-result">
    <p ref={pointStatus} className={`admin-point-status${point ? ' is-set' : ''}`} role="status">{point && <ServiceSymbol kind="check" />}<span>{point ? `พิกัดที่เลือก ${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}` : 'ยังไม่ได้เลือกตำแหน่ง'}</span>{point && pointChanged && <span className="admin-point-unsaved">ยังไม่ได้บันทึก</span>}</p>
    {point && <a className="admin-point-view" href={`https://www.google.com/maps/search/?api=1&query=${point.latitude},${point.longitude}`} target="_blank" rel="noopener noreferrer">ดูจุดที่เลือก<span aria-hidden="true"> ↗</span><span className="sr-only"> (เปิดแท็บใหม่)</span></a>}
  </div>
  // Google has no entry for most villages: a bare village name jumps to one similar place (such as a cemetery).
  // Adding the subdistrict keeps the typed name in the search bar and lists places to choose from.
  const areaName = getMunicipality().areaName, placeName = name.trim()
  const mapsQuery = !placeName ? areaName : kind === 'village' && !areaName.includes(placeName) ? `${placeName} ${areaName}` : placeName
  const mapsCenter = point ?? getMunicipality().mapCenter
  const googleMapsUrl = `https://www.google.com/maps/search/${encodeURIComponent(mapsQuery)}/@${mapsCenter.latitude},${mapsCenter.longitude},14z`
  const manualPending = draftLatitude.trim() !== latitude.trim() || draftLongitude.trim() !== longitude.trim()
  function checkManual(typedLatitude = draftLatitude, typedLongitude = draftLongitude) {
    const typedLat = Number(typedLatitude), typedLng = Number(typedLongitude)
    if (!typedLatitude.trim() || !typedLongitude.trim() || !Number.isFinite(typedLat) || !Number.isFinite(typedLng)) { setManualError('กรุณากรอกละติจูดและลองจิจูดเป็นตัวเลข'); return }
    if (Math.abs(typedLat) > 90 || Math.abs(typedLng) > 180) { setManualError('ละติจูดต้องอยู่ระหว่าง -90 ถึง 90 และลองจิจูดระหว่าง -180 ถึง 180'); return }
    locationRequest.current += 1
    setLocating(false); setLocationError(''); setManualError('')
    setLatitude(typedLatitude.trim()); setLongitude(typedLongitude.trim())
  }
  function locate() {
    if (locating) return
    setLocationError('')
    if (!window.isSecureContext || !navigator.geolocation) { setLocationError('อุปกรณ์หรือการเชื่อมต่อนี้ไม่รองรับตำแหน่ง กรุณาเลือกบนแผนที่หรือกรอกพิกัด'); return }
    const request = ++locationRequest.current
    setLocating(true)
    navigator.geolocation.getCurrentPosition(position => {
      if (request === locationRequest.current) selectPoint(position.coords.latitude, position.coords.longitude)
    }, error => {
      if (request !== locationRequest.current) return
      setLocating(false)
      setLocationError(error.code === 1 ? 'กรุณาอนุญาตให้เว็บไซต์เข้าถึงตำแหน่ง หรือเลือกบนแผนที่หรือกรอกพิกัด' : error.code === 3 ? 'ค้นหาตำแหน่งนานเกินไป กรุณาลองอีกครั้ง หรือเลือกบนแผนที่' : 'ไม่สามารถค้นหาตำแหน่งได้ กรุณาลองอีกครั้ง หรือเลือกบนแผนที่')
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 })
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending.current || locating) return
    if (hasPoint && manualPending) {setError('กรุณากด ตรวจสอบ เพื่อแสดงพิกัดที่กรอกบนแผนที่ก่อนบันทึก');return}
    if (kind === 'village' && active && !point) {setError('กรุณาตั้งจุดอ้างอิงหมู่บ้านก่อนบันทึก');return}
    if (hasPoint && kind !== 'village' && !point) {setError(kind === 'depot' ? 'กรุณาเลือกตำแหน่งศูนย์รถบนแผนที่ หรือกรอกพิกัดเอง' : 'กรุณาเลือกตำแหน่งโรงพยาบาลบนแผนที่ หรือกรอกพิกัดเอง');return}
    if (kind === 'hours' && !validServiceHours({opensAt, closesAt})) {setError(`เวลาปิดต้องหลังเวลาเปิดอย่างน้อย ${MIN_SERVICE_WINDOW_MINUTES / 60} ชั่วโมง`);return}
    if (kind === 'phone' && !/^0[0-9]{8,9}$/.test(phone.replace(/[\s-]/g, '').replace(/^\+66/, '0'))) {setError('กรุณากรอกหมายเลขโทรศัพท์ 9–10 หลักที่ขึ้นต้นด้วย 0 เช่น 053xxxxxx หรือ 08xxxxxxxx');return}
    pending.current = true;setBusy(true);setError('')
    try {
      const path = kind === 'limit' ? '/admin/booking-limit' : kind === 'phone' ? '/admin/contact-phone' : kind === 'hours' ? '/admin/service-hours' : kind === 'depot' ? '/admin/depot' : kind === 'closure' ? '/admin/closures' : `/admin/${kind === 'hospital' ? 'hospitals' : 'villages'}${previous?.id ? `/${previous.id}` : ''}`
      const body = kind === 'limit' ? {bookingsPerHour:Number(limit),expectedRevision:previous?.revision ?? 0} : kind === 'phone' ? {contactPhone:phone,expectedRevision:previous?.revision ?? 0} : kind === 'hours' ? {opensAt,closesAt,reason,expectedRevision:previous?.revision ?? 0} : kind === 'closure' ? {date,active,...(reasonNeeded ? {reason} : {}),expectedRevision:previous?.revision ?? 0}
        : {name,...(previous || kind === 'depot' ? {expectedRevision:previous?.revision ?? 0} : {}),...(kind !== 'depot' ? {active} : {}),
          ...(kind === 'village' ? {number:Number(number)} : {}),...(point ? {latitude:lat,longitude:lng} : {})}
      const result = await staffRequest<{affectedCount: number}>(path,body)
      onSaved(result.affectedCount)
    } catch (error) {setError(adminError(error))}
    finally {pending.current = false;setBusy(false)}
  }
  const title = {hospital:'จัดการโรงพยาบาล',village:'จัดการหมู่บ้าน',depot:'จัดการศูนย์รถ',closure:previous ? 'แก้ไขเหตุผลวันปิดบริการ' : 'เพิ่มวันปิดบริการ',hours:'แก้ไขเวลาให้บริการ',limit:'แก้ไขจำนวนการจองต่อชั่วโมง',phone:'แก้ไขเบอร์โทรติดต่อเทศบาล'}[kind]
  return <><BookingModal title={title} className={`admin-modal admin-editor-modal${hasPoint ? ' admin-parking-modal' : ''}`} onClose={requestClose}><p className="admin-muted">{kind === 'limit' ? 'นับตามชั่วโมงของเวลานัด เช่น 09:00–09:59 น. คำขอที่ถูกปฏิเสธหรือยกเลิกจะคืนที่ว่าง การเปลี่ยนจำนวนไม่กระทบการจองเดิม' : kind === 'phone' ? 'ใช้หมายเลขที่เทศบาลอนุมัติแล้ว ผู้จองเห็นเบอร์นี้ในหน้าจองผ่าน LINE และเมื่อไม่ยินยอมตามประกาศความเป็นส่วนตัว การเปลี่ยนเบอร์ไม่กระทบงานที่จองไว้' : kind === 'village' ? 'ใช้ข้อมูลที่เทศบาลอนุมัติแล้ว ผู้จองเลือกหมู่บ้านจากรายการนี้' : 'ใช้ข้อมูลที่เทศบาลอนุมัติแล้ว การเปลี่ยนพิกัดจะสร้างข้อเสนอให้เจ้าหน้าที่จัดรถตรวจสอบ โดยไม่เปลี่ยนปลายทางของงานที่เริ่มแล้ว'}</p><form className="admin-form" onSubmit={event => void submit(event)} aria-busy={busy}><fieldset disabled={busy} style={{border:0,padding:0,margin:0,minWidth:0}}>
    {kind === 'limit' ? <><AdminField label="จำนวนการจองต่อชั่วโมง (1–20)"><input type="number" inputMode="numeric" min="1" max="20" step="1" required value={limit} onChange={event => setLimit(event.target.value)} /></AdminField><p className="admin-muted">ไม่ควรเกินจำนวนรถที่มีคนขับพร้อม เจ้าหน้าที่จัดรถยังต้องตรวจเวลาชนกันตอนมอบหมายรถ</p></> : kind === 'phone' ? <AdminField label="เบอร์โทรติดต่อเทศบาล"><input type="tel" inputMode="tel" autoComplete="off" required maxLength={16} placeholder={previous?.contactPhone ?? '053xxxxxx'} value={phone} onChange={event => setPhone(event.target.value)} /></AdminField> : kind === 'hours' ? <><p className="admin-muted">เวลานี้เป็นทั้งเวลาที่ประชาชนจองนัดได้และเวลาทำงานของคนขับทุกคน (ยกเว้นวันหยุดของแต่ละคน) คนขับออกก่อนหรือกลับหลังเวลานี้ได้ถ้าเวลานัดอยู่ในช่วง</p><p className="admin-muted">งานที่ยังไม่เริ่มและอยู่นอกเวลาใหม่จะถูกส่งให้เจ้าหน้าที่จัดรถตรวจสอบ ตารางเดิมยังมีผลจนกว่าจะยืนยัน ไม่มีการยกเลิกอัตโนมัติ</p><TimeField label="เวลาเปิดให้บริการ" required value={opensAt} onChange={setOpensAt} /><TimeField label="เวลาปิดให้บริการ" required value={closesAt} onChange={setClosesAt} />{validServiceHours({opensAt, closesAt}) && <p className="admin-muted">ช่วงให้บริการ {Math.floor((clockMinutes(closesAt) - clockMinutes(opensAt)) / 60)} ชั่วโมง {(clockMinutes(closesAt) - clockMinutes(opensAt)) % 60} นาที</p>}</> : kind === 'closure' ? (previous ? <AdminField label="วันที่ปิดบริการ"><input readOnly value={dayOffLabel(date)} /></AdminField> : <DateField variant="admin" label="วันที่ปิดบริการ" required value={date} onChange={setDate} />) : kind === 'village' ? <section className="admin-form-section" aria-labelledby="village-details-title">
      <h3 id="village-details-title">ข้อมูลหมู่บ้าน</h3>
      <div className="admin-village-fields">
        <AdminField label="หมู่ที่ (1–99)"><input type="number" min="1" max="99" step="1" required value={number} onChange={event => setNumber(event.target.value)} /></AdminField>
        <AdminField label="ชื่อ"><input required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></AdminField>
        <AdminToggle label="สถานะ" checked={active} onChange={setActive} />
      </div>
    </section> : <AdminField label="ชื่อ"><input required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></AdminField>}
    {hasPoint && <section ref={locationSection} className={`admin-parking-location${kind === 'village' ? ' admin-form-section' : ''}`} aria-label={kind === 'village' ? pointName : `ตำแหน่ง${pointName}`}>
      {kind === 'village' && <>
        <h3>{pointName} <small>{active ? '(ต้องระบุ)' : '(ไม่บังคับเมื่อปิดใช้งาน)'}</small></h3>
        <div className="admin-case-note" role="note"><ServiceSymbol kind="alert" /><div>
          <strong>ใช้ในกรณีที่ผู้จองกรอกที่อยู่โดยไม่ปักหมุด</strong>
          <p>ระบบจะประมาณเวลาเดินทางจากจุดนี้แทน ถ้าผู้จองปักหมุด ระบบใช้หมุดของผู้จอง การเปลี่ยนจุดไม่กระทบตารางที่จัดไว้แล้ว</p>
        </div></div>
        <p className="admin-point-tip"><ServiceSymbol kind="pin" /><span>เลือกสถานที่ใดก็ได้ในหมู่บ้าน เช่น วัด ศาลา หรือโรงเรียน</span></p>
      </>}
      {!method && <>
        {point && pointResult}
        <p className="admin-method-prompt">{point ? 'ต้องการเปลี่ยนจุด ให้เลือก 1 วิธี' : 'เลือก 1 วิธีเพื่อตั้งจุด'}</p>
      </>}
      <section className={`admin-point-card admin-method${method === 'google' ? ' is-open' : ''}`} aria-labelledby="google-point-title">
        {methodHeading('google', 'google-point-title', 'วิธีที่ 1 · คัดลอกพิกัดจาก Google Maps', 'ค้นหาสถานที่ใน Google Maps แล้วนำพิกัดมาวาง')}
        {method === 'google' && <div className="admin-method-body" id="google-point-title-body">
          <ol className="admin-point-steps">
            <li><p>เปิด Google Maps แล้วคลิกขวา (หรือกดค้างบนมือถือ) ที่ตำแหน่ง เพื่อคัดลอกพิกัด</p>
              <a className="booking-button booking-secondary admin-button" href={googleMapsUrl} target="_blank" rel="noopener noreferrer">เปิด Google Maps<span aria-hidden="true"> ↗</span><span className="sr-only"> (เปิดแท็บใหม่)</span></a></li>
            <li><p><strong>วางครั้งเดียว</strong>ในช่องใดก็ได้ ระบบแยกให้ทั้งสองช่องและปักหมุดทันที</p>
              <div className="admin-point-inputs" onPaste={pasteCoordinates}><AdminField label="ละติจูด"><input type="text" inputMode="decimal" autoComplete="off" placeholder={`เช่น ${getMunicipality().mapCenter.latitude.toFixed(4)}`} value={draftLatitude} onChange={event => changeCoordinate(event.target.value, draftLatitude, setDraftLatitude)} /></AdminField><AdminField label="ลองจิจูด"><input type="text" inputMode="decimal" autoComplete="off" placeholder={`เช่น ${getMunicipality().mapCenter.longitude.toFixed(4)}`} value={draftLongitude} onChange={event => changeCoordinate(event.target.value, draftLongitude, setDraftLongitude)} /></AdminField><AdminButton secondary onClick={() => checkManual()}>ตรวจสอบ</AdminButton></div></li>
          </ol>
          {manualError ? <p className="admin-error" role="alert">{manualError}</p> : manualPending && <p className="admin-muted">กด ตรวจสอบ เพื่อดูตำแหน่งบนแผนที่</p>}
          {pointResult}
          {point && <div className="admin-point-preview"><PickupMap locationName={pointName} value={point} /></div>}
        </div>}
      </section>
      <section className={`admin-point-card admin-method${method === 'map' ? ' is-open' : ''}`} aria-labelledby="map-point-title">
        {methodHeading('map', 'map-point-title', 'วิธีที่ 2 · เลือกบนแผนที่นี้', 'ค้นหา เลื่อนแผนที่ หรือใช้ตำแหน่งปัจจุบัน')}
        {method === 'map' && <div className="admin-method-body" id="map-point-title-body">
          <AdminButton secondary disabled={locating} onClick={locate}>{locating ? <Busy>กำลังค้นหาตำแหน่ง…</Busy> : 'ใช้ตำแหน่งปัจจุบัน'}</AdminButton>
          {locationError && <p className="admin-error" role="alert">{locationError}</p>}
          <PickupMap locationName={pointName} value={point} onChange={selectPoint} />
          {pointResult}
        </div>}
      </section>
    </section>}
    {kind === 'hospital' && <AdminToggle label="สถานะ" checked={active} onChange={setActive} />}
    <div className={`admin-save-bar${reasonNeeded ? '' : ' admin-save-bar-plain'}`}>
      {error && <p role="alert" className="admin-error">{error}</p>}
      {dirty && <p className="admin-unsaved" role="status"><ServiceSymbol kind="alert" /><span>ยังไม่ได้บันทึก{!reasonNeeded || reason.trim() ? ' กดบันทึกเพื่อใช้ข้อมูลนี้' : ' ใส่เหตุผล แล้วกดบันทึก'}</span></p>}
      {reasonNeeded && <AdminField label="เหตุผลในการเปลี่ยนแปลง" need="required"><input required maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} /></AdminField>}
      <div className="admin-form-actions"><AdminButton secondary onClick={requestClose}>ยกเลิก</AdminButton><AdminButton type="submit">{busy ? <Busy>กำลังบันทึก…</Busy> : 'บันทึก'}</AdminButton></div>
    </div>
  </fieldset></form></BookingModal>
    {unsavedDialog}
  </>
}
