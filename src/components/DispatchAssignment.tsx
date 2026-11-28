import { driverAvailable } from '../services/resources'
import { useLayoutEffect, useRef, useState } from 'react'
import type { Booking, DemoSchedule, DemoState } from '../data/seed'
import { assignBooking, checkAssignment, DEFAULT_DEMO_TRAVEL, dispatchDate, dispatchTime, estimateParkingTravel, makeDemoSchedule } from '../services/dispatch'
import { DispatchButton, DispatchModal, ResourcePicker } from './DispatcherUI'

function readyCaption(schedule: DemoSchedule) {
  const minutes = Math.round((Date.parse(schedule.endsAt) - Date.parse(schedule.arrivalAt)) / 60000)
  return minutes > 0 ? `หลังถึง รพ. ${minutes} นาที` : 'เมื่อถึงโรงพยาบาล'
}
export function ScheduleSummary({ booking, schedule, showAppointment = true }: { booking: Booking; schedule: DemoSchedule; showAppointment?: boolean }) {
  return <div className="dispatch-schedule-summary">
    {showAppointment && <><p>เวลานัดหมาย · {dispatchDate(booking.appointmentAt)}</p><strong>{dispatchTime(booking.appointmentAt)} น.</strong></>}
    <ol className="dispatch-assignment-timeline" aria-label="กำหนดการเดินทาง">
      <li><span>ออกศูนย์</span><strong>{dispatchTime(schedule.departureAt)}</strong><small>{dispatchDate(schedule.departureAt)}</small></li>
      <li><span>รับผู้ป่วย</span><strong>{dispatchTime(schedule.pickupAt)}</strong><small>{dispatchDate(schedule.pickupAt)}</small></li>
      <li><span>ถึงโรงพยาบาล</span><strong>{dispatchTime(schedule.arrivalAt)}</strong><small>{dispatchDate(schedule.arrivalAt)}</small></li>
      {schedule.endsAt && <li className="is-ready"><span>พร้อมรับงานต่อ</span><strong>{dispatchTime(schedule.endsAt)}</strong><small>{readyCaption(schedule)}</small></li>}
    </ol>
    <b>ถึงโรงพยาบาลก่อนนัด 20 นาที</b>
  </div>
}
export function DispatchAssignment({ booking, state, onAssigned }: { booking: Booking; state: DemoState; onAssigned: () => void }) {
  const [vehicleId, setVehicleId] = useState('')
  const [driverId, setDriverId] = useState('')
  const [centerOverride, setCenter] = useState<string | null>(null)
  const parkingMinutes = estimateParkingTravel(state.settings?.parking, booking.details?.pickup)
  const center = centerOverride ?? String(parkingMinutes ?? DEFAULT_DEMO_TRAVEL.centerToPickupMinutes)
  const [hospital, setHospital] = useState(String(DEFAULT_DEMO_TRAVEL.pickupToHospitalMinutes))
  const [dialog, setDialog] = useState<'ready' | 'conflict' | 'confirm' | null>(null)
  const [error, setError] = useState('')
  const root = useRef<HTMLElement>(null)
  const previousDialog = useRef(dialog)
  useLayoutEffect(() => {
    if (dialog === 'confirm') root.current?.querySelector<HTMLElement>('#assignment-back')?.focus()
    else if (dialog === 'ready' && previousDialog.current === 'confirm') root.current?.querySelector<HTMLElement>('#assignment-start')?.focus()
    previousDialog.current = dialog
  }, [dialog])
  let schedule: DemoSchedule | null = null
  let scheduleIssue = ''
  try { schedule = makeDemoSchedule(booking, center.trim() ? Number(center) : NaN, hospital.trim() ? Number(hospital) : NaN) }
  catch (e) { scheduleIssue = (e as Error).message }
  const check = schedule ? checkAssignment(state, booking, vehicleId, driverId, schedule) : null
  const selected = !!vehicleId && !!driverId
  function inspect() {
    setError('')
    if (!selected) { setError('กรุณาเลือกรถรับส่งและคนขับก่อนตรวจสอบ'); return }
    if (!schedule) { setError(scheduleIssue); return }
    setDialog(check?.ready ? 'ready' : 'conflict')
  }
  function confirm() {
    try { assignBooking(booking.id, vehicleId, driverId, Number(center), Number(hospital)); setDialog(null); onAssigned() }
    catch (e) { setError((e as Error).message); setDialog('conflict') }
  }
  const changeVehicle = (id: string) => { setVehicleId(id); setError('') }
  const changeDriver = (id: string) => { setDriverId(id); setError('') }
  return <section ref={root} className="dispatch-panel dispatch-assignment-form">
    <div className="dispatch-selected-job"><span>งานที่เลือก · {booking.id}</span><strong>{booking.patientName}</strong><p>{booking.details?.hospital || 'ไม่มีข้อมูลโรงพยาบาล'}</p></div>
    <h2>2. ตารางเวลาเดินทางที่ระบบคำนวณ</h2>
    <p className="dispatch-small">{state.settings?.parking ? `จุดเริ่มเดินทาง: ${state.settings.center} · จุดจอดรถร่วมทุกคัน` : 'ยังไม่ได้ตั้งพิกัดจุดจอดรถ กรุณาติดต่อผู้ดูแลระบบ · ใช้เวลาเดินทางที่ระบุไว้'}</p>
    <p className="dispatch-small">{centerOverride !== null ? 'ใช้เวลาเดินทางที่เจ้าหน้าที่ระบุ' : parkingMinutes !== null ? `จุดจอดรถ → จุดรับ ประมาณ ${parkingMinutes} นาที · ประมาณจากระยะทาง ไม่ใช่เส้นทางถนนหรือสภาพจราจร` : 'ยังประมาณจากตำแหน่งไม่ได้ กรุณาตรวจสอบเวลาเดินทางด้วยตนเอง'}</p>
    {schedule ? <ScheduleSummary booking={booking} schedule={schedule} /> : <p className="dispatch-alert" role="alert">{scheduleIssue}</p>}
    <h2>3. เลือกรถและคนขับ</h2><div className="dispatch-resource-row"><ResourcePicker label="รถรับส่ง" placeholder="เลือกรถ" value={vehicleId} options={state.vehicles} onChange={changeVehicle} /><ResourcePicker label="คนขับ" placeholder="เลือกคนขับ" value={driverId} options={state.drivers.map(d => ({ ...d, label: d.name, active: driverAvailable(state, d) }))} onChange={changeDriver} /></div>
    <h2>4. ตรวจสอบความพร้อม</h2>
    <div className={`dispatch-availability ${selected && check?.ready ? 'ready' : ''}`} aria-live="polite"><strong>{!selected ? 'ตรวจสอบตารางอัตโนมัติเมื่อเลือกรถและคนขับ' : check?.ready ? '✓ รถและคนขับพร้อมรับงาน' : check?.conflicts.length ? '! ตารางเวลาซ้อนกัน' : 'ทรัพยากรหรือข้อมูลไม่พร้อม'}</strong><p>{!selected ? 'ตรวจสอบเวลารถและคนขับ รวมเวลาเตรียมตัว 20 นาที' : check?.ready ? 'ไม่พบตารางเวลาซ้อนกัน' : [...(check?.issues || []), ...(check?.conflicts.map(c => `${c.booking.id}: ${[c.vehicle ? 'รถ' : '', c.driver ? 'คนขับ' : ''].filter(Boolean).join(' / ')}มีงานซ้อนกัน`) || []), scheduleIssue].filter(Boolean).join(' · ')}</p></div>
    {error && <p className="dispatch-alert" role="alert">{error}</p>}
    <DispatchButton onClick={inspect}>ตรวจสอบซ้ำและยืนยันการมอบหมาย</DispatchButton>
    <details className="dispatch-demo-calculation"><summary>ตรวจสอบเวลาเดินทาง</summary><p>ระบุเวลาเดินทางโดยประมาณ · ถึงก่อนนัด 20 นาที</p><div><label>ศูนย์ → จุดรับ (นาที)<input type="number" min="0" step="1" value={center} onChange={e => { setCenter(e.target.value); setError('') }} /></label><label>จุดรับ → โรงพยาบาล (นาที)<input type="number" min="0" step="1" value={hospital} onChange={e => { setHospital(e.target.value); setError('') }} /></label></div><p>ช่วงตรวจสอบตั้งแต่ออกศูนย์ถึงเวลานัด · ไม่รวมเที่ยวกลับ</p>{schedule && <p>ช่วงตรวจสอบ: {dispatchDate(schedule.departureAt)} {dispatchTime(schedule.departureAt)} → {dispatchDate(schedule.endsAt)} {dispatchTime(schedule.endsAt)}</p>}</details>
    {(dialog === 'ready' || dialog === 'confirm') && schedule && <DispatchModal title="✓ รถและคนขับพร้อมรับงาน" kind="dispatch-ready-modal" onClose={() => setDialog(null)}><section className="dispatch-result-card"><h3>งาน {booking.id} · {dispatchDate(booking.appointmentAt)}</h3><p>รถรับส่ง {state.vehicles.find(v => v.id === vehicleId)?.label}</p><p>คนขับ {state.drivers.find(d => d.id === driverId)?.name}</p><p>ออกศูนย์ {dispatchTime(schedule.departureAt)} · รับ {dispatchTime(schedule.pickupAt)} · ถึง รพ. {dispatchTime(schedule.arrivalAt)}</p><strong>นัด {dispatchTime(booking.appointmentAt)} · เผื่อก่อนนัด 20 นาที</strong><p className="dispatch-small">ถึงโรงพยาบาลก่อนนัด 20 นาที</p></section><div className="dispatch-dialog-actions">{dialog === 'confirm' ? <><DispatchButton onClick={confirm}>ยืนยันการมอบหมาย</DispatchButton><DispatchButton id="assignment-back" secondary onClick={() => setDialog('ready')}>กลับไปตรวจสอบ</DispatchButton></> : <><DispatchButton id="assignment-start" onClick={() => setDialog('confirm')}>ยืนยันการมอบหมาย</DispatchButton><DispatchButton secondary onClick={() => setDialog(null)}>กลับไปแก้ไข</DispatchButton></>}</div><p className="dispatch-muted" aria-live="polite">{dialog === 'confirm' ? `งาน ${booking.id} จะถูกมอบหมายให้รถและคนขับที่เลือก ยืนยันการมอบหมายหรือไม่?` : 'ตรวจสอบรถ คนขับ และเวลารับก่อนยืนยัน'}</p></DispatchModal>}
    {dialog === 'conflict' && <DispatchModal title={check?.conflicts.length ? 'แก้ไขตารางเวลาที่ชนกัน' : 'ไม่สามารถมอบหมายงานได้'} kind="dispatch-conflict-modal" onClose={() => setDialog(null)}><p className="dispatch-muted">ผลตรวจสอบตารางล่าสุด</p><section className="dispatch-result-card warning"><h3>{check?.conflicts.length ? 'รถหรือคนขับมีตารางเวลาซ้อนกัน' : 'กรุณาตรวจสอบทรัพยากรและข้อมูลคำขอ'}</h3>{check?.issues.map(issue => <p key={issue}>{issue}</p>)}{check?.conflicts.map(c => <p key={c.booking.id}>{c.booking.id} · {[c.vehicle ? state.vehicles.find(v => v.id === vehicleId)?.label : '', c.driver ? state.drivers.find(d => d.id === driverId)?.name : ''].filter(Boolean).join(' / ')} มีงานในช่วงเวลาที่ต้องใช้งาน</p>)}{error && <p role="alert">{error}</p>}<p>ช่วงงานรวมเวลาเดินทางและเวลาเตรียมตัว 20 นาที</p><p>เปลี่ยนรถ คนขับ หรือเวลาเดินทาง แล้วตรวจสอบอีกครั้ง</p><p>ยังไม่มีการมอบหมายรถและคนขับให้รายการนี้</p></section><DispatchButton onClick={inspect}>ตรวจสอบตารางอีกครั้ง</DispatchButton><DispatchButton onClick={() => setDialog(null)}>กลับไปเปลี่ยนรถหรือคนขับ</DispatchButton></DispatchModal>}

  </section>
}
