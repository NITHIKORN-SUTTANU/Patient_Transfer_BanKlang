import { tripDirection } from '../domain/direction'

const toHospital = {
  date: 'วันนัดหมาย', time: 'เวลานัดหมาย', pickDate: 'เลือกวันนัดหมาย', pickTime: 'เลือกเวลานัดหมาย', timeRange: 'เลือกเวลานัดระหว่าง',
  dateMissing: 'กรุณาเลือกวันนัดหมาย', timeMissing: 'กรุณาเลือกเวลานัดหมาย', timeOutside: 'กรุณาเลือกเวลานัดระหว่าง', leadTime: 'วัน/เวลานัดต้องห่างอย่างน้อย 48 ชั่วโมง',
  assistanceTitle: 'การช่วยเหลือและจุดรับ', place: 'จุดรับ', placeTitle: 'จุดรับผู้ป่วย', placeAddress: 'ที่อยู่จุดรับ', placeChosen: 'จุดรับที่เลือก', placeMissing: 'กรุณาเลือกจุดรับก่อนดำเนินการ',
  placeRow: 'สถานที่รับ', placeMap: 'ดูแผนที่จุดรับ', placeMapTitle: 'แผนที่จุดรับผู้ป่วย', pinned: 'จุดรับที่เลือกบนแผนที่', typed: 'จุดรับที่ระบุพิกัดเอง',
  pickOnMap: 'เลือกจุดรับบนแผนที่', pinError: 'กรุณาเลือกพิกัดจุดรับ หรือเลือกกรอกที่อยู่แทนแผนที่', addressError: 'กรุณากรอกที่อยู่จุดรับ ไม่เกิน 1,000 ตัวอักษร',
  summaryTime: 'นัดหมาย', reminder: 'นัด', nextReminder: 'นัดถัดไป',
  aborted: 'ไม่ได้ส่งถึงโรงพยาบาล กรุณาติดต่อเทศบาลเพื่อทราบการจัดการต่อ', completed: 'ผู้ป่วยเดินทางถึงโรงพยาบาลแล้ว',
}
const toHome: typeof toHospital = {
  date: 'วันเดินทางกลับ', time: 'เวลาที่ให้ไปรับที่โรงพยาบาล', pickDate: 'เลือกวันเดินทางกลับ', pickTime: 'เลือกเวลาที่ให้ไปรับ', timeRange: 'เลือกเวลาที่ให้ไปรับระหว่าง',
  dateMissing: 'กรุณาเลือกวันเดินทางกลับ', timeMissing: 'กรุณาเลือกเวลาที่ให้ไปรับ', timeOutside: 'กรุณาเลือกเวลาที่ให้ไปรับระหว่าง', leadTime: 'วัน/เวลาที่ให้ไปรับต้องห่างอย่างน้อย 48 ชั่วโมง',
  assistanceTitle: 'การช่วยเหลือและที่อยู่บ้าน', place: 'บ้าน', placeTitle: 'บ้านที่จะไปส่ง', placeAddress: 'ที่อยู่บ้าน', placeChosen: 'ตำแหน่งบ้านที่เลือก', placeMissing: 'กรุณาเลือกตำแหน่งบ้านก่อนดำเนินการ',
  placeRow: 'สถานที่ส่ง', placeMap: 'ดูแผนที่บ้าน', placeMapTitle: 'แผนที่บ้านผู้ป่วย', pinned: 'บ้านที่เลือกบนแผนที่', typed: 'บ้านที่ระบุพิกัดเอง',
  pickOnMap: 'เลือกตำแหน่งบ้านบนแผนที่', pinError: 'กรุณาเลือกตำแหน่งบ้าน หรือเลือกกรอกที่อยู่แทนแผนที่', addressError: 'กรุณากรอกที่อยู่บ้าน ไม่เกิน 1,000 ตัวอักษร',
  summaryTime: 'ให้ไปรับที่โรงพยาบาล', reminder: 'รับกลับบ้าน', nextReminder: 'รับกลับบ้าน',
  aborted: 'ไม่ได้ส่งถึงบ้าน กรุณาติดต่อเทศบาลเพื่อทราบการจัดการต่อ', completed: 'ผู้ป่วยเดินทางถึงบ้านแล้ว',
}
/** FR-058: citizen wording by direction, kept side by side so both stay complete. */
export const bookingWording = (direction: unknown) => tripDirection(direction) === 'TO_HOME' ? toHome : toHospital
/** Stand-in texts for a map pin without an address, as this page or the server writes them. */
const pinTexts = { TO_HOSPITAL: [toHospital.pinned, toHospital.typed, 'จุดรับบนแผนที่'], TO_HOME: [toHome.pinned, toHome.typed, 'บ้านบนแผนที่'] }
/** A pin chosen or saved for the other direction reads as the right kind of place in this one. */
export function pinLabel(label: string | undefined, direction: unknown) {
  const other = tripDirection(direction) === 'TO_HOME' ? 'TO_HOSPITAL' : 'TO_HOME'
  return label && pinTexts[other].includes(label) ? bookingWording(direction).pinned : label
}

/** Older bookings may have no village. */
export const villageLabel = (trip: { villageNumber?: number | null; villageName?: string | null }) => trip.villageName ? `หมู่ ${trip.villageNumber} ${trip.villageName}` : 'ไม่ระบุหมู่บ้าน'

const staffToHospital = {
  when: 'นัดหมอ', whenTitle: 'นัดหมาย', today: 'นัดวันนี้', late: 'เลยเวลานัดแล้ว', tomorrow: 'นัดพรุ่งนี้', place: 'จุดรับ', placeMissing: 'ไม่มีจุดรับ', placeSection: 'จุดรับและความช่วยเหลือ', placePoint: 'มีพิกัดจุดรับ',
  placeMap: 'ดูแผนที่จุดรับ', placeOpen: 'เปิดจุดรับใน Google Maps ↗', placeNote: 'จุดรับที่ผู้จองระบุ ไม่ใช่ตำแหน่งรถแบบเรียลไทม์', placeCoordinates: 'พิกัดจุดรับ หากทราบตำแหน่งแน่นอน',
  arrive: 'ถึงโรงพยาบาล', arriveShort: 'ถึง รพ.', arriveTime: 'เวลาถึงโรงพยาบาล', waiting: 'เวลารอที่จุดรับเพิ่มเติม (นาที)',
  changeTime: 'เปลี่ยนวันเวลานัด', newDate: 'วันนัดใหม่', newTime: 'เวลานัดใหม่',
}
const staffToHome: typeof staffToHospital = {
  when: 'ไปรับที่โรงพยาบาล', whenTitle: 'เวลารับที่โรงพยาบาล', today: 'รับกลับวันนี้', late: 'เลยเวลารับแล้ว', tomorrow: 'รับกลับพรุ่งนี้', place: 'บ้านผู้ป่วย', placeMissing: 'ไม่มีที่อยู่บ้าน', placeSection: 'บ้านที่ไปส่งและความช่วยเหลือ', placePoint: 'มีพิกัดบ้าน',
  placeMap: 'ดูแผนที่บ้าน', placeOpen: 'เปิดตำแหน่งบ้านใน Google Maps ↗', placeNote: 'บ้านที่ผู้จองระบุ ไม่ใช่ตำแหน่งรถแบบเรียลไทม์', placeCoordinates: 'พิกัดบ้าน หากทราบตำแหน่งแน่นอน',
  arrive: 'ถึงบ้าน', arriveShort: 'ถึงบ้าน', arriveTime: 'เวลาถึงบ้าน', waiting: 'เวลารอที่โรงพยาบาลเพิ่มเติม (นาที)',
  changeTime: 'เปลี่ยนวันเวลาที่ให้ไปรับ', newDate: 'วันรับใหม่', newTime: 'เวลารับใหม่',
}
/** FR-058: the same for staff screens. */
export const staffWording = (direction: unknown) => tripDirection(direction) === 'TO_HOME' ? staffToHome : staffToHospital
