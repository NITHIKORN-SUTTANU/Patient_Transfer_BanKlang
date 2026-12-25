import { useEffect, useState } from 'react'
import type { ResourceStatusKind, ResourceTone } from '../domain/resourceStatus'
import { dispatchTime } from '../services/dispatch'
import { isInteractiveDemoActive } from '../services/interactiveDemo'
import { staffRequest } from '../services/staffSession'
import { Loading } from './Loading'
import { ServiceTable } from './ServiceTable'

const REFRESH_MS = 25_000
interface Status { kind: ResourceStatusKind; tone: ResourceTone; label: string }
interface Today {
  asOf: string
  vehicles: { id: string; name: string; status: Status; driverId: string | null; driverName: string | null }[]
  drivers: { id: string; name: string; status: Status; vehicleName: string | null }[]
}
// Problems first, then work on the road; free, finished and off stay in the totals.
const listed: ResourceStatusKind[] = ['incident', 'late', 'working', 'check', 'later']
const groups: { label: string; kinds: ResourceStatusKind[]; tone: ResourceTone; always?: boolean }[] = [
  { label: 'มีเหตุขัดข้อง', kinds: ['incident'], tone: 'incident' },
  { label: 'เลยเวลาออกรถ', kinds: ['late'], tone: 'busy' },
  { label: 'กำลังวิ่งงาน', kinds: ['working'], tone: 'busy', always: true },
  { label: 'รอยืนยันความพร้อม', kinds: ['check'], tone: 'check' },
  { label: 'มีงานต่อ', kinds: ['later'], tone: 'free' },
  { label: 'ว่าง', kinds: ['free', 'done'], tone: 'free', always: true },
  { label: 'หยุด / ลา', kinds: ['dayoff'], tone: 'inactive' },
  { label: 'ปิดใช้งาน', kinds: ['inactive'], tone: 'inactive' },
]
function Totals({ title, unit, rows }: { title: string; unit: string; rows: { status: Status }[] }) {
  return <div className="admin-today-totals"><h3>{title} <span>{rows.length} {unit}</span></h3>
    <ul>{groups.map(group => ({ ...group, count: rows.filter(row => group.kinds.includes(row.status.kind)).length })).filter(group => group.count || group.always)
      .map(group => <li key={group.label} className={`admin-today-chip ${group.count ? group.tone : 'inactive'}`}>{group.label} <strong>{group.count}</strong></li>)}</ul>
  </div>
}

/** FR-071: view-only status of today's vehicles and drivers, from the milestones drivers record (not GPS). */
export function AdminTodayStatus({ refreshKey }: { refreshKey: number | null }) {
  const demo = isInteractiveDemoActive()
  const [today, setToday] = useState<Today | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (demo) return
    let active = true, running = false
    const load = async () => {
      if (running || document.visibilityState !== 'visible') return
      running = true
      try {
        const result = await staffRequest<Today>('/admin/today')
        if (!Array.isArray(result?.vehicles) || !Array.isArray(result.drivers)) throw new Error('Unexpected status response')
        if (active) { setToday(result); setFailed(false) }
      } catch { if (active) setFailed(true) }
      finally { running = false }
    }
    const refresh = () => void load()
    refresh()
    const timer = window.setInterval(refresh, REFRESH_MS)
    document.addEventListener('visibilitychange', refresh); window.addEventListener('online', refresh)
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); window.removeEventListener('online', refresh) }
  }, [demo, refreshKey])
  if (demo) return null
  const cars = (today?.vehicles ?? []).filter(vehicle => listed.includes(vehicle.status.kind))
    .map(vehicle => ({ id: vehicle.id, vehicle: vehicle.name, driver: vehicle.driverName, status: vehicle.status }))
  const shown = new Set((today?.vehicles ?? []).filter(vehicle => listed.includes(vehicle.status.kind)).map(vehicle => vehicle.driverId))
  // A driver who needs attention without a listed vehicle still gets a row.
  const alone = (today?.drivers ?? []).filter(driver => listed.includes(driver.status.kind) && !shown.has(driver.id))
    .map(driver => ({ id: driver.id, vehicle: driver.vehicleName, driver: driver.name, status: driver.status }))
  const rows = [...cars, ...alone].sort((a, b) => listed.indexOf(a.status.kind) - listed.indexOf(b.status.kind))
  return <section className="admin-panel admin-today" aria-labelledby="admin-today-title">
    <div className="admin-today-heading"><h2 id="admin-today-title">รถและคนขับวันนี้</h2>{today && <p className="admin-muted">ข้อมูล ณ {dispatchTime(today.asOf)} น.</p>}</div>
    {failed && <p role="status" className="admin-today-failed">{today ? 'อัปเดตสถานะล่าสุดไม่ได้ ข้อมูลด้านล่างอาจไม่เป็นปัจจุบัน' : 'โหลดสถานะรถและคนขับไม่ได้'} ระบบจะลองใหม่ให้เอง</p>}
    {!today && !failed && <Loading>กำลังโหลดสถานะรถและคนขับ…</Loading>}
    {today && <>
      <Totals title="รถ" unit="คัน" rows={today.vehicles} />
      <Totals title="คนขับ" unit="คน" rows={today.drivers} />
      {rows.length ? <ServiceTable headings={['รถ', 'คนขับ', 'สถานะ']} label="รถและคนขับที่มีงานหรือต้องตรวจสอบ">
        {rows.map(row => <tr key={row.id}><td>{row.vehicle ?? '—'}</td><td>{row.driver ?? '—'}</td><td><span className={`admin-today-chip ${row.status.tone}`}>{row.status.label}</span></td></tr>)}
      </ServiceTable> : <p className="admin-muted">ขณะนี้ไม่มีรถที่กำลังวิ่งงานหรือมีงานต่อ</p>}
      <p className="admin-muted admin-today-note">สถานะมาจากการกดบันทึกของคนขับ ไม่ใช่ตำแหน่ง GPS เวลาเป็นเวลาตามแผน หากมีเหตุขัดข้องให้ติดต่อเจ้าหน้าที่จัดรถ</p>
    </>}
  </section>
}
