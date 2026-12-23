import type { Booking } from '../data/seed'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import { ServiceSymbol } from './ServiceSymbol'
import { driverStage } from '../services/driver'

// Use the authoritative lifecycle when present; show timestamps only if recorded.
export function BookingTripTimeline({ booking }: { booking: Booking }) {
  const stage = driverStage(booking)
  const current = booking.apiStatus ? ({ REQUESTED: 0, APPROVED: 1, SCHEDULED: 1, ASSIGNED: 2, PICKING_UP: 3, PICKED_UP: 4, IN_TRANSIT: 5, COMPLETED: 6 } as Record<string, number>)[booking.apiStatus] ?? 0 : booking.status === 'pending' ? 0 : !booking.schedule ? 1 : stage === 'assigned' ? 2 : stage === 'going_to_pickup' ? 3 : stage === 'patient_onboard' ? 4 : stage === 'going_to_hospital' ? 5 : 6
  const toHome = booking.direction === 'TO_HOME'
  const steps = ['ส่งคำขอแล้ว', 'เจ้าหน้าที่อนุมัติคำขอ', 'จัดรถและคนขับแล้ว', 'คนขับกำลังไปรับ', 'รับผู้ป่วยขึ้นรถแล้ว', toHome ? 'กำลังเดินทางกลับบ้าน' : 'กำลังเดินทางไปโรงพยาบาล', toHome ? 'ส่งผู้ป่วยถึงบ้านแล้ว' : 'ส่งถึงโรงพยาบาลแล้ว']
  const hints = ['เจ้าหน้าที่กำลังตรวจสอบ ยังไม่ยืนยันรถรับส่ง', 'รอจัดรถและคนขับ ยังไม่ยืนยันเวลารับ', 'ตรวจสอบเวลารับที่ยืนยันด้านล่าง', toHome ? 'กรุณาเตรียมตัวที่โรงพยาบาล' : 'กรุณาเตรียมตัวที่จุดรับ', 'ผู้ป่วยขึ้นรถแล้ว', toHome ? 'คนขับกำลังพาผู้ป่วยกลับบ้าน' : 'คนขับกำลังนำผู้ป่วยไปโรงพยาบาล', 'การเดินทางเสร็จสิ้น']
  // Start Trip keeps ASSIGNED but locks citizen cancellation (FR-014/FR-034); say so instead of repeating "assigned".
  const started = booking.apiStatus === 'ASSIGNED' && !!booking.startedAt
  const heading = started ? 'คนขับเริ่มงานแล้ว' : steps[current]
  const hint = started ? 'คนขับกำลังออกเดินทาง ยกเลิกผ่านระบบไม่ได้แล้ว หากจำเป็นกรุณาติดต่อเทศบาล' : hints[current]
  return <div className="booking-trip-progress"><section className="booking-current-status" aria-label="สถานะปัจจุบัน"><span className="booking-current-status-icon" aria-hidden="true"><ServiceSymbol kind={current < 3 && !started ? 'clock' : 'route'} /></span><div><h3>{heading}</h3><p>{hint}</p></div></section><details className="booking-progress-details"><summary>ดูทุกขั้นตอน</summary><ol className="booking-trip-timeline" aria-label="ความคืบหน้าการเดินทาง">{steps.map((label, index) => {
    const eventAt = index === 0 ? booking.createdAt : index === 1 ? booking.reviewedAt : index === 2 ? booking.assignedAt : booking.driverProgress?.events.find(event => event.stage === ['going_to_pickup', 'patient_onboard', 'going_to_hospital', 'delivered'][index - 3])?.at
    return <li key={label} className={index < current ? 'complete' : index === current ? 'current' : ''} aria-current={index === current ? 'step' : undefined}><span aria-hidden="true">{index <= current ? '✓' : index + 1}</span><div><strong>{label}</strong>{index <= current && eventAt && <p className="booking-small">{dispatchDate(eventAt)} · {dispatchTime(eventAt)} น.</p>}</div></li>
  })}</ol></details></div>
}
