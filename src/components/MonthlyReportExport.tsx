import { useState } from 'react'
import { bangkokDate } from '../services/booking'
import { Busy } from './Loading'
import { DateField } from './DatePicker'
import { DispatchButton, DispatchModal } from './DispatcherUI'
import { useReportDownload } from './useReportDownload'

const previousMonth = (month: string) => { const [year, number] = month.split('-').map(Number); return number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, '0')}` }
export function MonthlyReportExport({ initialMonth }: { initialMonth?: string } = {}) {
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState(() => bangkokDate().slice(0, 7))
  const [months, setMonths] = useState<[string, string][]>([])
  const report = useReportDownload<'xlsx'>()
  const busy = !!report.making
  const choose = (value: string) => { setMonth(value); report.reset() }
  const show = () => {
    const current = bangkokDate().slice(0, 7)
    setMonths([['เดือนก่อน', previousMonth(current)], ['เดือนนี้', current]])
    if (initialMonth) setMonth(initialMonth)
    report.reset(); setOpen(true)
  }
  return <><button type="button" className="dispatch-report-link" aria-haspopup="dialog" onClick={show}>ส่งออกรายงานสรุปรายเดือน</button>
    {open && <DispatchModal title="ส่งออกรายงานสรุปรายเดือน" kind="dispatch-report-modal" onClose={() => { if (!report.isPending()) setOpen(false) }} footer={
      <DispatchButton disabled={busy || !month} onClick={() => void report.download('xlsx', '/reports/monthly', { month })}>{busy ? <Busy>กำลังสร้างรายงาน…</Busy> : 'ดาวน์โหลดรายงานรายเดือน (.xlsx)'}</DispatchButton>
    }>
      <div className="dispatch-report-body">
        <DateField kind="month" label="เดือนนัดหมายสำหรับรายงาน" value={month} disabled={busy} onChange={choose} />
        <div className="dispatch-report-days" role="group" aria-label="เลือกเดือนอย่างเร็ว">
          {months.map(([label, value]) => <button key={value} type="button" className={`dispatch-date-chip ${value === month ? 'active' : ''}`} aria-pressed={value === month} disabled={busy} onClick={() => choose(value)}>{label}</button>)}
        </div>
        <ul className="dispatch-report-contents">
          <li><strong>สรุปบริการ</strong> จำนวนคำขอ ผลลัพธ์ และอัตราสำเร็จ</li>
          <li><strong>หมู่บ้าน</strong> ยอดของทุกหมู่บ้าน</li>
          <li><strong>โรงพยาบาลและกองรถ</strong> ยอดตามโรงพยาบาล รถ คนขับ และทิศทาง</li>
        </ul>
        <p className="dispatch-report-privacy">นับทุกคำขอตามเดือนนัดหมาย ไม่มีชื่อผู้ป่วย เบอร์โทร หรือที่อยู่</p>
        {report.error && <p role="alert" className="dispatch-alert">{report.error}</p>}
        {report.done && <p role="status" className="dispatch-report-done">{report.done.rows === 0 ? 'ดาวน์โหลดแล้ว แต่เดือนที่เลือกไม่มีคำขอ' : `ดาวน์โหลดแล้ว${report.done.rows ? ` · ${report.done.rows} คำขอ` : ''}`}</p>}
      </div>
    </DispatchModal>}
  </>
}
