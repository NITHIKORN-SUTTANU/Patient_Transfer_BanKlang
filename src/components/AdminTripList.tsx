import { useEffect, useState } from 'react'
import { staffRequest } from '../services/staffSession'
import { adminError } from '../services/adminApi'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import { statusLabels } from '../services/dispatcherApi'
import { AdminButton, AdminField } from './AdminForms'
import { ServiceTable } from './ServiceTable'
import { MonthlyReportExport } from './MonthlyReportExport'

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
const monthNames = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม']
const FIRST_YEAR = 2026 // The service started in 2026.
const shiftMonth = (month: string, by: number) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + by, 1)).toISOString().slice(0, 7)
// The totals double as filters; each group is a list of statuses sent to the server.
const groups = [
  { label: 'คำขอทั้งหมด', value: '' }, { label: 'ส่งถึงโรงพยาบาลแล้ว', value: 'COMPLETED' },
  { label: 'ยังไม่จบ', value: 'REQUESTED,APPROVED,SCHEDULED,ASSIGNED,PICKING_UP,PICKED_UP,IN_TRANSIT' }, { label: 'ไม่ได้ไปส่ง', value: 'CANCELLED,REJECTED,ABORTED' },
]
// Shorter badge text where the full label would wrap.
const shortStatus: Record<string, string> = { ABORTED: 'ยุติการเดินทาง', IN_TRANSIT: 'กำลังไปโรงพยาบาล' }
const ended = ['COMPLETED', 'CANCELLED', 'REJECTED', 'ABORTED']
const tone = (status: string) => status === 'COMPLETED' ? 'ready' : status === 'ABORTED' ? 'danger' : status === 'REJECTED' ? 'off' : status === 'CANCELLED' ? 'neutral' : 'account-ok'
const dayText = (iso: string) => `วัน${new Intl.DateTimeFormat('th-TH', { weekday: 'long', timeZone: 'Asia/Bangkok' }).format(new Date(iso)).replace(/^วัน/, '')}ที่ ${dispatchDate(iso)}`
interface TripPage { trips: AdminTrip[]; nextCursor: string | null; counts?: Record<string, number> }

export function AdminTripList({ refreshKey, onOpenOverview }: { refreshKey: number | null; onOpenOverview: () => void }) {
  const [month, setMonth] = useState(thisMonth)
  const [status, setStatus] = useState('')
  // The list belongs to one month/status key; a page fetched for another key is ignored.
  const key = `${month}|${status}`
  const [result, setResult] = useState<{ key: string; trips: AdminTrip[]; cursor: string | null; error: string }>({ key: '', trips: [], cursor: null, error: '' })
  const [totals, setTotals] = useState<{ month: string; counts?: Record<string, number> }>({ month: '' })
  const [loadingMore, setLoadingMore] = useState(false)
  const fetchPage = (cursor?: string) => staffRequest<TripPage>(`/admin/trips?${new URLSearchParams({ month, ...(status ? { status } : {}), ...(cursor ? { cursor } : {}) })}`)
  useEffect(() => {
    let current = true
    fetchPage().then(page => {
      if (!current) return
      setResult({ key, trips: Array.isArray(page?.trips) ? page.trips : [], cursor: page?.nextCursor ?? null, error: '' })
      setTotals({ month, counts: page?.counts })
    }).catch(failure => { if (current) setResult({ key, trips: [], cursor: null, error: adminError(failure) }) })
    return () => { current = false }
  }, [key, refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const loading = result.key !== key || loadingMore
  const trips = result.key === key ? result.trips : []
  const cursor = result.key === key ? result.cursor : null
  const error = result.key === key ? result.error : ''
  const counts = totals.month === month ? totals.counts : undefined
  const total = (value: string) => counts && (value ? value.split(',') : statuses).reduce((sum, name) => sum + (counts[name] ?? 0), 0)
  const matching = total(status)
  const year = Number(month.slice(0, 4)), monthLabel = `${monthNames[Number(month.slice(5)) - 1]} ${year + 543}`
  const lastYear = Math.max(Number(thisMonth().slice(0, 4)) + 1, year)
  const days = trips.reduce<{ day: string; trips: AdminTrip[] }[]>((list, trip) => {
    const day = dayText(trip.appointmentAt)
    if (list.at(-1)?.day === day) list.at(-1)!.trips.push(trip); else list.push({ day, trips: [trip] })
    return list
  }, [])
  async function loadMore() {
    if (!cursor) return
    setLoadingMore(true)
    try { const page = await fetchPage(cursor); setResult(previous => previous.key === key && previous.cursor === cursor ? { ...previous, trips: [...previous.trips, ...(Array.isArray(page?.trips) ? page.trips : [])], cursor: page?.nextCursor ?? null, error: '' } : previous) }
    catch (failure) { setResult(previous => previous.key === key ? { ...previous, error: adminError(failure) } : previous) }
    finally { setLoadingMore(false) }
  }
  return <section className="admin-panel admin-trips" aria-labelledby="admin-trips-heading">
    <div className="admin-trips-heading">
      <h2 id="admin-trips-heading">รายการรับ–ส่ง {monthLabel}</h2>
      <MonthlyReportExport initialMonth={month} />
    </div>
    <div className="admin-trips-month" role="group" aria-label="เลือกเดือนตามวันนัด">
      <button type="button" className="admin-trips-step" aria-label="เดือนก่อนหน้า" disabled={month <= `${FIRST_YEAR}-01`} onClick={() => setMonth(shiftMonth(month, -1))}><span aria-hidden="true">‹</span></button>
      <AdminField label="เดือนนัด"><select value={month.slice(5)} onChange={event => setMonth(`${month.slice(0, 5)}${event.target.value}`)}>{monthNames.map((name, index) => <option key={name} value={String(index + 1).padStart(2, '0')}>{name}</option>)}</select></AdminField>
      <AdminField label="ปี พ.ศ."><select value={year} onChange={event => setMonth(`${event.target.value}${month.slice(4)}`)}>{Array.from({ length: lastYear - FIRST_YEAR + 1 }, (_, index) => FIRST_YEAR + index).map(value => <option key={value} value={value}>{value + 543}</option>)}</select></AdminField>
      <button type="button" className="admin-trips-step" aria-label="เดือนถัดไป" disabled={month >= `${lastYear}-12`} onClick={() => setMonth(shiftMonth(month, 1))}><span aria-hidden="true">›</span></button>
      {month !== thisMonth() && <button type="button" className="admin-text-button" onClick={() => setMonth(thisMonth())}>กลับมาเดือนนี้</button>}
    </div>
    <div className="admin-metrics admin-trips-totals" role="group" aria-label={`ยอดรวม ${monthLabel} กดเพื่อกรอง`}>{groups.map(group => <button type="button" key={group.label} className={`admin-metric-filter ${group.value ? '' : 'is-all'}`} aria-pressed={status === group.value} onClick={() => setStatus(status === group.value ? '' : group.value)}>
      <p>{group.label}</p><strong>{total(group.value) ?? '–'}</strong>
    </button>)}</div>
    <div className="admin-trips-filter">
      <AdminField label="สถานะ"><select value={status} onChange={event => setStatus(event.target.value)}>
        <option value="">ทุกสถานะ</option>
        <optgroup label="รวมหลายสถานะ">{groups.filter(group => group.value.includes(',')).map(group => <option key={group.value} value={group.value}>{group.label}</option>)}</optgroup>
        <optgroup label="เฉพาะสถานะ">{statuses.map(value => <option key={value} value={value}>{statusText(value)}{counts ? ` (${counts[value] ?? 0})` : ''}</option>)}</optgroup>
      </select></AdminField>
      <div className="admin-filter-summary"><p role="status">{loading && !loadingMore ? 'กำลังโหลด…' : error ? '' : `แสดง ${trips.length}${matching === undefined ? '' : ` จาก ${matching}`} รายการ`}</p>{status && <button type="button" className="admin-text-button" onClick={() => setStatus('')}>ล้างตัวกรอง</button>}</div>
    </div>
    {error && <p role="alert" className="admin-error">{error}</p>}
    <ServiceTable label="ตารางรายการรับ–ส่ง" className="admin-trip-table" headings={['เลขอ้างอิง', 'เวลานัด', 'หมู่บ้าน → โรงพยาบาล', 'รถ / คนขับ', 'สถานะ']}>
      {trips.length ? days.flatMap(({ day, trips: rows }) => [
        <tr key={day} className="admin-trip-day"><td colSpan={5}>{day}</td></tr>,
        ...rows.map(trip => <tr key={trip.id}>
          <th scope="row">{trip.reference}</th>
          <td>{dispatchTime(trip.appointmentAt)} น.</td>
          <td>หมู่ {trip.villageNumber} {trip.villageName}<small>→ {trip.hospitalName}</small></td>
          <td>{trip.vehicleName ? <>{trip.vehicleName}{trip.vehiclePlate ? ` (${trip.vehiclePlate})` : ''}<small>{trip.driverName}</small></> : <span className="admin-trip-none">{ended.includes(trip.status) ? 'ไม่ได้จัดรถ' : 'ยังไม่มอบหมาย'}</span>}</td>
          <td><span className={`admin-status-pill ${tone(trip.status)}`}>{shortStatus[trip.status] ?? statusText(trip.status)}</span>{trip.endReason ? <small>{endReasonText[trip.endReason] ?? trip.endReason}</small> : trip.handoverAt ? <small>ส่งถึง {dispatchTime(trip.handoverAt)} น.</small> : null}</td>
        </tr>),
      ]) : <tr><td colSpan={5} className="admin-empty">{loading ? 'กำลังโหลด…' : error ? 'ยังแสดงรายการไม่ได้' : status ? `ไม่มีรายการสถานะนี้ใน${monthLabel} ลองล้างตัวกรอง` : `ไม่มีการรับ–ส่งใน${monthLabel} ลองเลือกเดือนอื่น`}</td></tr>}
    </ServiceTable>
    {cursor && <AdminButton secondary disabled={loading} onClick={() => void loadMore()}>{loading ? 'กำลังโหลด…' : 'แสดงเพิ่ม'}</AdminButton>}
    <div className="admin-history-link-note"><span className="admin-muted">ไม่แสดงชื่อผู้ป่วย เบอร์ติดต่อ จุดรับ หรือหมายเหตุ · กราฟแนวโน้มอยู่ในหน้าภาพรวม</span><AdminButton secondary onClick={onOpenOverview}>ไปหน้าภาพรวมระบบ →</AdminButton></div>
  </section>
}
