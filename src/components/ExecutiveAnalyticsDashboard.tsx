import { Loading } from './Loading'
import { useEffect, useMemo, useState } from 'react'
import { useMunicipality, useServiceHours } from '../services/municipality'
import { clockMinutes } from '../domain/appointmentHours'
import { BAN_KLANG_VILLAGES, SUPPORTED_HOSPITALS } from '../data/realisticSeed'
import {
  bangkokClockFromMs,
  bangkokDateFromMs,
  normalizeMobilityCode,
} from '../domain/capacity'
import { fetchAdminAnalytics, type AdminLiveAnalytics } from '../services/adminApi'
import { isDemoModeAllowed, isInteractiveDemoActive } from '../services/interactiveDemo'
import { seedOverlay, useSeedOverlay } from '../services/seedOverlay'
import { staffRequest } from '../services/staffSession'
import { AdminButton } from './AdminForms'

const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']

/** Every hour of the service day, plus any other hour that has appointments (hours may have changed since). */
function hourCounts(entries: { hour: number; count: number }[], opensAt: string, closesAt: string) {
  const counts = new Map<number, number>()
  for (let hour = Math.floor(clockMinutes(opensAt) / 60); hour <= Math.floor(clockMinutes(closesAt) / 60); hour++) counts.set(hour, 0)
  for (const { hour, count } of entries) if (Number.isInteger(hour)) counts.set(hour, (counts.get(hour) ?? 0) + count)
  return [...counts].sort(([a], [b]) => a - b).map(([hour, count]) => ({ hour: `${String(hour).padStart(2, '0')}:00`, count }))
}

function formatThaiMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  if (!y || !m) return ym
  return `${THAI_MONTHS[m - 1] ?? m} ${String((y + 543) % 100).padStart(2, '0')}`
}

export function ExecutiveAnalyticsDashboard({
  summaryStatuses,
  onLoadedSeed,
}: {
  summaryStatuses: { status: string; count: number }[]
  onLoadedSeed?: () => void
}) {
  const overlay = useSeedOverlay()
  const { areaName } = useMunicipality()
  const serviceHours = useServiceHours()
  const demoAllowed = isDemoModeAllowed()
  const demoActive = isInteractiveDemoActive()
  const bookings = overlay.active ? overlay.bookings : []
  const [liveData, setLiveData] = useState<AdminLiveAnalytics | null>(null)
  const [liveChecked, setLiveChecked] = useState(false)

  useEffect(() => {
    if (demoActive || overlay.active) return
    let active = true
    fetchAdminAnalytics()
      .then(result => {
        if (!active) return
        if (result && typeof result.total_bookings === 'number' && Array.isArray(result.monthly)) {
          setLiveData(result)
        } else {
          setLiveData(null)
        }
      })
      .catch(() => {
        if (active) setLiveData(null)
      })
      .finally(() => { if (active) setLiveChecked(true) })
    return () => { active = false }
  }, [demoActive, overlay.active, summaryStatuses])

  const liveAnalytics = !demoActive && !overlay.active ? liveData : null
  const loadingStatistics = !demoActive && !overlay.active && !liveChecked
  const hasChartData = bookings.length > 0 || (liveAnalytics !== null && liveAnalytics.total_bookings > 0)

  const analytics = useMemo(() => {
    const activeBookings = overlay.active ? overlay.bookings : []
    const statusMap = new Map<string, number>()
    for (const row of liveAnalytics?.statuses?.length ? liveAnalytics.statuses : summaryStatuses) {
      statusMap.set(row.status, row.count)
    }

    const totalFromStatuses = Array.from(statusMap.values()).reduce((sum, n) => sum + n, 0)
    const liveTotal = liveAnalytics?.total_bookings ?? 0
    const total = Math.max(totalFromStatuses, activeBookings.length, liveTotal)
    const completed = statusMap.get('COMPLETED') ?? activeBookings.filter(b => (b.apiStatus || b.status) === 'COMPLETED' || b.status === 'completed').length
    const cancelled = statusMap.get('CANCELLED') ?? 0
    const rejected = statusMap.get('REJECTED') ?? 0
    const aborted = statusMap.get('ABORTED') ?? 0
    const cancelledOrRejected = cancelled + rejected + aborted

    // Rates count finished requests only, so open ones do not lower them and the two add up to 100%.
    const finished = completed + cancelledOrRejected
    const completionRate = finished > 0 ? Math.round((completed / finished) * 1000) / 10 : null
    const dropoutRate = finished > 0 ? Math.round((cancelledOrRejected / finished) * 1000) / 10 : null

    // Live PostgreSQL aggregated analytics path when no local demo overlay is active.
    if (activeBookings.length === 0 && liveAnalytics && liveAnalytics.total_bookings > 0) {
      const monthlySeries = (liveAnalytics.monthly ?? [])
        .filter(item => item.month)
        .sort((a, b) => a.month.localeCompare(b.month))
        .slice(-12)
        .map(item => ({ ym: item.month, label: formatThaiMonth(item.month), count: Number(item.count) || 0 }))
      const maxMonth = Math.max(1, ...monthlySeries.map(m => m.count))

      const peakHours = hourCounts((liveAnalytics.hourly ?? []).map(item => ({ hour: Number(item.hour), count: Number(item.count) || 0 })), serviceHours.opensAt, serviceHours.closesAt)
      const maxHour = Math.max(1, ...peakHours.map(h => h.count))
      const topPeakHour = [...peakHours].sort((a, b) => b.count - a.count)[0]

      const earlyCount = peakHours.filter(h => h.hour < '09:00').reduce((s, h) => s + h.count, 0)
      const morningCount = peakHours.filter(h => h.hour >= '09:00' && h.hour < '12:00').reduce((s, h) => s + h.count, 0)
      const afternoonCount = peakHours.filter(h => h.hour >= '12:00').reduce((s, h) => s + h.count, 0)
      const peakWindowsTotal = Math.max(1, earlyCount + morningCount + afternoonCount)
      const peakWindows = [
        { key: 'early', label: `${serviceHours.opensAt}–09:00 น.`, count: earlyCount, pct: Math.round((earlyCount / peakWindowsTotal) * 1000) / 10 },
        { key: 'morning', label: '09:00–12:00 น.', count: morningCount, pct: Math.round((morningCount / peakWindowsTotal) * 1000) / 10 },
        { key: 'afternoon', label: `12:00–${serviceHours.closesAt} น.`, count: afternoonCount, pct: Math.round((afternoonCount / peakWindowsTotal) * 1000) / 10 },
      ]
      const maxPeakWindow = Math.max(1, ...peakWindows.map(w => w.count))

      const liveVillageRows = (liveAnalytics.villages ?? []).length > 0
        ? liveAnalytics.villages.map(v => ({
            id: `village-${String(v.villageNumber).padStart(2, '0')}`,
            number: Number(v.villageNumber),
            name: v.villageName,
            count: Number(v.count) || 0,
            pct: liveTotal > 0 ? Math.round(((Number(v.count) || 0) / liveTotal) * 1000) / 10 : 0,
          }))
        : BAN_KLANG_VILLAGES.map(v => ({ id: v.id, number: v.number, name: v.name, count: 0, pct: 0 }))
      const maxVillage = Math.max(1, ...liveVillageRows.map(v => v.count))

      const mobilityCounts = { standard: 0, wheelchair: 0, stretcher: 0 }
      for (const m of liveAnalytics.mobility ?? []) {
        const code = normalizeMobilityCode(m.mobility)
        mobilityCounts[code] += Number(m.count) || 0
      }
      const totalMob = mobilityCounts.standard + mobilityCounts.wheelchair + mobilityCounts.stretcher
      const mobilityBreakdown = [
        { code: 'standard', label: 'เดินได้', count: mobilityCounts.standard, pct: totalMob ? Math.round((mobilityCounts.standard / totalMob) * 1000) / 10 : 0 },
        { code: 'wheelchair', label: 'รถเข็น', count: mobilityCounts.wheelchair, pct: totalMob ? Math.round((mobilityCounts.wheelchair / totalMob) * 1000) / 10 : 0 },
        { code: 'stretcher', label: 'เปลนอน', count: mobilityCounts.stretcher, pct: totalMob ? Math.round((mobilityCounts.stretcher / totalMob) * 1000) / 10 : 0 },
      ]

      const topHospitals = (liveAnalytics.hospitals ?? []).map(h => ({
        name: h.hospitalName,
        count: Number(h.count) || 0,
        pct: liveTotal > 0 ? Math.round(((Number(h.count) || 0) / liveTotal) * 1000) / 10 : 0,
      }))
      const maxHospital = Math.max(1, ...topHospitals.map(h => h.count))

      const activeDays = Math.max(1, Number(liveAnalytics.active_days) || 1)

      return {
        total,
        completed,
        cancelledOrRejected,
        finished,
        completionRate,
        dropoutRate,
        activeDays,
        dailyAverage: Math.round((liveTotal / activeDays) * 10) / 10,
        monthlySeries,
        maxMonth,
        peakHours,
        maxHour,
        topPeakHour,
        peakWindows,
        maxPeakWindow,
        villages: liveVillageRows,
        maxVillage,
        mobilityBreakdown,
        topHospitals,
        maxHospital,
      }
    }

    // Monthly & daily trends from overlay/demo bookings
    const monthlyMap = new Map<string, number>()
    const daySet = new Set<string>()
    const appointmentHours: { hour: number; count: number }[] = []

    const villageCounts = new Map<string, number>(BAN_KLANG_VILLAGES.map(v => [v.id, 0]))
    const mobilityCounts = { standard: 0, wheelchair: 0, stretcher: 0 }
    const hospitalCounts = new Map<string, number>(SUPPORTED_HOSPITALS.map(h => [h.name, 0]))

    for (const b of activeBookings) {
      const apptMs = Date.parse(b.appointmentAt)
      if (Number.isFinite(apptMs)) {
        const bkkDate = bangkokDateFromMs(apptMs)
        daySet.add(bkkDate)
        const ym = bkkDate.slice(0, 7)
        monthlyMap.set(ym, (monthlyMap.get(ym) ?? 0) + 1)

        const clock = bangkokClockFromMs(apptMs)
        appointmentHours.push({ hour: Number(clock.slice(0, 2)), count: 1 })
      }

      const vId = b.details?.villageId
      if (vId && villageCounts.has(vId)) {
        villageCounts.set(vId, (villageCounts.get(vId) ?? 0) + 1)
      }

      const mob = normalizeMobilityCode(b.details?.assistance)
      mobilityCounts[mob] += 1

      const hospName = b.details?.hospital
      if (hospName) {
        hospitalCounts.set(hospName, (hospitalCounts.get(hospName) ?? 0) + 1)
      }

    }

    const monthlySeries = Array.from(monthlyMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-12)
      .map(([ym, count]) => ({ ym, label: formatThaiMonth(ym), count }))

    const maxMonth = Math.max(1, ...monthlySeries.map(m => m.count))

    const peakHours = hourCounts(appointmentHours, serviceHours.opensAt, serviceHours.closesAt)
    const maxHour = Math.max(1, ...peakHours.map(h => h.count))
    const topPeakHour = [...peakHours].sort((a, b) => b.count - a.count)[0]

    const earlyCount = peakHours.filter(h => h.hour < '09:00').reduce((s, h) => s + h.count, 0)
    const morningCount = peakHours.filter(h => h.hour >= '09:00' && h.hour < '12:00').reduce((s, h) => s + h.count, 0)
    const afternoonCount = peakHours.filter(h => h.hour >= '12:00').reduce((s, h) => s + h.count, 0)
    const peakWindowsTotal = Math.max(1, earlyCount + morningCount + afternoonCount)
    const peakWindows = [
      { key: 'early', label: `${serviceHours.opensAt}–09:00 น.`, count: earlyCount, pct: Math.round((earlyCount / peakWindowsTotal) * 1000) / 10 },
      { key: 'morning', label: '09:00–12:00 น.', count: morningCount, pct: Math.round((morningCount / peakWindowsTotal) * 1000) / 10 },
      { key: 'afternoon', label: `12:00–${serviceHours.closesAt} น.`, count: afternoonCount, pct: Math.round((afternoonCount / peakWindowsTotal) * 1000) / 10 },
    ]
    const maxPeakWindow = Math.max(1, ...peakWindows.map(w => w.count))

    const villages = BAN_KLANG_VILLAGES.map(v => {
      const count = villageCounts.get(v.id) ?? 0
      return {
        id: v.id,
        number: v.number,
        name: v.name,
        count,
        pct: activeBookings.length > 0 ? Math.round((count / activeBookings.length) * 1000) / 10 : 0,
      }
    })
    const maxVillage = Math.max(1, ...villages.map(v => v.count))

    const totalMob = mobilityCounts.standard + mobilityCounts.wheelchair + mobilityCounts.stretcher
    const mobilityBreakdown = [
      { code: 'standard', label: 'เดินได้', count: mobilityCounts.standard, pct: totalMob ? Math.round((mobilityCounts.standard / totalMob) * 1000) / 10 : 0 },
      { code: 'wheelchair', label: 'รถเข็น', count: mobilityCounts.wheelchair, pct: totalMob ? Math.round((mobilityCounts.wheelchair / totalMob) * 1000) / 10 : 0 },
      { code: 'stretcher', label: 'เปลนอน', count: mobilityCounts.stretcher, pct: totalMob ? Math.round((mobilityCounts.stretcher / totalMob) * 1000) / 10 : 0 },
    ]

    const topHospitals = Array.from(hospitalCounts.entries())
      .map(([name, count]) => ({
        name,
        count,
        pct: activeBookings.length > 0 ? Math.round((count / activeBookings.length) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.count - a.count)
    const maxHospital = Math.max(1, ...topHospitals.map(h => h.count))

    return {
      total,
      completed,
      cancelledOrRejected,
      finished,
      completionRate,
      dropoutRate,
      activeDays: daySet.size,
      dailyAverage: daySet.size > 0 ? Math.round((activeBookings.length / daySet.size) * 10) / 10 : 0,
      monthlySeries,
      maxMonth,
      peakHours,
      maxHour,
      topPeakHour,
      peakWindows,
      maxPeakWindow,
      villages,
      maxVillage,
      mobilityBreakdown,
      topHospitals,
      maxHospital,
    }
  }, [liveAnalytics, overlay, serviceHours, summaryStatuses])

  return (
    <section className="admin-panel admin-analytics-panel" aria-labelledby="exec-analytics-title">
      <div className="admin-panel-heading">
        <div>
          <h2 id="exec-analytics-title">สถิติภาพรวมสำหรับผู้บริหาร</h2>
          <p className="admin-muted">
            ไม่ระบุตัวตนผู้ป่วย เพื่อวางแผนกำลังรถ งบประมาณ และการจัดสรรอุปกรณ์ {analytics.villages.length} หมู่บ้าน{areaName}
          </p>
        </div>
        {demoAllowed && !hasChartData && (
          <AdminButton
            onClick={() => {
              const generated = seedOverlay.loadRealisticSeed(320)
              if (isInteractiveDemoActive()) {
                void staffRequest('/admin/seed-import', { bookings: generated, replace: true })
                  .catch(() => undefined)
                  .finally(() => onLoadedSeed?.())
              } else {
                onLoadedSeed?.()
              }
            }}
          >
            โหลดข้อมูลจำลอง 320 รายการเพื่อดูแนวโน้ม
          </AdminButton>
        )}
      </div>

      <div className="admin-analytics-kpis" role="region" aria-label="ตัวชี้วัดหลักการเดินรถ">
        <article className="admin-kpi-card">
          <span>คำขอรับส่งสะสม</span>
          <strong>{analytics.total} รายการ</strong>
          <small>{hasChartData ? `เฉลี่ย ${analytics.dailyAverage} เที่ยว/วัน (${analytics.activeDays} วันให้บริการ)` : 'อ้างอิงจากยอดสรุประบบ'}</small>
        </article>
        <article className="admin-kpi-card success">
          <span>ส่งถึงปลายทางแล้ว</span>
          <strong>{analytics.completionRate === null ? '–' : `${analytics.completionRate}%`}</strong>
          <small>{analytics.completed} จาก {analytics.finished} รายการที่จบแล้ว</small>
        </article>
        <article className="admin-kpi-card warn">
          <span>ไม่ได้ไปส่ง</span>
          <strong>{analytics.dropoutRate === null ? '–' : `${analytics.dropoutRate}%`}</strong>
          <small>ยกเลิก ปฏิเสธ และยุติการเดินทาง {analytics.cancelledOrRejected} รายการ</small>
        </article>
      </div>

      {hasChartData ? (
        <div className="admin-analytics-grid">
          <section className="admin-chart-card" aria-labelledby="chart-monthly-title">
            <h3 id="chart-monthly-title">จำนวนงานรายเดือน (12 เดือนล่าสุด)</h3>
            <ul className="admin-bar-list">
              {analytics.monthlySeries.map(item => (
                <li key={item.ym} className="admin-bar-row">
                  <span className="admin-bar-label">{item.label}</span>
                  <span className="admin-bar-track" aria-hidden="true">
                    <span className="admin-bar-fill primary" style={{ width: `${Math.max(4, Math.round((item.count / analytics.maxMonth) * 100))}%` }} />
                  </span>
                  <span className="admin-bar-val">{item.count}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="admin-chart-card" aria-labelledby="chart-peak-title">
            <h3 id="chart-peak-title">
              ช่วงเวลานัดหมาย{analytics.topPeakHour?.count ? ` · มากที่สุด ${analytics.topPeakHour.hour} น.` : ''}
            </h3>
            <ul className="admin-bar-list compact" aria-label="สรุปตามช่วงเวลาหลัก">
              {analytics.peakWindows.map(win => (
                <li key={win.key} className="admin-bar-row">
                  <span className="admin-bar-label">{win.label}</span>
                  <span className="admin-bar-track" aria-hidden="true">
                    <span className={`admin-bar-fill ${win.count === analytics.maxPeakWindow && win.count > 0 ? 'peak' : 'primary'}`} style={{ width: `${win.count > 0 ? Math.max(4, Math.round((win.count / analytics.maxPeakWindow) * 100)) : 0}%` }} />
                  </span>
                  <span className="admin-bar-val">{win.count} ({win.pct}%)</span>
                </li>
              ))}
            </ul>
            <h4 className="admin-subchart-heading">รายละเอียดรายชั่วโมง</h4>
            <ul className="admin-bar-list compact">
              {analytics.peakHours.map(item => (
                <li key={item.hour} className="admin-bar-row">
                  <span className="admin-bar-label">{item.hour} น.</span>
                  <span className="admin-bar-track" aria-hidden="true">
                    <span
                      className={`admin-bar-fill ${item.count === analytics.topPeakHour?.count && item.count > 0 ? 'peak' : 'primary'}`}
                      style={{ width: `${item.count > 0 ? Math.max(4, Math.round((item.count / analytics.maxHour) * 100)) : 0}%` }}
                    />
                  </span>
                  <span className="admin-bar-val">{item.count}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="admin-chart-card" aria-labelledby="chart-village-title">
            <h3 id="chart-village-title">จำนวนงานตามหมู่บ้าน</h3>
            <ul className="admin-bar-list compact">
              {analytics.villages.map(v => (
                <li key={v.id} className="admin-bar-row">
                  <span className="admin-bar-label">หมู่ {v.number} {v.name}</span>
                  <span className="admin-bar-track" aria-hidden="true">
                    <span className="admin-bar-fill primary" style={{ width: `${v.count > 0 ? Math.max(4, Math.round((v.count / analytics.maxVillage) * 100)) : 0}%` }} />
                  </span>
                  <span className="admin-bar-val">{v.count} ({v.pct}%)</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="admin-chart-card" aria-labelledby="chart-equipment-title">
            <h3 id="chart-equipment-title">ประเภทการเดินทางและโรงพยาบาล</h3>
            <ul className="admin-bar-list">
              {analytics.mobilityBreakdown.map(m => (
                <li key={m.code} className="admin-bar-row">
                  <span className="admin-bar-label">{m.label}</span>
                  <span className="admin-bar-track" aria-hidden="true">
                    <span className="admin-bar-fill primary" style={{ width: `${m.pct > 0 ? Math.max(4, m.pct) : 0}%` }} />
                  </span>
                  <span className="admin-bar-val">{m.count} ({m.pct}%)</span>
                </li>
              ))}
            </ul>
            {analytics.topHospitals.length > 0 && (
              <>
                <h4 className="admin-subchart-heading">โรงพยาบาล</h4>
                <ul className="admin-bar-list compact is-wrapped">
                  {analytics.topHospitals.map(h => (
                    <li key={h.name} className="admin-bar-row">
                      <span className="admin-bar-label" title={h.name}>{h.name}</span>
                      <span className="admin-bar-track" aria-hidden="true">
                        <span className="admin-bar-fill primary" style={{ width: `${h.count > 0 ? Math.max(4, Math.round((h.count / analytics.maxHospital) * 100)) : 0}%` }} />
                      </span>
                      <span className="admin-bar-val">{h.count} ({h.pct}%)</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
      ) : loadingStatistics ? <Loading>กำลังโหลดสถิติ…</Loading> : (
        <p className="admin-muted admin-analytics-hint">
          {demoAllowed
            ? 'ยังไม่มีข้อมูลเชิงลึกรายเที่ยวในชุดข้อมูลจำลอง — กด "โหลดข้อมูลจำลอง 320 รายการเพื่อดูแนวโน้ม" หรือนำเข้า CSV ด้านล่าง เพื่อดูกราฟรายเดือน ชั่วโมงเร่งด่วน และสถิติครบทั้ง 12 หมู่บ้าน'
            : 'ยังไม่มีข้อมูลการเดินรถในระบบสำหรับแสดงกราฟเชิงนโยบาย'}
        </p>
      )}
    </section>
  )
}
