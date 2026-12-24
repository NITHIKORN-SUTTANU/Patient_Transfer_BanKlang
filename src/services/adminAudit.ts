import type { AuditEvent } from '../data/seed'
import { dispatchDate, dispatchTime } from './dispatch'
import { formatPhone } from './booking'

// Readable text for non-trip activities: Thai action names, the record's own name instead of its
// system code, and a before/after list of the fields that changed. The full stored data stays available.
export interface AuditSource { action: string; entityType: string; entityId?: string; before?: unknown; after?: unknown }
type Data = Record<string, unknown>
const data = (value: unknown): Data => value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {}
const resourceNoun: Record<string, string> = { vehicles: 'รถ', drivers: 'คนขับ' }
const actionText: Record<string, string> = {
  CREATE_STAFF_ACCOUNT: 'เพิ่มบัญชี', UPDATE_STAFF_ACCOUNT: 'แก้ไขบัญชี', DELETE_STAFF_ACCOUNT: 'ลบบัญชี',
  CREATE_AVAILABILITY: 'เพิ่มช่วงเวลาปฏิบัติงาน', CREATE_DAILY_AVAILABILITY: 'เพิ่มเวลาทำงานประจำวัน', SET_DAILY_HOURS: 'ตั้งเวลาทำงานประจำวัน',
  UPDATE_AVAILABILITY: 'ปรับช่วงเวลาปฏิบัติงาน', RETIRE_AVAILABILITY: 'ปิดช่วงเวลาปฏิบัติงาน', SET_DAY_OFF: 'เพิ่มวันหยุดคนขับ', REMOVE_DAY_OFF: 'ลบวันหยุดคนขับ',
  CREATE_HOSPITAL: 'เพิ่มโรงพยาบาล', UPDATE_HOSPITAL: 'แก้ไขโรงพยาบาล', CREATE_VILLAGE: 'เพิ่มหมู่บ้าน', UPDATE_VILLAGE: 'แก้ไขหมู่บ้าน',
  UPDATE_DEPOT: 'แก้ไขศูนย์รถ', UPDATE_SERVICE_HOURS: 'แก้ไขเวลาให้บริการ', UPDATE_CONTACT_PHONE: 'แก้ไขเบอร์โทรติดต่อเทศบาล', UPDATE_BOOKING_LIMIT: 'แก้ไขจำนวนการจองต่อชั่วโมง', SET_CLOSURE: 'บันทึกวันปิดบริการ', DELETE_CLOSURE: 'ลบวันปิดบริการ',
  CONFIRM_RESOURCE_READY: 'ยืนยันความพร้อม', CHANGE_APPOINTMENT: 'เปลี่ยนวันเวลานัด', ACCEPT_OVERLAP: 'มอบหมายทั้งที่เวลาทับซ้อน', CONFIRM_TERMINAL_READY: 'ยืนยันความพร้อมหลังจบงาน', CHECK_CAPACITY: 'ตรวจสอบกำลังรถ', RECORD_VERIFICATION: 'บันทึกผลการโทรตรวจสอบ',
  EXPORT_DAILY_MANIFEST: 'ส่งออกใบงานประจำวัน', EXPORT_MONTHLY_REPORT: 'ส่งออกรายงานรายเดือน', ACK_DISPATCHER_ALERT: 'รับทราบการแจ้งเตือน',
  CREATE_PROFILE: 'บันทึกข้อมูลผู้ป่วย', UPDATE_PROFILE: 'แก้ไขข้อมูลผู้ป่วยที่บันทึกไว้',
}
const resourceVerb: Record<string, string> = { CREATE_RESOURCE: 'เพิ่ม', UPDATE_RESOURCE: 'แก้ไข', DELETE_RESOURCE: 'ลบ' }
export function auditAction(event: AuditSource) {
  const verb = resourceVerb[event.action]
  return verb ? `${verb}${resourceNoun[event.entityType] ?? 'ข้อมูล'}` : actionText[event.action] ?? event.action
}

const text = (value: unknown) => typeof value === 'string' ? value : ''
/** The record's name for people: its saved name, else a name found by its code, else nothing. */
export function auditSubject(event: AuditSource, names: ReadonlyMap<string, string>) {
  const after = data(event.after), before = data(event.before)
  const own = text(after.name) || text(before.name)
  if (own) return own
  for (const id of [after.driverId, before.driverId, after.vehicleId, before.vehicleId, event.entityId]) {
    const name = names.get(text(id))
    if (name) return name
  }
  const date = text(after.date) || text(before.date)
  return date ? shown('date', date) : ''
}

const fields: [string, string][] = [
  ['name', 'ชื่อ'], ['username', 'ชื่อผู้ใช้งาน'], ['role', 'บทบาท'], ['number', 'หมู่'], ['plate', 'ทะเบียนรถ'], ['vehicleType', 'ประเภทรถ'], ['phone', 'เบอร์ติดต่อ'],
  ['capabilities', 'การรองรับผู้ป่วย'], ['date', 'วันที่'], ['dailyOn', 'วันที่'], ['startsAt', 'เริ่ม'], ['endsAt', 'สิ้นสุด'], ['opensAt', 'เวลาเปิด'], ['closesAt', 'เวลาปิด'],
  ['bookingsPerHour', 'จำนวนการจองต่อชั่วโมง'], ['contactPhone', 'เบอร์โทรติดต่อเทศบาล'], ['latitude', 'ละติจูด'], ['longitude', 'ลองจิจูด'], ['active', 'สถานะ'], ['passwordReset', 'รหัสผ่าน'],
]
const words: Record<string, string> = { admin: 'ผู้ดูแลระบบ', dispatcher: 'เจ้าหน้าที่จัดรถ', driver: 'พนักงานขับรถ', standard: 'เดินได้', wheelchair: 'รถเข็น', stretcher: 'เปลนอน' }
function shown(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'เปิดใช้งาน' : 'ปิดใช้งาน'
  if (Array.isArray(value)) return value.map(item => words[String(item)] ?? String(item)).join(', ') || '—'
  const plain = String(value)
  if ((key === 'date' || key === 'dailyOn') && /^\d{4}-\d{2}-\d{2}$/.test(plain)) return dispatchDate(`${plain}T00:00:00+07:00`)
  if (/^\d{4}-\d{2}-\d{2}T/.test(plain) && Number.isFinite(Date.parse(plain))) return `${dispatchDate(plain)} ${dispatchTime(plain)} น.`
  if (key === 'phone' || key === 'contactPhone') return formatPhone(plain)
  return key === 'role' ? words[plain] ?? plain : plain
}
/** Changed fields when there is a previous record; otherwise every known field of the new one. */
export function auditChanges(event: AuditSource): NonNullable<AuditEvent['changes']> {
  const before = data(event.before), after = data(event.after)
  const updated = Object.keys(before).length > 0 && Object.keys(after).length > 0
  return fields.filter(([key]) => updated ? key in after && JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null) : key in after || key in before)
    .map(([key, label]) => ({
      label: key === 'active' && event.entityType === 'closure' ? 'ปิดบริการ' : label,
      ...(key in before ? { from: value(event, key, before[key]) } : {}), ...(key in after ? { to: value(event, key, after[key]) } : {}),
    }))
}
const value = (event: AuditSource, key: string, raw: unknown) => key === 'passwordReset' ? 'ตั้งรหัสผ่านใหม่' : key === 'active' && event.entityType === 'closure' ? (raw ? 'ใช่' : 'ไม่ใช่') : shown(key, raw)
