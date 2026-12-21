import { vehicleLabel } from './vehicleLabel'
import { useEffect, useState } from 'react'
import type { AdminAccount, AuditEvent, DemoState } from '../data/seed'
import { ApiError } from './api'
import { staffRequest, useStaffSession } from './staffSession'

export interface StaffAccount { id: string; name: string; username: string; role: 'admin' | 'dispatcher' | 'driver'; active: boolean; revision: number; used?: boolean; linkedDriver?: boolean; deleted?: boolean }
export interface AdminResource { id: string; name: string; active: boolean; capabilities: string[]; revision: number; locationId: string; availableAt: string; held: boolean; plate?: string; vehicleType?: string; phone?: string; accountId?: string; rosterActive?: boolean; dailyStartTime?: string | null; dailyEndTime?: string | null; used?: boolean; busy?: boolean; deleted?: boolean }
export interface AvailabilityWindow { id: string; vehicleId: string | null; driverId: string | null; startsAt: string; endsAt: string; revision: number; dailyOn?: string | null }
export interface DayOff { id: string; driverId: string; date: string; reason: string | null }
export interface AdminCatalog {
  vehicles: AdminResource[];
  drivers: AdminResource[];
  locations: {id: string; name: string; kind: string}[];
  villages: { id: string; number: number; name: string }[];
  settings: { center: string; latitude: number; longitude: number; opensAt: string; closesAt: string } | null;
}
interface AdminAudit { id: string; action: string; entityType: string; entityId?: string; recordedAt: string; actor: string | null; actorRole?: string | null; reason?: string; before?: unknown; after?: unknown
  reference?: string | null; fromStatus?: string | null; toStatus?: string | null; endReason?: string | null }
// Trip activities in the minimized audit (SRS 3.1): Thai name of what happened; no patient details or typed text.
const tripActions: Record<string, string> = {
  APPROVE: 'อนุมัติคำขอ', UNDO_APPROVE: 'เลิกทำการอนุมัติ', REJECT: 'ปฏิเสธคำขอ', CONFIRM_SCHEDULE: 'ยืนยันตาราง', ASSIGN: 'มอบหมายรถและคนขับ',
  MODIFY_ASSIGNMENT: 'เปลี่ยนรถ คนขับ หรือตาราง', START_TRIP: 'เริ่มงาน', UNDO_START: 'ย้อนการเริ่มงาน', DEPART_ORIGIN: 'ออกจากต้นทาง',
  CONFIRM_PICKUP: 'รับผู้ป่วยขึ้นรถ', DEPART_FOR_HOSPITAL: 'ออกเดินทางไปโรงพยาบาล', CONFIRM_HANDOVER: 'ส่งถึงโรงพยาบาล', CANCEL: 'ยกเลิก',
  FAILED_PICKUP: 'รับผู้ป่วยไม่ได้', REPORT_INCIDENT: 'รายงานเหตุขัดข้อง', RESOLVE_INCIDENT: 'แก้ไขเหตุขัดข้อง', ABORT: 'ยุติการเดินทาง',
  CONFIRM_READY: 'ยืนยันความพร้อม', CORRECT_MILESTONE: 'แก้สถานะที่บันทึกผิด', REVISE_DESTINATION: 'เปลี่ยนโรงพยาบาลหลังรับผู้ป่วย', ACCEPT_CONFIGURATION: 'ยอมรับตารางที่คำนวณใหม่',
}
export const tripEndReasonText: Record<string, string> = {
  requester_cancelled: 'ผู้จองยกเลิก', staff_cancelled: 'เจ้าหน้าที่ยกเลิก', expired: 'เลยวันนัด', no_capacity: 'ไม่มีรถหรือคนขับว่าง',
  not_eligible: 'ไม่ผ่านการตรวจสอบคำขอ', pickup_failed: 'รับผู้ป่วยไม่สำเร็จ', incident: 'เกิดเหตุระหว่างเดินทาง',
}
export const actorRoleText: Record<string, string> = { citizen: 'ผู้ใช้บริการ', dispatcher: 'เจ้าหน้าที่จัดรถ', driver: 'คนขับ', admin: 'ผู้ดูแลระบบ' }
export interface AdminSummary { statuses: { status: string; count: number }[] }
export interface AdminLiveAnalytics {
  total_bookings: number
  statuses: { status: string; count: number }[]
  monthly: { month: string; count: number }[]
  hourly: { hour: number; count: number }[]
  villages: { villageNumber: number; villageName: string; count: number }[]
  mobility: { mobility: string; count: number }[]
  hospitals?: { hospitalName: string; count: number }[]
  active_days?: number
  active_vehicles: number
  total_vehicles: number
}
export function fetchAdminAnalytics() {
  return staffRequest<AdminLiveAnalytics>('/admin/analytics')
}
export const roles = { admin: 'Admin', dispatcher: 'Dispatcher', driver: 'Driver' } as const
export function accountView(account: StaffAccount): AdminAccount { return { ...account, role: roles[account.role] } }
export function adminError(error: unknown) {
  if (error instanceof ApiError) {
    const message = ({ LAST_ACTIVE_ADMIN: 'ต้องเหลือผู้ดูแลระบบที่ใช้งานได้อย่างน้อยหนึ่งบัญชี', LINKED_DRIVER_ROLE: 'บัญชีนี้เชื่อมกับคนขับ ต้องคงบทบาทคนขับไว้', UNFINISHED_DRIVER_WORK: 'คนขับมีงานที่ยังไม่เสร็จ จึงยังระงับบัญชีไม่ได้', USERNAME_IN_USE: 'ชื่อผู้ใช้งานนี้มีอยู่แล้ว', RESOURCE_UNFINISHED_WORK: 'ทรัพยากรนี้มีงานที่ยังไม่เสร็จหรืองานล่วงหน้า จึงเปลี่ยนข้อมูลสำคัญ ปิดใช้งาน หรือลบไม่ได้', RESOURCE_HELD: 'คนขับยังมีสถานะรอยืนยันความพร้อม จึงยังเปลี่ยนบัญชีที่เชื่อมไม่ได้', PLATE_IN_USE: 'ทะเบียนรถนี้มีอยู่แล้ว', ACCOUNT_IN_USE: 'บัญชีนี้เคยใช้งานในระบบแล้ว จึงลบไม่ได้ ให้ระงับบัญชีแทน', ACCOUNT_LINKED_DRIVER: 'บัญชีนี้ผูกกับข้อมูลคนขับ ต้องลบหรือเปลี่ยนบัญชีของคนขับก่อน', OWN_ACCOUNT: 'ไม่สามารถลบบัญชีของตนเองได้', DEPOT_REQUIRED: 'กรุณาตั้งค่าศูนย์รถในหน้าการตั้งค่าระบบก่อน จึงจะเพิ่มรถหรือคนขับได้', RESOURCE_IN_USE: 'รายการนี้เคยใช้ในงานรับส่งแล้ว จึงลบไม่ได้ ให้ปิดสถานะแทน', DRIVER_ALREADY_LINKED: 'บัญชีนี้เชื่อมกับคนขับอื่นแล้ว', ASSIGNMENT_WINDOW_REQUIRED: 'ช่วงเวลานี้ยังจำเป็นสำหรับงานที่ยืนยันแล้ว กรุณาประสานเจ้าหน้าที่จัดรถ', DAILY_RANGE: 'วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่ม และกำหนดได้ไม่เกิน 366 วันต่อครั้ง', DAILY_TIME_ORDER: 'เวลาเลิกงานต้องหลังเวลาเริ่มงานในวันเดียวกัน', INVALID_CONTACT_PHONE: 'กรุณากรอกหมายเลขโทรศัพท์ 9–10 หลักที่ขึ้นต้นด้วย 0 เช่น 053xxxxxx หรือ 08xxxxxxxx' } as Record<string, string>)[error.code ?? '']
    if (message) return message
    if (error.status === 409) return 'ข้อมูลเปลี่ยนหรือมีงานที่ยังไม่เสร็จ กรุณาโหลดข้อมูลล่าสุดและตรวจสอบอีกครั้ง'
    if (error.status === 400 || error.status === 422) return 'ข้อมูลไม่ผ่านเงื่อนไข กรุณาตรวจสอบข้อมูล บัญชี การรองรับ และช่วงเวลา'
    if (error.status === 403) return 'ไม่มีสิทธิ์ดำเนินการนี้'
    if (error.status === 401) return 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง'
  }
  return 'เชื่อมต่อระบบไม่ได้ กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบผลก่อนทำรายการซ้ำ'
}
function tripEvent(event: AdminAudit): AuditEvent {
  const action = event.action === 'CANCEL' && event.endReason === 'expired' ? 'ปิดงานเลยวันนัด' : tripActions[event.action] ?? event.action
  return { id: event.id, category: 'trips', action, at: event.recordedAt, recordId: event.reference ?? 'งานรับส่ง',
    actor: event.actor === 'citizen' ? 'ผู้ใช้บริการ' : event.actor ?? 'ไม่ระบุผู้ดำเนินการ', actorRole: event.actorRole ? actorRoleText[event.actorRole] ?? event.actorRole : undefined,
    trip: { reference: event.reference ?? undefined, from: event.fromStatus ?? undefined, to: event.toStatus ?? undefined, endReason: event.endReason ? tripEndReasonText[event.endReason] ?? event.endReason : undefined },
    after: '' }
}
export function useAdminData() {
  const session = useStaffSession()
  const [data, setData] = useState<{ state: DemoState; summary: AdminSummary; catalog: AdminCatalog; windows: AvailabilityWindow[]; daysOff: DayOff[] } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  const [auditPages, setAuditPages] = useState(1)
  const [auditMore, setAuditMore] = useState(false)
  useEffect(() => {
    let active = true
    const auditRequest = async () => {
      const events: AdminAudit[] = []
      let cursor: string | null = null
      for (let page = 0; page < auditPages; page++) {
        const result: { events: AdminAudit[]; nextCursor?: string | null } = await staffRequest(`/admin/audit${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`)
        events.push(...result.events)
        cursor = result.nextCursor ?? null
        if (!cursor) break
      }
      return { events, more: !!cursor }
    }
    Promise.all([staffRequest<{ accounts: StaffAccount[] }>('/admin/accounts'), staffRequest<AdminCatalog>('/catalog'),
      auditRequest(), staffRequest<AdminSummary>('/admin/summary'), staffRequest<{ windows: AvailabilityWindow[]; daysOff?: DayOff[] }>('/admin/availability')]).then(([accounts, fullCatalog, audit, summary, availability]) => {
      if (!active) return
      // Deleted (hidden) vehicles and drivers stay in the catalog for old trips' names; admin screens leave them out.
      const catalog = { ...fullCatalog, vehicles: fullCatalog.vehicles.filter(vehicle => !vehicle.deleted), drivers: fullCatalog.drivers.filter(driver => !driver.deleted) }
      setAuditMore(audit.more)
      const events: AuditEvent[] = audit.events.map(event => event.entityType === 'booking' ? tripEvent(event) : ({ id: event.id, action: ({ CREATE_STAFF_ACCOUNT: 'เพิ่มบัญชี', UPDATE_STAFF_ACCOUNT: 'แก้ไขบัญชี', CREATE_RESOURCE: 'เพิ่มทรัพยากร', UPDATE_RESOURCE: 'แก้ไขทรัพยากร', CREATE_AVAILABILITY: 'เพิ่มช่วงเวลาปฏิบัติงาน', CREATE_DAILY_AVAILABILITY: 'เพิ่มเวลาทำงานประจำวัน', SET_DAILY_HOURS: 'ตั้งเวลาทำงานประจำวัน', UPDATE_AVAILABILITY: 'ปรับช่วงเวลาปฏิบัติงาน', RETIRE_AVAILABILITY: 'ปิดช่วงเวลาปฏิบัติงาน', SET_DAY_OFF: 'เพิ่มวันหยุดคนขับ', REMOVE_DAY_OFF: 'ยกเลิกวันหยุดคนขับ', DELETE_RESOURCE: 'ลบทรัพยากร', DELETE_STAFF_ACCOUNT: 'ลบบัญชี' } as Record<string, string>)[event.action] ?? event.action, at: event.recordedAt, actor: event.actor === 'citizen' ? 'ผู้ใช้บริการ' : event.actor ?? 'ไม่ระบุผู้ดำเนินการ',
        category: event.entityType === 'staff_account' ? 'accounts' : event.entityType === 'vehicles' ? 'vehicles' : event.entityType === 'drivers' ? 'drivers' : 'settings',
        recordId: event.entityId ?? event.entityType, reason: event.reason,
        before: event.before ? JSON.stringify(event.before, null, 2) : event.entityType === 'staff_account' ? undefined : 'รายละเอียดจำกัดตามสิทธิ์',
        after: event.after ? JSON.stringify(event.after, null, 2) : 'รายละเอียดจำกัดตามสิทธิ์' }))
      setUpdatedAt(Date.now())
      setData({ summary, catalog, windows: availability.windows ?? [], daysOff: availability.daysOff ?? [], state: { version: 1, selectedActor: null, bookings: [], accounts: accounts.accounts.map(accountView),
        vehicles: catalog.vehicles.map(vehicle => ({ id: vehicle.id, label: vehicleLabel(vehicle), active: vehicle.active, vehicleType: vehicle.vehicleType,
          support: vehicle.capabilities.map(code => ({ standard: 'เดินได้', wheelchair: 'รถเข็น', stretcher: 'เปลนอน' } as Record<string, string>)[code] ?? code).join(' / ') })),
        drivers: catalog.drivers.map(driver => ({ id: driver.id, name: driver.name, active: driver.rosterActive ?? driver.active, accountId: driver.accountId, phone: driver.phone })),
        settings: catalog.settings ? { center: catalog.settings.center, parking: { latitude: catalog.settings.latitude, longitude: catalog.settings.longitude },
          serviceArea: `${catalog.villages.length} หมู่บ้านที่เปิดให้บริการ`, opensAt: catalog.settings.opensAt, closesAt: catalog.settings.closesAt } : undefined,
        auditEvents: events } })
    }).catch(error => { if (active) { setData(null); setError(adminError(error)) } }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [session.user?.id, version, auditPages])
  return { data, loading, error, updatedAt, auditMore, loadMoreAudit: () => { setLoading(true); setAuditPages(value => value + 1) }, reload: () => { setLoading(true); setError(''); setVersion(value => value + 1) } }
}
