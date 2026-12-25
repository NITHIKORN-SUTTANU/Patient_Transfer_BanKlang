import { useState } from 'react'
import { bangkokDate } from '../services/booking'
import { Busy } from './Loading'
import { DateField } from './DatePicker'
import { DispatchButton, DispatchModal } from './DispatcherUI'
import { useReportDownload } from './useReportDownload'

const DAY = 86_400_000
export function DailyManifestExport() {
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState(() => bangkokDate())
  const [days, setDays] = useState<[string, string][]>([])
  const report = useReportDownload<'xlsx' | 'pdf'>()
  const busy = !!report.making
  const choose = (value: string) => { setDate(value); report.reset() }
  const show = () => {
    const now = Date.now()
    setDays([['เมื่อวาน', bangkokDate(now - DAY)], ['วันนี้', bangkokDate(now)], ['พรุ่งนี้', bangkokDate(now + DAY)]])
    setDate(bangkokDate(now)); report.reset(); setOpen(true)
  }
  return <><button type="button" className="dispatch-report-link" aria-haspopup="dialog" onClick={show}>ส่งออกใบงานรายวัน</button>
    {open && <DispatchModal title="ส่งออกใบงานรายวัน" kind="dispatch-report-modal" onClose={() => { if (!report.isPending()) setOpen(false) }} footer={<>
      <DispatchButton disabled={busy || !date} onClick={() => void report.download('pdf', '/reports/daily', { date, format: 'pdf' })}>{report.making === 'pdf' ? <Busy>กำลังสร้างไฟล์ PDF…</Busy> : 'ดาวน์โหลด PDF สำหรับพิมพ์'}</DispatchButton>
      <DispatchButton secondary disabled={busy || !date} onClick={() => void report.download('xlsx', '/reports/daily', { date, format: 'xlsx' })}>{report.making === 'xlsx' ? <Busy>กำลังสร้างไฟล์ Excel…</Busy> : 'ดาวน์โหลด Excel (.xlsx)'}</DispatchButton>
    </>}>
      <div className="dispatch-report-body">
        <DateField label="วันนัดหมายสำหรับส่งออก" value={date} disabled={busy} onChange={choose} />
        <div className="dispatch-report-days" role="group" aria-label="เลือกวันอย่างเร็ว">
          {days.map(([label, day]) => <button key={day} type="button" className={`dispatch-date-chip ${day === date ? 'active' : ''}`} aria-pressed={day === date} disabled={busy} onClick={() => choose(day)}>{label}</button>)}
        </div>
        <ul className="dispatch-report-contents">
          <li><strong>PDF</strong> ตารางงานแยกตามรถและคนขับ เรียงตามเวลาออกรถ</li>
          <li><strong>Excel</strong> ตารางเดียวกันสำหรับกรองและค้นหา พร้อมแผ่นข้อมูลทุกช่อง</li>
          <li>เฉพาะงานที่จัดรถแล้ว รวมงานที่จบ ยกเลิก และยุติ</li>
        </ul>
        <p className="dispatch-report-privacy">ไฟล์มีชื่อ เบอร์โทร และที่อยู่ผู้ป่วย กรุณาเก็บรักษาตามระเบียบเทศบาล</p>
        {report.error && <p role="alert" className="dispatch-alert">{report.error}</p>}
        {report.done && <p role="status" className="dispatch-report-done">{report.done.rows === 0 ? 'ดาวน์โหลดแล้ว แต่วันที่เลือกไม่มีงานที่จัดรถ ไฟล์จึงไม่มีรายการ' : `ดาวน์โหลดแล้ว${report.done.rows ? ` · ${report.done.rows} งาน` : ''}`}</p>}
      </div>
    </DispatchModal>}
  </>
}
