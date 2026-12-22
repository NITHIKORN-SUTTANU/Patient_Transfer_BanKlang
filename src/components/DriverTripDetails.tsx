import type { Booking } from '../data/seed'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import { BookingButton } from './BookingUI'
import { AssistanceBadges } from './AssistanceBadges'
import { ServiceSymbol } from './ServiceSymbol'


/** Driver trip details: who to carry and what they need, then the trip as one route from origin to hospital. */
export function DriverTripDetails({ booking, onMap }: { booking: Booking; onMap: () => void }) {
  const details = booking.details
  const schedule = booking.schedule!
  const phone = details?.phone
  const contactName = details?.bookingFor === 'other' && details.contactName ? details.contactName : ''
  return <div className="driver-sheet">
    <section className="driver-sheet-summary" aria-labelledby="driver-sheet-patient">
      {/* The three things a driver checks at a glance: day, pickup time and vehicle. */}
      <dl className="driver-key-facts">
        <div className="is-date"><dt><ServiceSymbol kind="calendar" />วันที่</dt><dd>{dispatchDate(schedule.pickupAt)}</dd></div>
        <div className="is-time"><dt><ServiceSymbol kind="clock" />เวลารับผู้ป่วย</dt><dd>{dispatchTime(schedule.pickupAt)} น.</dd></div>
        {booking.vehicleName && <div className="is-vehicle"><dt><ServiceSymbol kind="vehicle" />รถ</dt><dd>{booking.vehicleName}</dd></div>}
      </dl>
      <p className="driver-sheet-label">ผู้รับบริการ</p>
      <h2 id="driver-sheet-patient">{booking.patientName}</h2>
      {details && <AssistanceBadges booking={booking} large label="สิ่งที่ต้องเตรียม" />}
    </section>

    <section className="driver-sheet-route" aria-labelledby="driver-sheet-route">
      <h2 id="driver-sheet-route">เส้นทางงาน</h2>
      <ol className="driver-route">
        <li className="driver-stop is-origin">
          <time dateTime={schedule.departureAt}>{dispatchTime(schedule.departureAt)}</time>
          <div><span className="driver-stop-kind">ออกจากต้นทาง</span><strong>{booking.originName || 'ไม่พบชื่อต้นทาง กรุณาติดต่อเจ้าหน้าที่จัดรถ'}</strong></div>
        </li>
        <li className="driver-stop is-pickup">
          <time dateTime={schedule.pickupAt}>{dispatchTime(schedule.pickupAt)}</time>
          <div>
            <span className="driver-stop-kind">รับผู้ป่วย</span>
            <strong>{details?.pickup?.label || 'ไม่มีข้อมูลจุดรับ'}</strong>
            {booking.villageName && <p>{booking.villageName}</p>}
            {details?.pickup?.latitude !== undefined && details.pickup.longitude !== undefined
              ? <BookingButton secondary className="driver-button driver-stop-map" onClick={onMap}><ServiceSymbol kind="pin" />เปิดแผนที่ไปจุดรับ</BookingButton>
              : <p className="driver-stop-note">ไม่มีหมุดแผนที่ เวลารับเป็นค่าประมาณ กรุณาโทรถามทางก่อนออกรถ</p>}
          </div>
        </li>
        <li className="driver-stop is-hospital">
          <time dateTime={schedule.arrivalAt}>{dispatchTime(schedule.arrivalAt)}</time>
          <div>
            <span className="driver-stop-kind">ถึงโรงพยาบาล</span>
            <strong>{details?.hospital || 'ไม่มีข้อมูลโรงพยาบาล'}</strong>
            <p className="driver-appointment">นัดหมาย {dispatchDate(booking.appointmentAt)} เวลา {dispatchTime(booking.appointmentAt)} น.</p>
            <p className="driver-stop-note">ควรถึงก่อนเวลานัด 20 นาที</p>
          </div>
        </li>
      </ol>
    </section>

    <section className="driver-sheet-contact" aria-labelledby="driver-sheet-contact">
      <h2 id="driver-sheet-contact">ผู้ติดต่อ</h2>
      <p className="driver-contact-name">{contactName || `${booking.patientName} (ผู้ป่วย)`}</p>
      {phone
        ? <a className="driver-contact-call" href={`tel:${phone.replace(/[^0-9+]/g, '')}`}><ServiceSymbol kind="phone" /><span>โทรหาผู้ติดต่อ</span><span className="sr-only"> · </span><strong>{phone}</strong></a>
        : <p className="driver-helper">ไม่มีเบอร์ติดต่อ</p>}
    </section>
  </div>
}
