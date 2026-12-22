import { MunicipalLogo } from '../components/MunicipalLogo'
import { DEFAULT_SERVICE_HOURS } from '../domain/appointmentHours'
import { ResponsiveNavigation } from '../components/ResponsiveNavigation'
import { StaffSidebarProfile } from '../components/StaffSidebarProfile'
import { accountRoleLabels } from '../data/actors'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { AdminButton, AdminField } from '../components/AdminForms'
import { AdminAccountForm } from '../components/AdminAccountForm'
import { AdminResourceForm } from '../components/AdminResourceForm'
import { Toast } from '../components/Toast'
import { AdminServiceSettings, VillagePointAlert } from '../components/AdminServiceSettings'
import { NotificationAlert, NotificationFailures } from '../components/NotificationFailures'
import { MonthlyReportExport } from '../components/MonthlyReportExport'
import { AdminAvailability } from '../components/AdminAvailability'
import { AdminSeedDataUtility } from '../components/AdminSeedDataUtility'
import { ExecutiveAnalyticsDashboard } from '../components/ExecutiveAnalyticsDashboard'
import { PaginationControls } from '../components/PaginationControls'
import type { AdminEditor } from '../components/AdminForms'
import { BookingModal } from '../components/BookingUI'
import { useAdminData } from '../services/adminApi'
import { statusLabels } from '../services/dispatcherApi'
import { isInteractiveDemoActive } from '../services/interactiveDemo'
import type { DemoState, AdminAccount } from '../data/seed'
import { dispatchDate, dispatchTime } from '../services/dispatch'
import { formatPhone } from '../services/booking'
import { driverAvailable } from '../services/resources'
import { ServiceTable } from '../components/ServiceTable'
import { AdminTripList } from '../components/AdminTripList'
import { ServiceSymbol } from '../components/ServiceSymbol'
import type { ServiceSymbolKind } from '../components/ServiceSymbol'
import '../booking.css'
import '../admin.css'
import { RefreshIconButton } from '../components/RefreshIconButton'

const navigation = [['', 'ภาพรวม'], ['accounts', 'ผู้ใช้งานและสิทธิ์'], ['vehicles', 'รถรับส่ง'], ['drivers', 'คนขับ'], ['history', 'ประวัติการรับ–ส่ง'], ['settings', 'การตั้งค่าระบบ'], ['audit', 'บันทึกกิจกรรม']]
const headers: Record<string, [string, string]> = {
  dashboard: ['ภาพรวมระบบ', 'ดูข้อมูลภาพรวมและเลือกหมวดงาน'], accounts: ['บัญชีผู้ใช้งานและสิทธิ์', 'เพิ่มบัญชี แก้ไขข้อมูล และกำหนดสิทธิ์'], vehicles: ['รถรับส่ง', 'จัดการข้อมูลและสถานะรถรับส่ง'], drivers: ['จัดการคนขับรถ', 'จัดการรายชื่อและสถานะคนขับ'], history: ['ประวัติการรับ–ส่งผู้ป่วย', 'ดูยอดรวมและรายการรับ–ส่งย้อนหลังตามเดือนและสถานะ'], settings: ['การตั้งค่าระบบ', 'จัดการข้อมูลพื้นที่และเวลาทำการ'], audit: ['บันทึกกิจกรรม', 'ตรวจสอบการเปลี่ยนแปลงข้อมูลและการดำเนินการของเจ้าหน้าที่'],
}
function Metrics({ values, icons = [], selected, onSelect }: { values: [string, ReactNode, string?][]; icons?: ServiceSymbolKind[]; selected?: string; onSelect?: (filter: string) => void }) {
  // When a card carries a filter value it doubles as a status filter (tap again or "ทั้งหมด" to clear).
  return <div className="admin-metrics" role={onSelect ? 'group' : undefined} aria-label={onSelect ? 'ตัวกรองด่วน' : undefined}>{values.map(([label, value, filter], index) => {
    const content = <><p className={icons[index] ? 'admin-metric-label' : undefined}>{icons[index] && <span className="admin-dashboard-icon" aria-hidden="true"><ServiceSymbol kind={icons[index]} /></span>}{label}</p><strong>{value}</strong></>
    return onSelect && filter !== undefined
      ? <button type="button" key={label} className={`admin-metric-filter ${filter ? '' : 'is-all'}`} aria-pressed={selected === filter} onClick={() => onSelect(selected === filter ? '' : filter)}>{content}</button>
      : <article key={label}>{content}</article>
  })}</div>
}
function Table({ headings, children, empty, className = '' }: { headings: string[]; children: ReactNode; empty?: boolean; className?: string }) {
  return <ServiceTable headings={headings} className={className}>{empty ? <tr><td colSpan={headings.length} className="admin-empty">ไม่พบข้อมูลที่ตรงกับเงื่อนไข</td></tr> : children}</ServiceTable>
}
function Badge({ active, yes = 'ใช้งานอยู่', no = 'ระงับการใช้งาน' }: { active: boolean; yes?: string; no?: string }) { return <span className={`admin-badge ${active ? '' : 'inactive'}`}>{active ? yes : no}</span> }
export function AdminPage() {
  const remote = useAdminData()
  const state: DemoState = remote.data?.state ?? { version: 1, selectedActor: null, bookings: [], vehicles: [], drivers: [] }
  const { pathname, hash } = useLocation()
  const navigate = useNavigate()
  const screen = pathname.replace(/\/$/, '').split('/')[2] || 'dashboard'
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [role, setRole] = useState('')
  const [category, setCategory] = useState('')
  const [editor, setEditor] = useState<AdminEditor | null>(null)
  const [windowEditor, setWindowEditor] = useState<{id: string} | null>(null)
  const [auditId, setAuditId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const filterKey = `${pathname}|${search}|${status}|${role}|${category}`
  const [pageState, setPageState] = useState({ key: filterKey, page: 1 })
  const tablePage = pageState.key === filterKey ? pageState.page : 1
  const setTablePage = (nextPage: number) => setPageState({ key: filterKey, page: nextPage })
  const main = useRef<HTMLElement>(null)
  useEffect(() => { window.scrollTo(0, 0); main.current?.querySelector('h1')?.focus() }, [pathname])
  const accounts = state.accounts || []
  const events = state.auditEvents || []
  const matches = (...values: (string | undefined)[]) => values.join(' ').toLowerCase().includes(search.trim().toLowerCase())
  const statusMatch = (active: boolean) => !status || String(active) === status
  const accountRows = accounts.filter(a => matches(a.id, a.name, a.username) && statusMatch(a.active) && (!role || role === a.role))
  const vehicleRows = state.vehicles.filter(v => matches(v.id, v.label, v.vehicleType, v.support) && statusMatch(v.active))
  const driverRows = state.drivers.filter(d => matches(d.id, d.name, d.phone) && statusMatch(driverAvailable(state, d)))
  const auditRows = events.filter(e => matches(e.recordId, e.action, e.actor, e.actorRole, e.reason, e.trip?.endReason) && (!category || category === e.category))
  const tripChange = (trip: NonNullable<(typeof events)[number]['trip']>) => [trip.from && trip.to && trip.from !== trip.to ? `${statusLabels[trip.from] ?? trip.from} → ${statusLabels[trip.to] ?? trip.to}` : '', trip.endReason ?? ''].filter(Boolean).join(' · ')
  const ADMIN_PAGE_SIZE = 50
  const pagedAccountRows = accountRows.slice((tablePage - 1) * ADMIN_PAGE_SIZE, tablePage * ADMIN_PAGE_SIZE)
  const summaryStatuses = remote.data?.summary.statuses ?? []
  const selectedEvent = events.find(e => e.id === auditId)
  const latestEvent = events.reduce<(typeof events)[number] | undefined>((latest, event) => !latest || Date.parse(event.at) > Date.parse(latest.at) ? event : latest, undefined)
  function openEditor(value: AdminEditor) {
    if (value.category === 'settings') { setNotice('ข้อมูลส่วนนี้อ่านได้เท่านั้น การแก้ไขจะเชื่อมต่อในขั้นถัดไป'); return }
    setNotice(''); setEditor(value)
  }
  function go(path: string) { setSearch(''); setStatus(''); setRole(''); setNotice(''); setEditor(null); setWindowEditor(null); setAuditId(null); navigate(`/admin${path ? `/${path}` : ''}`) }
  function saved() { setEditor(null); setWindowEditor(null); setNotice('บันทึกข้อมูลและกิจกรรมแล้ว'); remote.reload() }
  const windowResource = windowEditor ? remote.data?.catalog.drivers.find(resource => resource.id === windowEditor.id) : undefined
  const editorId = editor?.previous && 'id' in editor.previous ? editor.previous.id : undefined
  const editingResource = editor?.category === 'vehicles' || editor?.category === 'drivers' ? remote.data?.catalog[editor.category].find(resource => resource.id === editorId) : undefined
  const filtersActive = !!(search.trim() || status || role)
  function filterSummary(shown: number, total: number) {
    return <div className="admin-filter-summary"><p role="status">แสดง {shown} จาก {total} รายการ</p>{filtersActive && <button type="button" className="admin-text-button" onClick={() => { setSearch(''); setStatus(''); setRole('') }}>ล้างตัวกรอง</button>}</div>
  }
  function searchFilter() { return <div className="admin-filters"><AdminField label="ค้นหา"><input type="search" placeholder={screen === 'accounts' ? 'ชื่อหรือชื่อผู้ใช้งาน' : screen === 'vehicles' ? 'ชื่อรถ ทะเบียน หรือประเภท' : 'ชื่อหรือเบอร์ติดต่อ'} value={search} onChange={e => setSearch(e.target.value)} /></AdminField><AdminField label="สถานะ"><select value={status} onChange={e => setStatus(e.target.value)}><option value="">ทุกสถานะ</option><option value="true">ใช้งานอยู่ / พร้อมใช้งาน</option><option value="false">ระงับ / ไม่พร้อมใช้งาน</option></select></AdminField>{screen === 'accounts' && <AdminField label="บทบาท"><select value={role} onChange={e => setRole(e.target.value)}><option value="">ทุกบทบาท</option>{(['Dispatcher', 'Driver', 'Admin'] as const).map(r => <option key={r} value={r}>{accountRoleLabels[r]}</option>)}</select></AdminField>}</div> }
  if (!headers[screen]) return <Navigate to="/admin" replace />
  return <div className={`admin-shell admin-screen-${screen} ${sidebarCollapsed ? 'admin-sidebar-collapsed' : ''}`}><a className="skip-link" href="#admin-main">ข้ามไปยังเนื้อหา</a>
    <aside id="admin-sidebar" className="dispatch-sidebar admin-sidebar"><div className="dispatch-sidebar-tools"><MunicipalLogo /></div><div className="admin-brand"><strong>ระบบรับส่งผู้ป่วย</strong><p>ผู้ดูแลระบบ</p></div><ResponsiveNavigation footer={<StaffSidebarProfile />} id="admin-navigation" label="เมนูผู้ดูแลระบบ">{navigation.map(([path, label]) => <Link key={path} aria-label={label} title={label} aria-current={(path || 'dashboard') === screen ? 'page' : undefined} to={`/admin${path ? `/${path}` : ''}`} className={(path || 'dashboard') === screen ? 'active' : ''} onClick={e => { e.preventDefault(); go(path) }}><ServiceSymbol kind={path === 'accounts' ? 'people' : path === 'vehicles' ? 'vehicle' : path === 'drivers' ? 'person' : path === 'history' ? 'history' : path === 'settings' ? 'settings' : path === 'audit' ? 'shield' : 'home'} /><span>{label}</span></Link>)}</ResponsiveNavigation><button type="button" className="dispatch-sidebar-toggle" aria-label={sidebarCollapsed ? 'ขยายเมนูด้านข้าง' : 'ย่อเมนูด้านข้าง'} title={sidebarCollapsed ? 'ขยายเมนูด้านข้าง' : 'ย่อเมนูด้านข้าง'} aria-expanded={!sidebarCollapsed} aria-controls="admin-sidebar" onClick={() => setSidebarCollapsed(value => !value)}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d={sidebarCollapsed ? 'm5 6 6 6-6 6m8-12 6 6-6 6' : 'm11 6-6 6 6 6m8-12-6 6 6 6'} /></svg></button>
      <StaffSidebarProfile />
    </aside>
    <main tabIndex={-1} id="admin-main" ref={main}><header className="admin-heading"><div className="admin-heading-copy"><h1 tabIndex={-1}>{headers[screen][0]}</h1><p>{headers[screen][1]}</p></div><div className="admin-heading-actions">{remote.updatedAt && <p className="admin-updated-at"><i aria-hidden="true" />อัปเดตล่าสุด {dispatchTime(new Date(remote.updatedAt).toISOString())} น.</p>}<RefreshIconButton disabled={remote.loading} busy={remote.loading} onClick={remote.reload} /></div></header>
      {screen === 'history' && <MonthlyReportExport />}
      {remote.loading && <p role="status">กำลังโหลดข้อมูล…</p>}{remote.error && <p role="alert" className="admin-error">{remote.error}</p>}
      <Toast message={notice} onClose={() => setNotice('')} />
      
      <div hidden={!remote.data || remote.loading}>
      {screen === 'dashboard' && <>
        <VillagePointAlert onOpen={() => navigate('/admin/settings#villages')} />
        <NotificationAlert onOpen={() => navigate('/admin/settings#line-delivery')} />
        <section className="admin-shortcuts" aria-label="งานดูแลระบบ">{([
          ['accounts', 'people', 'ผู้ใช้งานและสิทธิ์', accounts.length, 'บัญชี', accounts.some(a => !a.active) ? `ระงับ ${accounts.filter(a => !a.active).length} บัญชี` : 'ทุกบัญชีใช้งานได้', accounts.some(a => !a.active), 'จัดการผู้ใช้งาน'],
          ['vehicles', 'vehicle', 'รถรับส่ง', state.vehicles.length, 'คัน', `เปิดใช้งาน ${state.vehicles.filter(v => v.active).length} คัน`, state.vehicles.some(v => !v.active), 'จัดการรถ'],
          ['drivers', 'person', 'คนขับ', state.drivers.length, 'คน', `พร้อมปฏิบัติงาน ${state.drivers.filter(d => driverAvailable(state, d)).length} คน`, state.drivers.some(d => !driverAvailable(state, d)), 'จัดการคนขับ'],
          ['settings', 'settings', 'การตั้งค่าระบบ', remote.data?.catalog.villages?.length ?? null, 'หมู่บ้าน', state.settings ? `ศูนย์รถ 1 จุด · นัดได้ ${(state.settings.opensAt || DEFAULT_SERVICE_HOURS.opensAt).slice(0, 5)}–${(state.settings.closesAt || '16:00').slice(0, 5)} น.` : 'ยังไม่ได้ตั้งค่าศูนย์รถ', !state.settings, 'ดูการตั้งค่า'],
          ['audit', 'history', 'บันทึกกิจกรรม', remote.auditMore ? `${events.length}+` : events.length, 'กิจกรรม', latestEvent ? `ล่าสุด ${dispatchDate(latestEvent.at)} ${dispatchTime(latestEvent.at)} น.` : 'ยังไม่มีกิจกรรม', false, 'ดูบันทึกกิจกรรม'],
        ] as [string, ServiceSymbolKind, string, number | string | null, string, string, boolean, string][]).map(([path, icon, label, count, unit, detail, attention, action]) => <article key={path} className="admin-shortcut">
          <h2><span className="admin-dashboard-icon" aria-hidden="true"><ServiceSymbol kind={icon} /></span>{label}</h2>
          {count !== null && <p className="admin-shortcut-count"><strong>{count}</strong> {unit}</p>}
          <p className={`admin-shortcut-detail ${attention ? 'attention' : ''}`}>{detail}</p>
          <AdminButton secondary onClick={() => go(path)}>{action} <span aria-hidden="true">→</span></AdminButton>
        </article>)}</section>
        <ExecutiveAnalyticsDashboard summaryStatuses={summaryStatuses} onLoadedSeed={remote.reload} />
        {isInteractiveDemoActive() && <AdminSeedDataUtility onChanged={remote.reload} />}
      </>}
      {screen === 'accounts' && <><Metrics selected={status} onSelect={setStatus} values={[[ 'บัญชีทั้งหมด', accounts.length, ''], ['ใช้งานอยู่', accounts.filter(a => a.active).length, 'true'], ['ระงับการใช้งาน', accounts.filter(a => !a.active).length, 'false']]} /><section className="admin-panel"><div className="admin-panel-heading"><div><h2>รายชื่อผู้ใช้งาน</h2><p className="admin-muted">ค้นหาบัญชี เลือกดูสิทธิ์ และจัดการสถานะ</p></div><AdminButton onClick={() => openEditor({ category: 'accounts' })}>+ เพิ่มบัญชี</AdminButton></div>{searchFilter()}{filterSummary(accountRows.length, accounts.length)}<Table className="admin-accounts-table" headings={['ชื่อ', 'บทบาท', 'สถานะ', 'การดำเนินการ']} empty={!accountRows.length}>{pagedAccountRows.map(a => <tr key={a.id}><th scope="row">{a.name}<small>{a.username}</small></th><td>{accountRoleLabels[a.role]}</td><td><Badge active={a.active} /></td><td><div className="admin-row-actions"><AdminButton secondary onClick={() => openEditor({ category: 'accounts', previous: a })}>จัดการบัญชี</AdminButton></div></td></tr>)}</Table><PaginationControls totalItems={accountRows.length} pageSize={ADMIN_PAGE_SIZE} page={tablePage} onPageChange={setTablePage} label="แบ่งหน้าตารางผู้ใช้งาน" /></section></>}
      {(screen === 'vehicles' || screen === 'drivers') && <>
        {screen === 'vehicles' && <Metrics selected={status} onSelect={setStatus} values={[[ 'รถทั้งหมด', state.vehicles.length, ''], ['เปิดใช้งาน', state.vehicles.filter(v => v.active).length, 'true'], ['ปิดใช้งาน', state.vehicles.filter(v => !v.active).length, 'false']]} />}
        {screen === 'drivers' && <Metrics selected={status} onSelect={setStatus} values={[[ 'คนขับทั้งหมด', state.drivers.length, ''], ['พร้อมปฏิบัติงาน', state.drivers.filter(d => driverAvailable(state, d)).length, 'true'], ['ปิดรับงาน / ไม่พร้อม', state.drivers.filter(d => !driverAvailable(state, d)).length, 'false']]} />}
        <section className="admin-panel"><div className="admin-panel-heading"><div><h2>{screen === 'vehicles' ? 'รายการรถรับส่ง' : 'รายชื่อคนขับ'}</h2><p className="admin-muted">จัดการข้อมูลและสถานะการใช้งาน</p></div><AdminButton onClick={() => openEditor({ category: screen })}>{screen === 'vehicles' ? '+ เพิ่มรถ' : '+ เพิ่มคนขับ'}</AdminButton></div>{searchFilter()}{screen === 'vehicles' ? filterSummary(vehicleRows.length, state.vehicles.length) : filterSummary(driverRows.length, state.drivers.length)}
          {screen === 'vehicles' ? <Table headings={['ชื่อ', 'ประเภท / รองรับ', 'สถานะ', 'การดำเนินการ']} empty={!vehicleRows.length}>{vehicleRows.map(v => <tr key={v.id}><th scope="row">{v.label}</th><td>{v.vehicleType || 'ไม่ได้ระบุ'}<small>{v.support}</small></td><td><Badge active={v.active} yes="เปิดใช้งาน" no="ปิดใช้งาน" /></td><td><AdminButton secondary onClick={() => openEditor({ category: 'vehicles', previous: v })}>จัดการรถ</AdminButton></td></tr>)}</Table> : <Table headings={['ชื่อคนขับ', 'สถานะบัญชี', 'สถานะเปิดใช้งาน', 'การดำเนินการ']} empty={!driverRows.length}>{driverRows.map(d => <tr key={d.id}><th scope="row">{d.name}{d.phone && <small>{formatPhone(d.phone)}</small>}</th><td>{d.accountId ? <Badge active={!!accounts.find(a => a.id === d.accountId && a.role === 'Driver')?.active} /> : 'บัญชีเดิม (ยังไม่เชื่อม)'}</td><td><Badge active={driverAvailable(state, d)} yes="เปิดใช้งาน" no="ไม่พร้อมใช้งาน" /></td><td><AdminButton secondary onClick={() => openEditor({ category: 'drivers', previous: d })}>จัดการคนขับ</AdminButton></td></tr>)}</Table>}
          <p className="admin-muted admin-footnote">ตรวจสอบตารางรถและคนขับก่อนมอบหมายงาน</p>
        </section>
      </>}
      {screen === 'history' && <><Metrics values={[[ 'งานรับ–ส่งทั้งหมด', summaryStatuses.reduce((sum, row) => sum + row.count, 0)], ['เสร็จสิ้น', summaryStatuses.find(row => row.status === 'COMPLETED')?.count ?? 0], ['ยุติการเดินทาง', summaryStatuses.find(row => row.status === 'ABORTED')?.count ?? 0]]} /><section className="admin-panel"><h2>ประวัติการเดินรถแบบสรุป</h2><p className="admin-muted">ยอดรวมตามสถานะ รายละเอียดแต่ละเที่ยวอยู่ในรายการด้านล่าง</p><Table className="admin-status-table" headings={['สถานะ', 'จำนวน']} empty={!summaryStatuses.length}>{summaryStatuses.map(row => <tr key={row.status}><th scope="row">{statusLabels[row.status] ?? row.status}</th><td>{row.count}</td></tr>)}</Table><div className="admin-history-link-note"><span className="admin-muted">ดูกราฟแนวโน้มรายเดือน ช่วงเวลานัด หมู่บ้าน และโรงพยาบาล</span><AdminButton secondary onClick={() => go('')}>ไปหน้าภาพรวมระบบ →</AdminButton></div></section><AdminTripList /></>}
      {screen === 'settings' && <><Metrics values={[[ 'จองล่วงหน้า', '48 ชม.'], ['ถึงโรงพยาบาลก่อนนัด', '20 นาที'], ['ศูนย์รถ', '1 จุด']]} /><AdminServiceSettings onChanged={remote.reload} visible={!!remote.data && !remote.loading} startAtVillages={hash === '#villages'} /><NotificationFailures admin id="line-delivery" defaultOpen={hash === '#line-delivery'} /></>}
      {screen === 'audit' && <section className="admin-panel"><div className="admin-filters"><AdminField label="ค้นหากิจกรรม"><input type="search" placeholder="เลขที่งาน ชื่อ หรือกิจกรรม" value={search} onChange={e => setSearch(e.target.value)} /></AdminField><AdminField label="ประเภทกิจกรรม"><select value={category} onChange={e => setCategory(e.target.value)}><option value="">ทุกประเภทกิจกรรม</option>{[['trips', 'งานรับส่ง'], ['accounts', 'บัญชี'], ['vehicles', 'รถ'], ['drivers', 'คนขับ'], ['settings', 'การตั้งค่า']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></AdminField></div><div className="admin-filter-summary"><p role="status">แสดง {auditRows.length} จาก {events.length} รายการที่โหลดแล้ว</p>{(search.trim() || category) && <button type="button" className="admin-text-button" onClick={() => { setSearch(''); setCategory('') }}>ล้างตัวกรอง</button>}</div><Table headings={['เวลา', 'ผู้ดำเนินการ', 'กิจกรรม']} empty={!auditRows.length}>{auditRows.map(e => <tr key={e.id}><td>{dispatchDate(e.at)} {dispatchTime(e.at)}</td><td>{e.actor}{e.actorRole && <small>{e.actorRole}</small>}</td><td><button className="admin-text-button" onClick={() => setAuditId(e.id)}>{e.action} {e.recordId}</button>{e.trip ? tripChange(e.trip) && <small>{tripChange(e.trip)}</small> : e.reason && <small>{e.reason}</small>}</td></tr>)}</Table>{remote.auditMore && <AdminButton secondary disabled={remote.loading} onClick={remote.loadMoreAudit}>{remote.loading ? 'กำลังโหลด…' : 'โหลดกิจกรรมก่อนหน้าเพิ่ม'}</AdminButton>}</section>}
      </div></main>
    {editor?.category === 'accounts' && <AdminAccountForm previous={editor.previous as AdminAccount | undefined} accounts={accounts} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); setNotice('บันทึกข้อมูลและกิจกรรมแล้ว'); remote.reload() }} />}
    {(editor?.category === 'vehicles' || editor?.category === 'drivers') && remote.data && <AdminResourceForm kind={editor.category} previous={editingResource} catalog={remote.data.catalog} accounts={accounts} onOpenDaysOff={editor.category === 'drivers' && editingResource ? () => { const id = editingResource.id; setEditor(null); setWindowEditor({ id }) } : undefined} onClose={() => setEditor(null)} onSaved={saved} />}
    {windowEditor && windowResource && remote.data && <AdminAvailability kind="drivers" resource={windowResource} daysOff={remote.data.daysOff} onClose={() => setWindowEditor(null)} onBack={() => { setWindowEditor(null); openEditor({ category: 'drivers', previous: windowResource }) }} onChanged={message => { setNotice(message); remote.reload() }} />}
    {auditId && <BookingModal title="รายละเอียดกิจกรรม" className="admin-modal" onClose={() => setAuditId(null)}>{selectedEvent?.trip ? <><dl className="admin-audit-facts"><div><dt>กิจกรรม</dt><dd>{selectedEvent.action}</dd></div><div><dt>เลขที่งาน</dt><dd>{selectedEvent.trip.reference ?? 'ไม่ระบุ'}</dd></div>{selectedEvent.trip.from && selectedEvent.trip.to && <div><dt>สถานะ</dt><dd>{statusLabels[selectedEvent.trip.from] ?? selectedEvent.trip.from} → {statusLabels[selectedEvent.trip.to] ?? selectedEvent.trip.to}</dd></div>}{selectedEvent.trip.endReason && <div><dt>ผลลัพธ์</dt><dd>{selectedEvent.trip.endReason}</dd></div>}<div><dt>ผู้ดำเนินการ</dt><dd>{selectedEvent.actor}{selectedEvent.actorRole && ` (${selectedEvent.actorRole})`}</dd></div><div><dt>เวลา</dt><dd>{dispatchDate(selectedEvent.at)} {dispatchTime(selectedEvent.at)} น.</dd></div></dl><p className="admin-audit-note">ไม่แสดงข้อมูลผู้ป่วยและข้อความที่ผู้ใช้พิมพ์ ตามสิทธิ์ผู้ดูแลระบบ ดูรายละเอียดเต็มได้จากหน้าจอเจ้าหน้าที่จัดรถ</p></> : selectedEvent ? <><dl className="admin-audit-facts"><div><dt>กิจกรรม</dt><dd>{selectedEvent.action}</dd></div>{selectedEvent.recordId && <div><dt>รายการ</dt><dd>{selectedEvent.recordId}</dd></div>}<div><dt>ผู้ดำเนินการ</dt><dd>{selectedEvent.actor}{selectedEvent.actorRole && ` (${selectedEvent.actorRole})`}</dd></div><div><dt>เวลา</dt><dd>{dispatchDate(selectedEvent.at)} {dispatchTime(selectedEvent.at)} น.</dd></div>{selectedEvent.reason && <div><dt>เหตุผล</dt><dd>{selectedEvent.reason}</dd></div>}</dl>
      {!!selectedEvent.changes?.length && <><h3>ข้อมูลที่บันทึก</h3><dl className="admin-audit-facts">{selectedEvent.changes.map(change => <div key={change.label}><dt>{change.label}</dt><dd>{change.from !== undefined && change.to !== undefined ? `${change.from} → ${change.to}` : change.to ?? change.from}</dd></div>)}</dl></>}
      <details className="admin-related"><summary>ข้อมูลระบบแบบเต็ม</summary><h3>ก่อนเปลี่ยนแปลง</h3><pre>{selectedEvent.before || 'รายการใหม่'}</pre><h3>หลังเปลี่ยนแปลง</h3><pre>{selectedEvent.after}</pre></details></> : <p>ไม่พบกิจกรรมนี้</p>}<AdminButton secondary onClick={() => setAuditId(null)}>ปิดรายละเอียด</AdminButton></BookingModal>}
  </div>
}
