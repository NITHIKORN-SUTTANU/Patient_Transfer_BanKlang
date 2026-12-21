import { useEffect, useState } from 'react'
import { staffRequest } from '../services/staffSession'
import { adminError } from '../services/adminApi'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import { statusLabels } from '../services/dispatcherApi'
import { AdminButton, AdminField } from './AdminForms'
import { ServiceTable } from './ServiceTable'

// Section 3.1 (revised 17 December 2026): one row per trip without patient name, contact,
// pickup address or any free-text note; ended trips show a fixed reason category only.
export interface AdminTrip {
  id: string; reference: string; status: string; appointmentAt: string; startedAt: string | null; handoverAt: string | null
  villageNumber: number; villageName: string; hospitalName: string
  vehicleName: string | null; vehiclePlate: string | null; driverName: string | null; endReason: string | null
}
const statuses = ['REQUESTED', 'APPROVED', 'SCHEDULED', 'ASSIGNED', 'PICKING_UP', 'PICKED_UP', 'IN_TRANSIT', 'COMPLETED', 'CANCELLED', 'REJECTED', 'ABORTED']
const statusText = (status: string) => statusLabels[status] ?? status
const endReasonText: Record<string, string> = {
  requester_cancelled: 'ผู้จองยกเลิก', staff_cancelled: 'เจ้าหน้าที่ยกเลิก',
  no_capacity: 'ไม่มีรถหรือคนขับว่าง', not_eligible: 'ไม่ผ่านการตรวจสอบคำขอ',
  pickup_failed: 'รับผู้ป่วยไม่สำเร็จ', incident: 'เกิดเหตุระหว่างเดินทาง', expired: 'เลยวันนัด',
}
const thisMonth = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7)

export function AdminTripList() {
  const [month, setMonth] = useState(thisMonth)
  const [status, setStatus] = useState('')
  // The list belongs to one month/status key; a page fetched for another key is ignored.
  const key = `${month}|${status}`
  const [result, setResult] = useState<{ key: string; trips: AdminTrip[]; cursor: string | null; error: string }>({ key: '', trips: [], cursor: null, error: '' })
  const [loadingMore, setLoadingMore] = useState(false)
  const fetchPage = (cursor?: string) => staffRequest<{ trips: AdminTrip[]; nextCursor: string | null }>(`/admin/trips?${new URLSearchParams({ month, ...(status ? { status } : {}), ...(cursor ? { cursor } : {}) })}`)
  useEffect(() => {
    if (!month) return
    let current = true
    fetchPage().then(page => { if (current) setResult({ key, trips: Array.isArray(page?.trips) ? page.trips : [], cursor: page?.nextCursor ?? null, error: '' }) })
      .catch(failure => { if (current) setResult({ key, trips: [], cursor: null, error: adminError(failure) }) })
    return () => { current = false }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const loading = result.key !== key || loadingMore
  const trips = result.key === key ? result.trips : []
  const cursor = result.key === key ? result.cursor : null
  const error = result.key === key ? result.error : ''
  async function loadMore() {
    if (!cursor) return
    setLoadingMore(true)
    try { const page = await fetchPage(cursor); setResult(previous => previous.key === key ? { ...previous, trips: [...previous.trips, ...(Array.isArray(page?.trips) ? page.trips : [])], cursor: page?.nextCursor ?? null } : previous) }
    catch (failure) { setResult(previous => ({ ...previous, error: adminError(failure) })) }
    finally { setLoadingMore(false) }
  }
  return <section className="admin-panel" aria-labelledby="admin-trips-heading">
    <h2 id="admin-trips-heading">รายการรับ–ส่ง</h2>
    <p className="admin-muted">ดูว่าเกิดอะไรขึ้นแต่ละเที่ยว ไม่แสดงชื่อผู้ป่วย เบอร์ติดต่อ จุดรับ หรือหมายเหตุ</p>
    <div className="admin-filters">
      <AdminField label="เดือน (ตามวันนัด)"><input type="month" required value={month} onChange={event => setMonth(event.target.value)} /></AdminField>
      <AdminField label="สถานะ"><select value={status} onChange={event => setStatus(event.target.value)}><option value="">ทุกสถานะ</option>{statuses.map(value => <option key={value} value={value}>{statusText(value)}</option>)}</select></AdminField>
    </div>
    {error && <p role="alert" className="admin-error">{error}</p>}
    <ServiceTable label="ตารางรายการรับ–ส่ง" headings={['วันเวลานัด', 'เลขอ้างอิง', 'หมู่บ้าน → โรงพยาบาล', 'รถ / คนขับ', 'สถานะ']}>
      {trips.length ? trips.map(trip => <tr key={trip.id}>
        <td>{dispatchDate(trip.appointmentAt)}<small>{dispatchTime(trip.appointmentAt)} น.</small></td>
        <th scope="row">{trip.reference}</th>
        <td>หมู่ {trip.villageNumber} {trip.villageName}<small>→ {trip.hospitalName}</small></td>
        <td>{trip.vehicleName ? `${trip.vehicleName}${trip.vehiclePlate ? ` (${trip.vehiclePlate})` : ''}` : '—'}<small>{trip.driverName ?? 'ยังไม่มอบหมาย'}</small></td>
        <td>{statusText(trip.status)}{trip.endReason ? <small>{endReasonText[trip.endReason] ?? trip.endReason}</small> : trip.handoverAt ? <small>ส่งถึง {dispatchTime(trip.handoverAt)} น.</small> : null}</td>
      </tr>) : <tr><td colSpan={5} className="admin-empty">{loading ? 'กำลังโหลด…' : 'ไม่มีการรับ–ส่งในเดือนนี้'}</td></tr>}
    </ServiceTable>
    {cursor && <AdminButton secondary disabled={loading} onClick={() => void loadMore()}>{loading ? 'กำลังโหลด…' : 'แสดงเพิ่ม'}</AdminButton>}
  </section>
}
