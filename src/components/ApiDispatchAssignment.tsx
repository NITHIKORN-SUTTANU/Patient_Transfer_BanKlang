import { Busy, Loading } from './Loading'
import { adviseOptions, suggested, type ResourceAdvice } from '../services/resourceAdvice'
import type { ResourceOption } from '../domain/resourceOptions'
import { FieldNeed } from './BookingUI'
import { DateField } from './DatePicker'
import { TimeField } from './TimeField'
import { appointmentTimestamp, bangkokDate, lastBookingDate } from '../services/booking'
import { vehicleLabel } from '../services/vehicleLabel'
import { useEffect, useId, useRef, useState } from 'react'
import type { ApiBooking, Catalog, Schedule, ScheduleOverlap } from '../services/dispatcherApi'
import { dispatcherScheduleError, precedingTrips, scheduleOverlap } from '../services/dispatcherApi'
import { staffRequest } from '../services/staffSession'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import { DispatchButton, DispatchModal, ResourcePicker } from './DispatcherUI'
import { ScheduleOverlapNotice } from './ScheduleOverlapNotice'
import { DirectionLabel } from './DirectionLabel'
import { staffWording } from '../services/bookingWording'

export function ApiDispatchAssignment({ booking, catalog, bookings, reload, refreshing = false, startWithNewTime = false, onAssigned, onBusyChange }: { booking: ApiBooking; catalog: Catalog; bookings: ApiBooking[]; reload: () => void; refreshing?: boolean; /** Opens with the new-time fields, for a trip whose time has passed. */ startWithNewTime?: boolean; onAssigned: () => void; onBusyChange?: (busy: boolean) => void }) {
  const words = staffWording(booking.direction)
  const resourceHeadingId = useId()
  const actionHintId = useId()
  const hospitalName = booking.hospitalName ?? catalog.hospitals.find(hospital => hospital.id === booking.hospitalId)?.name
  const modifying = ['ASSIGNED', 'PICKING_UP'].includes(booking.status)
  const baselineProposal = booking.proposedSchedule ?? (modifying && booking.schedule ? { ...booking.schedule, vehicleId: booking.vehicleId ?? '', driverId: booking.driverId ?? '' } : null)
  const scheduled = booking.status === 'SCHEDULED'
  const [vehicleId, setVehicleId] = useState(baselineProposal?.vehicleId ?? '')
  const [driverId, setDriverId] = useState(baselineProposal?.driverId ?? '')
  const depotId = booking.depotLocationId ?? catalog.depotLocationId ?? ''
  const [originId, setOriginId] = useState(modifying && booking.startedAt ? baselineProposal?.originLocationId ?? depotId : depotId)
  const [previousBookingId, setPreviousBookingId] = useState(baselineProposal?.previousBookingId ?? '')
  const [waiting, setWaiting] = useState(String(baselineProposal?.pickupWaitingMinutes ?? 0))
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [overlap, setOverlap] = useState<ScheduleOverlap | null>(null)
  const [reason, setReason] = useState('')
  // FR-063: a new appointment time, saved together with the schedule it needs. Null while nobody is changing it.
  const [newTime, setNewTime] = useState<{ date: string; time: string } | null>(() => startWithNewTime ? { date: bangkokDate(Date.parse(booking.appointmentAt)), time: dispatchTime(booking.appointmentAt) } : null)
  const chosen = newTime ? appointmentTimestamp(newTime.date, newTime.time) : NaN
  const newAppointment = Number.isFinite(chosen) && chosen !== Date.parse(booking.appointmentAt) ? new Date(chosen).toISOString() : ''
  const appointmentAt = newAppointment || booking.appointmentAt
  const [arrangementNote, setArrangementNote] = useState('')
  const [confirmedAt, setConfirmedAt] = useState('')
  const [acceptConfiguration, setAcceptConfiguration] = useState(false)
  const [configurationPreview, setConfigurationPreview] = useState<{signature: string; configurationRevision: number; schedule: Schedule & {vehicleId: string; driverId: string}} | null>(null)
  // FR-061: the server's advice for this trip. It fills in the best pair only where nothing was chosen or saved.
  const [answer, setAnswer] = useState<{ key: string; advice: ResourceAdvice } | null>(null)
  const canSuggest = !modifying && !baselineProposal
  const [adviceDone, setAdviceDone] = useState('')
  const adviceKey = `${booking.id} ${newAppointment}`
  const advice = answer?.key === adviceKey ? answer.advice : null
  const finding = !advice && adviceDone !== adviceKey
  useEffect(() => {
    let active = true
    staffRequest<ResourceAdvice>(`/bookings/${encodeURIComponent(booking.id)}/resource-options${newAppointment ? `?appointmentAt=${encodeURIComponent(newAppointment)}` : ''}`).then(result => {
      if (!active || !Array.isArray(result?.vehicles) || !Array.isArray(result.drivers)) return
      setAnswer({ key: adviceKey, advice: result })
      if (!canSuggest) return
      setVehicleId(current => current || suggested(result.vehicles))
      setDriverId(current => current || suggested(result.drivers))
    // Advice only: without it the lists work as before.
    }).catch(() => undefined).finally(() => { if (active) setAdviceDone(adviceKey) })
    return () => { active = false }
  }, [booking.id, canSuggest, newAppointment, adviceKey])
  const needsHandoff = modifying && !!booking.startedAt
  const predecessors = precedingTrips(bookings, booking.id, vehicleId, driverId)
  const predecessor = predecessors.find(row => row.id === previousBookingId)
  const savedOrigin = previousBookingId && previousBookingId === baselineProposal?.previousBookingId ? baselineProposal.originLocationId : ''
  const scheduleOriginId = needsHandoff ? originId : previousBookingId ? predecessor?.hospitalLocationId ?? savedOrigin : acceptConfiguration ? catalog.depotLocationId ?? '' : depotId
  const originKind = needsHandoff ? 'handoff' : previousBookingId ? 'previous_hospital' : 'depot'
  const originSelection = { originLocationId: scheduleOriginId, originKind, ...(originKind === 'previous_hospital' ? { previousBookingId } : {}) }
  const assigning = scheduled && !acceptConfiguration && !newAppointment && !!baselineProposal &&
    baselineProposal.originKind === originKind && baselineProposal.originLocationId === scheduleOriginId &&
    (baselineProposal.previousBookingId ?? '') === (originSelection.previousBookingId ?? '') &&
    baselineProposal.vehicleId === vehicleId && baselineProposal.driverId === driverId &&
    baselineProposal.pickupWaitingMinutes === Number(waiting)
  const checkingSchedule = !modifying && !assigning && !acceptConfiguration && !newAppointment
  const checking = busy || refreshing
  const signature = JSON.stringify({vehicleId,driverId,originSelection,waiting,acceptConfiguration,newAppointment})
  const currentPreview = acceptConfiguration && configurationPreview?.signature === signature ? configurationPreview : null
  // Say why the main action is unavailable instead of leaving a silent grey button.
  const blockedReason = !vehicleId && !driverId ? 'เลือกรถรับส่งและคนขับก่อน'
    : !vehicleId ? 'เลือกรถรับส่งก่อน'
    : !driverId ? 'เลือกคนขับก่อน'
    : !scheduleOriginId ? 'เลือกต้นทางก่อน'
    : !Number.isFinite(Number(waiting)) || Number(waiting) < 0 ? 'ระบุเวลารอเป็นตัวเลขตั้งแต่ 0 นาที'
    : booking.scheduleReviewRequired && !booking.startedAt && !acceptConfiguration ? 'ยืนยันการนำการตั้งค่าปัจจุบันมาคำนวณใหม่ก่อน'
    : newTime && !newAppointment ? 'เลือกวันและเวลานัดใหม่ หรือกดไม่เปลี่ยนวันเวลานัด'
    : acceptConfiguration && !currentPreview ? 'คำนวณข้อเสนอใหม่ก่อน'
    : (acceptConfiguration || modifying || newAppointment) && !reason.trim() ? 'ระบุเหตุผลการเปลี่ยนแปลงก่อน'
    : needsHandoff && (!confirmedAt || !arrangementNote.trim()) ? 'ระบุและยืนยันแผนรับช่วงก่อน'
    : ''
  const proposal = currentPreview?.schedule ?? ((modifying || assigning) && !newAppointment ? baselineProposal : null)
  const [now] = useState(() => Date.now())
  const late = !!proposal && !booking.startedAt && Date.parse(proposal.departureAt) < now
  async function preview() {
    if (pending.current) return
    pending.current = true; setBusy(true); onBusyChange?.(true); setError('')
    try {
      const result = await staffRequest<{configurationRevision: number; schedule: Schedule & {vehicleId: string; driverId: string}}>(`/bookings/${booking.id}/configuration-preview`, {
        expectedRevision: booking.revision, vehicleId, driverId, ...originSelection,
        pickupWaitingMinutes: Number(waiting),
        ...(newAppointment ? { bookingChanges: { appointmentAt: newAppointment } } : {}),
      })
      setConfigurationPreview({...result,signature})
    } catch (error) {setConfigurationPreview(null);setError(dispatcherScheduleError(error))}
    finally {pending.current = false;setBusy(false);onBusyChange?.(false)}
  }
  async function submit() {
    if (pending.current) return
    pending.current = true; setBusy(true); onBusyChange?.(true); setError('')
    try {
      await staffRequest(`/bookings/${encodeURIComponent(booking.id)}/${modifying ? 'modification' : assigning ? 'assignment' : 'schedule'}`, {
        eventId: crypto.randomUUID(), expectedRevision: booking.revision, vehicleId, driverId,
        ...originSelection,
        pickupWaitingMinutes: Number(waiting),
        ...(overlap ? { acceptOverlaps: overlap.trips.map(trip => trip.id) } : {}),
        ...(modifying || acceptConfiguration || newAppointment ? { reason: reason.trim() } : {}),
        ...(newAppointment ? { bookingChanges: { appointmentAt: newAppointment } } : {}),
        ...(acceptConfiguration && currentPreview ? {acceptConfiguration: true, expectedConfigurationRevision: currentPreview.configurationRevision} : {}),
        ...(needsHandoff ? { arrangement: { locationId: originId, confirmedAt, note: arrangementNote.trim() } } : {}),
      })
      setConfirm(false); setNewTime(null)
      if (modifying || assigning) onAssigned()
      else reload()
    } catch (error) {
      const found = scheduleOverlap(error)
      if (found) setOverlap(found)
      else setError(dispatcherScheduleError(error))
    }
    finally { pending.current = false; setBusy(false); onBusyChange?.(false) }
  }
  const actions = <>
    <DispatchButton disabled={busy} onClick={() => void submit()}>{busy ? <Busy>กำลังตรวจสอบ…</Busy> : overlap ? 'มอบหมาย' : modifying ? 'ยืนยันการเปลี่ยนแปลง' : assigning ? 'ยืนยันการมอบหมาย' : 'ยืนยันตาราง'}</DispatchButton>
    <DispatchButton secondary disabled={busy} onClick={() => setConfirm(false)}>{overlap ? 'เลือกใหม่' : 'กลับไปตรวจสอบ'}</DispatchButton>
  </>
  return <section className="dispatch-panel dispatch-assignment-form dispatch-api-assignment">
    <header className="dispatch-selected-job">
      <div>
        <h2>{booking.patientName}</h2>
        <p className="dispatch-dashboard-secondary">เลขที่คำขอ · {booking.reference}</p>
        <DirectionLabel direction={booking.direction} />
      </div>
      <div>
        <time dateTime={booking.appointmentAt} className="dispatch-dashboard-appointment">
          {words.when} {dispatchDate(booking.appointmentAt)} · <span className="dispatch-dashboard-appointment-clock">{dispatchTime(booking.appointmentAt)} น.</span>
        </time>
        <p className="dispatch-dashboard-secondary">{hospitalName || 'ไม่มีข้อมูลโรงพยาบาล'}</p>
      </div>
    </header>
    {booking.scheduleReviewRequired && !booking.startedAt && <section className="dispatch-alert"><p>มีการตั้งค่าที่เปลี่ยนแปลง ตารางเดิมยังมีผลจนกว่ายืนยันใหม่</p>{booking.configurationChanges?.map(change => <p key={change.id}>{({hospital:'โรงพยาบาล',village:'พื้นที่บริการ',depot:'ศูนย์รถ',closure:'วันปิดบริการ',hours:'เวลาให้บริการ'} as Record<string,string>)[change.type]} · {change.proposed.name ?? change.proposed.date ?? `${change.proposed.opensAt}–${change.proposed.closesAt}`}{change.proposed.latitude !== undefined ? ` · ${change.proposed.latitude}, ${change.proposed.longitude}` : ''}{change.proposed.active === false ? ' · ปิดใช้งาน / เปิดบริการอีกครั้ง' : ''}</p>)}<label className="booking-checkbox"><input type="checkbox" disabled={busy} checked={acceptConfiguration} onChange={event => {setAcceptConfiguration(event.target.checked);setConfigurationPreview(null)}} />ตรวจสอบและนำการตั้งค่าปัจจุบันมาคำนวณใหม่</label></section>}
    <fieldset aria-labelledby={resourceHeadingId} disabled={checking}>
      <h2 id={resourceHeadingId}>2. เลือกรถและคนขับ</h2>
      <div className="dispatch-resource-row">
        <ResourcePicker label="รถรับส่ง" placeholder={finding && canSuggest ? 'กำลังหารถ…' : 'เลือกรถ'} value={vehicleId} options={adviseOptions(catalog.vehicles.filter(v => !v.deleted).map(v => ({ id: v.id, label: vehicleLabel(v), active: v.active })), advice?.vehicles, booking.mobility, vehicleId)} onChange={id => { setVehicleId(id); setPreviousBookingId(''); setError('') }} />
        <ResourcePicker label="คนขับ" placeholder={finding && canSuggest ? 'กำลังหาคนขับ…' : 'เลือกคนขับ'} value={driverId} options={adviseOptions(catalog.drivers.filter(d => !d.deleted).map(d => ({ id: d.id, label: d.name, active: d.active })), advice?.drivers, booking.mobility, driverId)} onChange={id => { setDriverId(id); setPreviousBookingId(''); setError('') }} />
      </div>
      {finding && (canSuggest ? <Loading>กำลังหารถและคนขับที่เหมาะสม… เลือกเองได้โดยไม่ต้องรอ</Loading> : <Loading>กำลังตรวจสอบความพร้อมของรถและคนขับ…</Loading>)}
      {advice && !modifying && [['รถ', advice.vehicles], ['คนขับ', advice.drivers]].map(([name, list]) => !suggested(list as ResourceOption[]) && <p key={name as string} className="dispatch-small">ไม่มี{name as string}ที่ว่างและเหมาะสมในเวลานี้ กรุณาเลือกจากรายการ</p>)}
      {advice && !advice.timesKnown && <p className="dispatch-small">คำนวณเส้นทางไม่ได้ชั่วคราว รายการนี้ยังไม่บอกเวลาที่ทับกับงานอื่น</p>}
      <div className="dispatch-assignment-fields">
        {needsHandoff ? <label className="booking-field">ต้นทาง<select value={originId} onChange={event => { setOriginId(event.target.value); setConfirmedAt('') }}><option value="">เลือกต้นทาง</option>{catalog.locations.map(location => <option value={location.id} key={location.id}>{location.name}</option>)}</select></label> : <label className="booking-field">ต้นทาง<select value={previousBookingId} onChange={event => { setPreviousBookingId(event.target.value); setError('') }}>
          <option value="">{catalog.locations.find(location => location.id === (acceptConfiguration ? catalog.depotLocationId : depotId))?.name ?? 'ศูนย์รถ'}</option>
          {savedOrigin && !predecessor && <option value={previousBookingId}>{catalog.locations.find(location => location.id === savedOrigin)?.name ?? 'โรงพยาบาล'} · {previousBookingId}</option>}
          {predecessors.map(row => <option key={row.id} value={row.id}>{row.hospitalName ?? 'โรงพยาบาล'} · {row.reference} · {dispatchDate(row.appointmentAt)} {dispatchTime(row.appointmentAt)}</option>)}
        </select></label>}
        <label className="booking-field">{words.waiting}<input type="number" min="0" step="1" value={waiting} onChange={event => { setWaiting(event.target.value); setError('') }} /></label>
      </div>
      {newTime ? <div className="dispatch-assignment-fields" role="group" aria-label="เปลี่ยนวันเวลานัด">
        <DateField label={words.newDate} value={newTime.date} min={bangkokDate(now)} max={lastBookingDate(now)} required onChange={date => { setNewTime({ ...newTime, date }); setError('') }} />
        <TimeField label={words.newTime} value={newTime.time} variant="booking" required onChange={time => { setNewTime({ ...newTime, time }); setError('') }} />
        <DispatchButton secondary onClick={() => { setNewTime(null); setError('') }}>ไม่เปลี่ยนวันเวลานัด</DispatchButton>
      </div> : <DispatchButton secondary onClick={() => setNewTime({ date: bangkokDate(Date.parse(booking.appointmentAt)), time: dispatchTime(booking.appointmentAt) })}>{words.changeTime}</DispatchButton>}
      {newAppointment && <p className="dispatch-small">ตกลงเวลาใหม่กับผู้จองก่อนบันทึก ผู้จองจะเห็นเวลาใหม่ในหน้าสถานะ และได้รับ LINE เมื่อมอบหมายรถแล้ว</p>}
      {(modifying || acceptConfiguration || newAppointment) && <label className="booking-field">เหตุผลการเปลี่ยนแปลง<FieldNeed /><textarea required maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} /></label>}
      {needsHandoff && <><p className="dispatch-alert">เริ่มงานแล้ว ต้องตรวจสอบตำแหน่งและการรับช่วงก่อนรับผู้ป่วย รถหรือคนขับเดิมที่ปล่อยออกจะยังไม่พร้อมจนกว่าจะยืนยันความพร้อมแยกต่างหาก</p><label className="booking-field">การยืนยันต้นทางและการรับช่วง<textarea required maxLength={1000} value={arrangementNote} onChange={event => { setArrangementNote(event.target.value); setConfirmedAt('') }} /></label><label className="booking-checkbox"><input type="checkbox" checked={!!confirmedAt} onChange={event => setConfirmedAt(event.target.checked ? new Date().toISOString() : '')} /><span>ยืนยันตำแหน่งและแผนรับช่วงจริงแล้ว (ต้องยืนยันภายใน 5 นาที)</span></label></>}
    </fieldset>
    <h2 className="dispatch-schedule-heading">ตารางเดินทาง</h2>
    {proposal ? <div className="dispatch-schedule-summary"><ol className="dispatch-assignment-timeline" aria-label="กำหนดการเดินทาง">
      <li><span>ออกจากต้นทาง</span><strong>{dispatchTime(proposal.departureAt)}</strong></li><li><span>รับผู้ป่วย</span><strong>{dispatchTime(proposal.pickupAt)}</strong></li><li><span>{words.arrive}</span><strong>{dispatchTime(proposal.arrivalAt)}</strong></li>
    </ol><p>{modifying ? 'ตารางเดิมยังมีผลจนกว่าระบบยืนยันการเปลี่ยนแปลงสำเร็จ' : 'ยืนยันตารางแล้ว ยังไม่จองรถหรือคนขับจนกว่าจะยืนยันการมอบหมาย'}</p></div> : <div className="dispatch-schedule-summary">
      <strong>รอคำนวณเวลาเดินทาง</strong>
      <p>ระบบจะแสดงเวลาออก เวลารับ และ{words.arriveTime}เมื่อ{newAppointment ? 'ยืนยันวันเวลานัดใหม่' : 'กด “คำนวณเวลาเดินทาง”'}</p>
    </div>}
    {late && <p className="dispatch-alert">เวลาออกรถตามแผนผ่านไปแล้ว รถอาจไปถึงช้า กรุณาโทรแจ้งผู้จองและคนขับ</p>}
    {booking.latitude == null && <p className="dispatch-small">ผู้จองกรอกที่อยู่โดยไม่ปักหมุด เวลาเดินทางเป็นค่าประมาณจากหมู่บ้านที่เลือก</p>}
    <div className="dispatch-assignment-actions">
      {acceptConfiguration && <><DispatchButton secondary disabled={busy || !vehicleId || !driverId || !scheduleOriginId} onClick={() => void preview()}>{busy ? <Busy>กำลังคำนวณ…</Busy> : 'คำนวณข้อเสนอใหม่โดยยังไม่เปลี่ยนตาราง'}</DispatchButton>{currentPreview && <p className="dispatch-small">ข้อเสนอคำนวณจากเส้นทางที่ตรวจสอบแล้ว กรุณาตรวจเวลาข้างต้นก่อนยืนยัน</p>}</>}
      {error && !confirm && <p role="alert" className="dispatch-alert">{error}</p>}
      {!checking && blockedReason && <p className="dispatch-small dispatch-action-hint" id={actionHintId}>{blockedReason}</p>}
      <DispatchButton aria-describedby={!checking && blockedReason ? actionHintId : undefined} disabled={checking || Boolean(blockedReason)} onClick={() => {
        if (checkingSchedule) void submit()
        else { setError(''); setOverlap(null); setConfirm(true) }
      }}>{checkingSchedule ? checking ? <Busy>กำลังคำนวณ…</Busy> : 'คำนวณเวลาเดินทาง' : modifying ? 'ตรวจสอบและยืนยันการเปลี่ยนแปลง' : assigning ? 'ยืนยัน' : 'ตรวจสอบและยืนยันตาราง'}</DispatchButton>
    </div>
    <p className="dispatch-small dispatch-route-credit">ข้อมูลเส้นทาง © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> / OSRM · <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer">แก้ไขแผนที่</a></p>
    {confirm && <DispatchModal title={overlap ? 'เวลางานทับซ้อนกัน' : modifying ? 'ยืนยันการเปลี่ยนแปลง' : assigning ? 'ยืนยันการมอบหมาย' : 'ยืนยันตารางเวลา'} onClose={() => { if (!pending.current) setConfirm(false) }} kind={overlap ? 'dispatch-overlap-modal' : ''} footer={overlap ? <div className="dispatch-dialog-actions">{actions}</div> : undefined}>{!overlap && <p>{modifying ? 'ระบบจะตรวจความพร้อมใหม่และเก็บประวัติตารางเดิม หากไม่ผ่านจะคงตารางเดิมไว้' : assigning ? 'ระบบจะตรวจความพร้อมล่าสุดและจองรถกับคนขับเมื่อสำเร็จ' : 'ระบบจะคำนวณเส้นทางและยืนยันตาราง โดยยังไม่จองรถหรือคนขับ'}</p>}{!overlap && newAppointment && <p><strong>{words.whenTitle}ใหม่ · {dispatchDate(newAppointment)} {dispatchTime(newAppointment)} น.</strong><br />เดิม · {dispatchDate(booking.appointmentAt)} {dispatchTime(booking.appointmentAt)} น.</p>}{overlap && <ScheduleOverlapNotice overlap={overlap} patientName={booking.patientName} appointmentAt={appointmentAt} direction={booking.direction} catalog={catalog} />}{error && <p role="alert" className="dispatch-alert">{error}</p>}{!overlap && actions}</DispatchModal>}
  </section>
}

