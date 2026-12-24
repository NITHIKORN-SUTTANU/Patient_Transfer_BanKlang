import { isHourlySlot } from '../domain/appointmentHours'
import { tripDirection } from '../domain/direction'
import {
  BAN_KLANG_DEPOT,
  BAN_KLANG_VILLAGES,
  SEED_DRIVERS,
  SEED_VEHICLES,
  SUPPORTED_HOSPITALS,
} from '../data/realisticSeed'
import type { Booking } from '../data/seed'
import { lastBookingDate } from './booking'
import {
  bangkokDateFromMs,
  checkCitizenSlotCapacity,
  computeBackwardBlockedWindow,
  normalizeMobilityCode,
  parseVehicleCapabilities,
} from '../domain/capacity'
import { ApiError } from './apiError'
import type { AdminResource, AvailabilityWindow, DayOff, StaffAccount } from './adminApi'
import type { CitizenBooking, PatientProfile } from './citizenApi'
import type { ApiBooking, ScheduleOverlap } from './dispatcherApi'
import { INTERACTIVE_DEMO_DATABASE_KEY as DB_KEY } from './interactiveDemo'
import { seedOverlay } from './seedOverlay'
import { bookingToApiBooking, mobilityCodeFromLabel } from '../utils/seedCsvImport'

// Citizen booking choices from docs/requirements/data.md, in village-number order.
const MUNICIPAL_VILLAGE_NAMES = [
  'บ้านพญาผาบ', 'บ้านท่าล้อ-ศรีคำ', 'บ้านขี้เหล็ก', 'บ้านสันป่าฝ้าย',
  'บ้านศรีชุม', 'บ้านสิงห์เคิ่ง', 'บ้านร่องส้าว', 'บ้านแม่ยาก',
  'บ้านกลาง', 'บ้านประตูโขง', 'บ้านหอชัย', 'บ้านแจ่มพัฒนา',
]

// Public map points for demo routing only. Operational points are managed by the API.
const MUNICIPAL_DEMO_HOSPITALS = [
  { id: 'hospital-lamphun', name: 'โรงพยาบาลลำพูน', latitude: 18.582642, longitude: 98.994694 },
  { id: 'hospital-hariphunchai', name: 'โรงพยาบาลหริภุญชัย', latitude: 18.586873, longitude: 99.046708 },
  { id: 'hospital-prince-lamphun', name: 'โรงพยาบาลพริ้นซ์ลำพูน', latitude: 18.5630301, longitude: 99.035929 },
]

interface DemoHospital {
  id: string
  name: string
  location_id: string
  latitude: number
  longitude: number
  active: boolean
  revision: number
}

interface DemoVillage {
  id: string
  number: number
  name: string
  latitude: number
  longitude: number
  shape: 'circle'
  radiusMetres: number
  active: boolean
  revision: number
}

interface DemoClosure {
  id: string
  date: string
  reason: string
  active: boolean
  revision: number
}

interface DemoAudit {
  id: string
  action: string
  entityType: string
  entityId?: string
  recordedAt: string
  actor: string | null
  reason?: string
  before?: unknown
  after?: unknown
}

interface DemoVerificationEntry {
  id: string
  outcome: string
  notes: string
  recordedAt: string
  actor: string
  correctsId: string | null
}

interface DemoDatabase {
  seq: number
  configurationRevision: number
  settings: {
    id: string
    name: string
    center: string
    latitude: number
    longitude: number
    opensAt: string
    closesAt: string
    contactPhone?: string
    bookingsPerHour?: number
    revision: number
  }
  hospitals: DemoHospital[]
  villages: DemoVillage[]
  municipalCatalogApplied?: true
  closures: DemoClosure[]
  accounts: StaffAccount[]
  vehicles: AdminResource[]
  drivers: AdminResource[]
  windows: AvailabilityWindow[]
  /** FR-055 driver days off (added later; older saved demo data has none). */
  daysOff?: DayOff[]
  bookings: CitizenBooking[]
  dispatcherQueueSamplesAdded?: true
  profiles: PatientProfile[]
  auditEvents: DemoAudit[]
  verifications: Record<string, DemoVerificationEntry[]>
}

function isoOffsetDays(daysFromNow: number, clock: string): string {
  const bkkToday = bangkokDateFromMs(Date.now())
  const base = Date.parse(`${bkkToday}T12:00:00+07:00`)
  const targetDate = bangkokDateFromMs(base + daysFromNow * 24 * 3600_000)
  return new Date(`${targetDate}T${clock}:00+07:00`).toISOString()
}

function createInitialDemoDatabase(): DemoDatabase {
  const depotId = BAN_KLANG_DEPOT.id
  const hospitals: DemoHospital[] = SUPPORTED_HOSPITALS.map(h => ({
    id: h.id,
    name: h.name,
    location_id: h.id,
    latitude: h.latitude,
    longitude: h.longitude,
    active: true,
    revision: 1,
  }))

  const villages: DemoVillage[] = BAN_KLANG_VILLAGES.map(v => ({
    id: v.id,
    number: v.number,
    name: v.name,
    latitude: v.latitude,
    longitude: v.longitude,
    shape: 'circle',
    radiusMetres: 2500,
    active: true,
    revision: 1,
  }))

  const accounts: StaffAccount[] = [
    { id: 'USR-ADM-1', name: 'ผู้ดูแลระบบ (สาธิต)', username: 'admin', role: 'admin', active: true, revision: 1 },
    { id: 'USR-DSP-1', name: 'เจ้าหน้าที่จัดรถ (สาธิต)', username: 'dispatcher', role: 'dispatcher', active: true, revision: 1 },
    ...SEED_DRIVERS.map((d, idx) => ({
      id: d.accountId || `USR-DRV-${idx + 1}`,
      name: d.name,
      username: `driver${idx + 1}`,
      role: 'driver' as const,
      active: true,
      revision: 1,
    })),
  ]

  const vehicles: AdminResource[] = SEED_VEHICLES.map(v => {
    const [namePart, platePart] = v.label.split(' · ')
    return {
      id: v.id,
      name: namePart || v.label,
      plate: platePart || v.id,
      vehicleType: v.vehicleType || 'รถรับส่งผู้ป่วย',
      active: v.active,
      held: false,
      capabilities: parseVehicleCapabilities(v),
      revision: 1,
      locationId: depotId,
      availableAt: '2026-01-01T06:00:00+07:00',
    }
  })

  const drivers: AdminResource[] = SEED_DRIVERS.map((d, idx) => ({
    id: d.id,
    name: d.name,
    phone: d.phone || `081234560${idx + 1}`,
    accountId: d.accountId || `USR-DRV-${idx + 1}`,
    active: d.active,
    rosterActive: d.active,
    held: false,
    capabilities: ['standard', 'wheelchair', 'stretcher'],
    revision: 1,
    locationId: depotId,
    availableAt: '2026-01-01T06:00:00+07:00',
  }))

  const windows: AvailabilityWindow[] = [
    ...vehicles.map((v, idx) => ({
      id: `win-veh-${idx + 1}`,
      vehicleId: v.id,
      driverId: null,
      startsAt: '2026-01-01T06:00:00+07:00',
      endsAt: '2028-12-31T16:00:00+07:00',
      revision: 1,
    })),
    ...drivers.map((d, idx) => ({
      id: `win-drv-${idx + 1}`,
      vehicleId: null,
      driverId: d.id,
      startsAt: '2026-01-01T06:00:00+07:00',
      endsAt: '2028-12-31T16:00:00+07:00',
      revision: 1,
    })),
  ]

  // Seed 4 initial realistic cases across lifecycle stages so every role sees live data immediately.
  const todayAssignedAppt = isoOffsetDays(0, '10:30')
  const todayAssignedWin = computeBackwardBlockedWindow(todayAssignedAppt, { hospitalName: SUPPORTED_HOSPITALS[0].name })!
  const pendingAppt = isoOffsetDays(3, '09:00')
  const approvedAppt = isoOffsetDays(4, '10:00')
  const completedAppt = isoOffsetDays(-2, '08:30')
  const completedWin = computeBackwardBlockedWindow(completedAppt, { hospitalName: SUPPORTED_HOSPITALS[1].name })!

  const initialBookings: CitizenBooking[] = [
    {
      id: 'BK-DEMO-1001',
      reference: 'BK-DEMO-1001',
      status: 'REQUESTED',
      revision: 1,
      executionVersion: 0,
      patientName: 'นางสมศรี วงศ์คำ',
      requesterName: 'นางสมศรี วงศ์คำ',
      contactPhone: '081-234-5671',
      bookingFor: 'self',
      villageId: 'village-01',
      hospitalId: SUPPORTED_HOSPITALS[0].id,
      hospitalName: SUPPORTED_HOSPITALS[0].name,
      hospitalLocationId: SUPPORTED_HOSPITALS[0].id,
      depotLocationId: depotId,
      pickupAddress: '45 หมู่ 1 บ้านกลาง ต.บ้านกลาง อ.เมืองลำพูน',
      latitude: BAN_KLANG_VILLAGES[0].latitude,
      longitude: BAN_KLANG_VILLAGES[0].longitude,
      landmark: 'ตรงข้ามวัดบ้านกลาง',
      mobility: 'wheelchair',
      assistance: ['boarding_support'],
      appointmentAt: pendingAppt,
      submittedAt: new Date(Date.now() - 3600_000).toISOString(),
      patientProfileId: null,
      vehicleId: null,
      driverId: null,
      startedAt: null,
      incidentOpen: false,
      resourceHold: false,
      scheduleReviewRequired: false,
      originName: BAN_KLANG_DEPOT.name,
      schedule: null,
      proposedSchedule: null,
    },
    {
      id: 'BK-DEMO-1002',
      reference: 'BK-DEMO-1002',
      status: 'APPROVED',
      revision: 2,
      executionVersion: 0,
      patientName: 'นายบุญมี ศรีบุญเรือง',
      requesterName: 'น.ส.กนกวรรณ ศรีบุญเรือง',
      contactPhone: '089-442-1122',
      bookingFor: 'other',
      villageId: 'village-04',
      hospitalId: SUPPORTED_HOSPITALS[1].id,
      hospitalName: SUPPORTED_HOSPITALS[1].name,
      hospitalLocationId: SUPPORTED_HOSPITALS[1].id,
      depotLocationId: depotId,
      pickupAddress: '112 หมู่ 4 บ้านสันป่าฝ้าย ต.บ้านกลาง',
      latitude: BAN_KLANG_VILLAGES[3].latitude,
      longitude: BAN_KLANG_VILLAGES[3].longitude,
      landmark: 'ซอยข้างร้านค้าชุมชน',
      mobility: 'stretcher',
      assistance: ['boarding_support', 'caregiver_accompanies'],
      appointmentAt: approvedAppt,
      submittedAt: new Date(Date.now() - 7200_000).toISOString(),
      patientProfileId: null,
      vehicleId: null,
      driverId: null,
      startedAt: null,
      incidentOpen: false,
      resourceHold: false,
      scheduleReviewRequired: false,
      originName: BAN_KLANG_DEPOT.name,
      schedule: null,
      proposedSchedule: null,
    },
    {
      id: 'BK-DEMO-1003',
      reference: 'BK-DEMO-1003',
      status: 'ASSIGNED',
      revision: 3,
      executionVersion: 0,
      patientName: 'นายคำปัน ปัญญา',
      requesterName: 'นายคำปัน ปัญญา',
      contactPhone: '086-991-3344',
      bookingFor: 'self',
      villageId: 'village-02',
      hospitalId: SUPPORTED_HOSPITALS[0].id,
      hospitalName: SUPPORTED_HOSPITALS[0].name,
      hospitalLocationId: SUPPORTED_HOSPITALS[0].id,
      depotLocationId: depotId,
      pickupAddress: '78 หมู่ 2 บ้านท่าล้อ ต.บ้านกลาง',
      latitude: BAN_KLANG_VILLAGES[1].latitude,
      longitude: BAN_KLANG_VILLAGES[1].longitude,
      landmark: 'ใกล้ศาลาอเนกประสงค์หมู่ 2',
      mobility: 'standard',
      assistance: [],
      appointmentAt: todayAssignedAppt,
      submittedAt: new Date(Date.now() - 72 * 3600_000).toISOString(),
      patientProfileId: null,
      vehicleId: vehicles[0].id,
      driverId: drivers[0].id,
      vehicleName: `${vehicles[0].name} · ${vehicles[0].plate}`,
      startedAt: null,
      incidentOpen: false,
      resourceHold: false,
      scheduleReviewRequired: false,
      originName: BAN_KLANG_DEPOT.name,
      schedule: {
        departureAt: todayAssignedWin.departureAt,
        pickupAt: todayAssignedWin.pickupAt,
        arrivalAt: todayAssignedWin.arrivalAt,
        readyAt: todayAssignedWin.freeAt,
        pickupWaitingMinutes: 0,
        originLocationId: depotId,
        originKind: 'depot',
      },
      proposedSchedule: null,
    },
    {
      id: 'BK-DEMO-1004',
      reference: 'BK-DEMO-1004',
      status: 'COMPLETED',
      revision: 5,
      executionVersion: 5,
      patientName: 'นางจันทร์ดี แก้วมูล',
      requesterName: 'นางจันทร์ดี แก้วมูล',
      contactPhone: '084-772-5588',
      bookingFor: 'self',
      villageId: 'village-07',
      hospitalId: SUPPORTED_HOSPITALS[1].id,
      hospitalName: SUPPORTED_HOSPITALS[1].name,
      hospitalLocationId: SUPPORTED_HOSPITALS[1].id,
      depotLocationId: depotId,
      pickupAddress: '19 หมู่ 7 บ้านร่องส้าว ต.บ้านกลาง',
      latitude: BAN_KLANG_VILLAGES[6].latitude,
      longitude: BAN_KLANG_VILLAGES[6].longitude,
      landmark: 'หน้าโรงเรียนบ้านร่องส้าว',
      mobility: 'wheelchair',
      assistance: ['boarding_support'],
      appointmentAt: completedAppt,
      submittedAt: new Date(Date.now() - 120 * 3600_000).toISOString(),
      patientProfileId: null,
      vehicleId: vehicles[1].id,
      driverId: drivers[0].id,
      vehicleName: `${vehicles[1].name} · ${vehicles[1].plate}`,
      startedAt: completedWin.departureAt,
      incidentOpen: false,
      resourceHold: false,
      scheduleReviewRequired: false,
      originName: BAN_KLANG_DEPOT.name,
      schedule: {
        departureAt: completedWin.departureAt,
        pickupAt: completedWin.pickupAt,
        arrivalAt: completedWin.arrivalAt,
        readyAt: completedWin.freeAt,
        pickupWaitingMinutes: 0,
        originLocationId: depotId,
        originKind: 'depot',
      },
      proposedSchedule: null,
    },
  ]

  return applyMunicipalDemoCatalog({
    seq: 1005,
    configurationRevision: 1,
    settings: {
      id: depotId,
      name: BAN_KLANG_DEPOT.name,
      center: BAN_KLANG_DEPOT.name,
      latitude: BAN_KLANG_DEPOT.latitude,
      longitude: BAN_KLANG_DEPOT.longitude,
      opensAt: '06:00',
      closesAt: '16:00',
      revision: 1,
    },
    hospitals,
    villages,
    closures: [],
    accounts,
    vehicles,
    drivers,
    windows,
    bookings: enforceZeroOverlapInvariant(initialBookings, vehicles, drivers),
    profiles: [],
    auditEvents: [
      {
        id: 'AUD-DEMO-1',
        action: 'CREATE_RESOURCE',
        entityType: 'vehicles',
        entityId: vehicles[0].id,
        recordedAt: new Date(Date.now() - 86_400_000).toISOString(),
        actor: 'ผู้ดูแลระบบ (สาธิต)',
        reason: 'ตั้งค่าข้อมูลรถรับส่งเริ่มต้นเทศบาลตำบลบ้านกลาง 5 คัน',
      },
    ],
    verifications: {},
  })
}

function applyMunicipalDemoCatalog(db: DemoDatabase): DemoDatabase {
  for (const village of db.villages) {
    const name = MUNICIPAL_VILLAGE_NAMES[village.number - 1]
    if (village.revision === 1 && name) village.name = name
  }

  const retiredHospitals = new Set(SUPPORTED_HOSPITALS.slice(2).map(hospital => hospital.id))
  for (const hospital of db.hospitals) {
    if (hospital.revision === 1 && retiredHospitals.has(hospital.id)) hospital.active = false
  }
  for (const entry of MUNICIPAL_DEMO_HOSPITALS) {
    const hospital = db.hospitals.find(row => row.id === entry.id)
    if (!hospital) db.hospitals.push({ ...entry, location_id: entry.id, active: true, revision: 1 })
    else if (hospital.revision === 1) Object.assign(hospital, entry)
  }
  db.municipalCatalogApplied = true
  return db
}

function loadDb(): DemoDatabase {
  try {
    const raw = localStorage.getItem(DB_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DemoDatabase>
      if (parsed && Array.isArray(parsed.vehicles) && Array.isArray(parsed.bookings) && Array.isArray(parsed.hospitals)) {
        const db = parsed as DemoDatabase
        if (!db.municipalCatalogApplied) saveDb(applyMunicipalDemoCatalog(db))
        return db
      }
    }
  } catch {
    // Fallback cleanly when localStorage is unavailable.
  }
  const initial = createInitialDemoDatabase()
  saveDb(initial)
  return initial
}

let inMemoryFallback: DemoDatabase | null = null

function addDispatcherQueueSamples(db: DemoDatabase) {
  if (!import.meta.env.DEV || import.meta.env.MODE !== 'demo' || db.dispatcherQueueSamplesAdded) return

  const hospitals = db.hospitals.filter(hospital => hospital.active)
  const villages = db.villages.filter(village => village.active)
  if (!hospitals.length || !villages.length) return

  for (const status of ['REQUESTED', 'APPROVED'] as const) {
    const isApproved = status === 'APPROVED'
    for (let index = 0; index < 6; index++) {
      const number = String(index + 1).padStart(2, '0')
      const id = `BK-SEED-QUEUE-${isApproved ? 'A' : 'R'}${number}`
      const hospital = hospitals[index % hospitals.length]
      const village = villages[index % villages.length]
      const mobility = ['standard', 'wheelchair', 'stretcher'][index % 3]
      const patientName = `ผู้ป่วยสาธิต ${isApproved ? 'จัดรถ' : 'ตรวจสอบ'} ${number}`
      const clock = index % 2 === 0 ? (isApproved ? '10:00' : '09:00') : (isApproved ? '14:00' : '13:00')
      db.bookings.push({
        id, reference: id, status, revision: isApproved ? 2 : 1, executionVersion: 0,
        patientName, requesterName: patientName, bookingFor: 'self', contactPhone: '0800000000', patientProfileId: null,
        villageId: village.id, pickupAddress: `จุดรับสาธิต หมู่ ${village.number} ${village.name}`,
        latitude: village.latitude, longitude: village.longitude, mobility,
        assistance: mobility === 'standard' ? [] : ['boarding_support'],
        hospitalId: hospital.id, hospitalName: hospital.name, hospitalLocationId: hospital.location_id,
        depotLocationId: db.settings.id, originName: db.settings.name,
        appointmentAt: isoOffsetDays(5 + Math.floor(index / 2), clock), submittedAt: isoOffsetDays(-1, '09:00'),
        vehicleId: null, driverId: null, startedAt: null, incidentOpen: false, resourceHold: false,
        scheduleReviewRequired: false, schedule: null, proposedSchedule: null,
      })
    }
  }
  db.dispatcherQueueSamplesAdded = true
  saveDb(db)
}

function readDb(): DemoDatabase {
  try {
    const db = loadDb()
    addDispatcherQueueSamples(db)
    inMemoryFallback = db
    return db
  } catch {
    if (!inMemoryFallback) inMemoryFallback = createInitialDemoDatabase()
    return inMemoryFallback
  }
}

function saveDb(db: DemoDatabase) {
  inMemoryFallback = db
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(db))
  } catch {
    // Keep in-memory state if storage quota exceeded.
  }
}

export function resetDemoApiBackend() {
  const fresh = createInitialDemoDatabase()
  saveDb(fresh)
  seedOverlay.reset()
}

function roleFromToken(token?: string): 'citizen' | 'dispatcher' | 'driver' | 'admin' {
  if (token === 'demo-token-admin') return 'admin'
  if (token === 'demo-token-dispatcher') return 'dispatcher'
  if (token === 'demo-token-driver' || token?.startsWith('demo-token-driver:')) return 'driver'
  return 'citizen'
}

function demoResourceUse(db: DemoDatabase, kind: 'vehicles' | 'drivers', id: string, onlyOpen = false): boolean {
  const field = kind === 'vehicles' ? 'vehicleId' : 'driverId'
  return mergeWithOverlayBookings(db).some(b => (!onlyOpen || !['COMPLETED', 'CANCELLED', 'REJECTED', 'ABORTED', 'completed', 'cancelled', 'rejected', 'aborted'].includes(String(b.status)))
    && (b[field] === id || (b.proposedSchedule as Record<string, unknown> | null | undefined)?.[field] === id))
}
const demoResourceUsed = (db: DemoDatabase, kind: 'vehicles' | 'drivers', id: string) => demoResourceUse(db, kind, id)

function driverIdFromToken(token: string | undefined, db: DemoDatabase): string {
  if (token?.startsWith('demo-token-driver:')) {
    const requested = token.slice('demo-token-driver:'.length).trim()
    if (requested && db.drivers.some(d => d.id === requested)) return requested
  }
  return db.drivers[0]?.id || 'demo-driver-A'
}

function recordAudit(db: DemoDatabase, entry: Omit<DemoAudit, 'id' | 'recordedAt'>) {
  db.auditEvents.unshift({
    id: `AUD-DEMO-${db.seq++}`,
    recordedAt: new Date().toISOString(),
    ...entry,
  })
  if (db.auditEvents.length > 200) db.auditEvents.length = 200
}

function toCitizenBookingFromSeed(b: Booking, db: DemoDatabase): CitizenBooking {
  const api = bookingToApiBooking(b)
  const village = db.villages.find(v => v.id === b.details?.villageId) ?? db.villages[0]
  const hospital = db.hospitals.find(h => h.name === b.details?.hospital || h.id === api.hospitalId) ?? db.hospitals[0]
  return {
    ...api,
    hospitalId: hospital.id,
    hospitalName: hospital.name,
    hospitalLocationId: hospital.location_id,
    depotLocationId: db.settings.id,
    requesterName: b.details?.contactName || b.patientName,
    villageId: village.id,
    patientProfileId: null,
    submittedAt: b.createdAt || new Date().toISOString(),
    rejectionReason: b.rejectionReason,
  }
}

function isSeedRecordId(id: string): boolean {
  return id.startsWith('BK-SEED-') || id.startsWith('BK-CSV-')
}

function enforceZeroOverlapInvariant(
  bookings: CitizenBooking[],
  vehicles: AdminResource[],
  drivers: AdminResource[],
): CitizenBooking[] {
  const activeVehicles = vehicles.filter(v => v.active && !v.held)
  const activeDrivers = drivers.filter(d => d.active && !d.held)
  const vehicleSlots = new Map<string, [number, number][]>()
  const driverSlots = new Map<string, [number, number][]>()
  const reservedVehicleSlots = new Map<string, [number, number][]>()
  const reservedDriverSlots = new Map<string, [number, number][]>()

  const hasOverlap = (list: [number, number][] | undefined, startMs: number, endMs: number) =>
    Boolean(list?.some(([s, e]) => startMs < e && endMs > s))
  const addSlot = (map: Map<string, [number, number][]>, key: string, startMs: number, endMs: number) => {
    const arr = map.get(key) ?? []
    arr.push([startMs, endMs])
    map.set(key, arr)
  }
  const vehicleSupports = (v: AdminResource, mobility: string) => {
    const req = normalizeMobilityCode(mobility)
    const caps = parseVehicleCapabilities({ capabilities: v.capabilities })
    return caps.length === 0 || caps.includes(req)
  }
  const isActiveScheduled = (b: CitizenBooking) =>
    !['CANCELLED', 'REJECTED', 'ABORTED', 'COMPLETED'].includes(b.status) &&
    Boolean(b.vehicleId || b.driverId || b.schedule || b.proposedSchedule)
  const getInterval = (b: CitizenBooking): [number, number] | null => {
    const win = computeBackwardBlockedWindow(b.appointmentAt, {
      hospitalName: b.hospitalName,
      existingSchedule: b.schedule ?? b.proposedSchedule,
      direction: b.direction,
    })
    return win ? [win.startMs, win.endMs] : null
  }

  const out = bookings.map(b => ({ ...b }))

  const assignOrDemote = (b: CitizenBooking, respectReserved: boolean) => {
    const interval = getInterval(b)
    if (!interval) return
    const [startMs, endMs] = interval
    const curV = b.vehicleId ? activeVehicles.find(v => v.id === b.vehicleId) : undefined
    const curD = b.driverId ? activeDrivers.find(d => d.id === b.driverId) : undefined
    const curOk = Boolean(
      curV &&
      curD &&
      vehicleSupports(curV, b.mobility) &&
      !hasOverlap(vehicleSlots.get(curV.id), startMs, endMs) &&
      !hasOverlap(driverSlots.get(curD.id), startMs, endMs) &&
      (!respectReserved || (
        !hasOverlap(reservedVehicleSlots.get(curV.id), startMs, endMs) &&
        !hasOverlap(reservedDriverSlots.get(curD.id), startMs, endMs)
      )),
    )
    if (curOk && curV && curD) {
      addSlot(vehicleSlots, curV.id, startMs, endMs)
      addSlot(driverSlots, curD.id, startMs, endMs)
      return
    }
    // Try to find a genuinely free, mobility-compatible vehicle & free driver.
    const compatibleVs = activeVehicles.filter(v => vehicleSupports(v, b.mobility))
    for (const v of compatibleVs) {
      if (hasOverlap(vehicleSlots.get(v.id), startMs, endMs)) continue
      if (respectReserved && hasOverlap(reservedVehicleSlots.get(v.id), startMs, endMs)) continue
      const vIdx = vehicles.findIndex(item => item.id === v.id)
      const orderedDrivers = vIdx >= 0 && activeDrivers.length > 0
        ? [...activeDrivers.slice(vIdx % activeDrivers.length), ...activeDrivers.slice(0, vIdx % activeDrivers.length)]
        : activeDrivers
      const freeDriver = orderedDrivers.find(
        d => !hasOverlap(driverSlots.get(d.id), startMs, endMs) && (!respectReserved || !hasOverlap(reservedDriverSlots.get(d.id), startMs, endMs)),
      )
      if (freeDriver) {
        b.vehicleId = v.id
        b.driverId = freeDriver.id
        b.vehicleName = `${v.name} · ${v.plate}`
        if (b.proposedSchedule) {
          b.proposedSchedule = { ...b.proposedSchedule, vehicleId: v.id, driverId: freeDriver.id }
        }
        addSlot(vehicleSlots, v.id, startMs, endMs)
        addSlot(driverSlots, freeDriver.id, startMs, endMs)
        return
      }
    }
    // No free compatible resource pair exists -> demote cleanly to unassigned APPROVED so zero overlaps exist.
    b.status = 'APPROVED'
    b.vehicleId = null
    b.driverId = null
    b.vehicleName = undefined
    b.schedule = null
    b.proposedSchedule = null
    b.startedAt = null
  }

  // Pass 1: Lock preserved citizen/demo bookings first (e.g. BK-DEMO-1003).
  for (const b of out) {
    if (isSeedRecordId(b.id) || !isActiveScheduled(b)) continue
    assignOrDemote(b, false)
  }

  // Pass 2: Process BK-SEED-1005 (active wheelchair demo incident target) and reserve 1 free wheelchair vehicle + 1 free driver during its window so incident reassignment is always testable.
  const seed1005 = out.find(b => b.id === 'BK-SEED-1005' && isActiveScheduled(b))
  if (seed1005) {
    assignOrDemote(seed1005, false)
    const interval1005 = getInterval(seed1005)
    if (interval1005) {
      const [s1005, e1005] = interval1005
      const spareWheelchairVehicle = activeVehicles.find(
        v => v.id !== seed1005.vehicleId && vehicleSupports(v, 'wheelchair') && !hasOverlap(vehicleSlots.get(v.id), s1005, e1005),
      )
      const spareDriver = activeDrivers.find(
        d => d.id !== seed1005.driverId && !hasOverlap(driverSlots.get(d.id), s1005, e1005),
      )
      if (spareWheelchairVehicle) addSlot(reservedVehicleSlots, spareWheelchairVehicle.id, s1005, e1005)
      if (spareDriver) addSlot(reservedDriverSlots, spareDriver.id, s1005, e1005)
    }
  }

  // Pass 3: Process all remaining seed/CSV active scheduled bookings chronologically.
  const remainingSeeds = out
    .filter(b => isSeedRecordId(b.id) && b.id !== 'BK-SEED-1005' && isActiveScheduled(b))
    .sort((a, b) => Date.parse(a.schedule?.departureAt || a.appointmentAt) - Date.parse(b.schedule?.departureAt || b.appointmentAt) || a.id.localeCompare(b.id))
  for (const b of remainingSeeds) {
    assignOrDemote(b, true)
  }

  return out
}

function mergeWithOverlayBookings(db: DemoDatabase): CitizenBooking[] {
  const overlay = seedOverlay.getState()
  if (!overlay.active || overlay.bookings.length === 0) return db.bookings
  const existingIds = new Set(db.bookings.map(b => b.id))
  const extra = overlay.bookings
    .filter(b => !existingIds.has(b.id))
    .map(b => toCitizenBookingFromSeed(b, db))
  if (extra.length === 0) return db.bookings
  return enforceZeroOverlapInvariant([...db.bookings, ...extra], db.vehicles, db.drivers)
}

// FR-057, mirroring GET /api/booking-slots: hours of one Bangkok date with no place left.
function demoFullHours(db: DemoDatabase, rows: CitizenBooking[], date: string) {
  const counts = new Map<number, number>()
  for (const row of rows) {
    const local = new Date(Date.parse(row.appointmentAt) + 7 * 3600000).toISOString()
    if (local.slice(0, 10) !== date || ['CANCELLED', 'REJECTED'].includes(row.status)) continue
    const hour = Number(local.slice(11, 13))
    counts.set(hour, (counts.get(hour) ?? 0) + 1)
  }
  return [...counts].filter(([, count]) => count >= (db.settings.bookingsPerHour ?? 1)).map(([hour]) => hour).sort((a, b) => a - b)
}
function toCapacityInputs(rows: CitizenBooking[]) {
  return rows.map(b => ({
    id: b.id,
    appointmentAt: b.appointmentAt,
    status: b.status,
    mobility: b.mobility,
    hospitalId: b.hospitalId,
    hospitalName: b.hospitalName,
    direction: b.direction,
    vehicleId: b.vehicleId,
    schedule: b.schedule,
  }))
}

export async function handleDemoApiRequest<T>(
  rawPath: string,
  options: { token?: string; body?: unknown } = {},
): Promise<T> {
  const [pathname] = rawPath.split('?')
  const body = (options.body && typeof options.body === 'object' ? options.body : undefined) as Record<string, unknown> | undefined
  const isPost = options.body !== undefined
  const role = roleFromToken(options.token)
  const db = readDb()

  // --- Auth & Config ---
  if (pathname === '/config') {
    return {
      lineEnabled: true,
      liffId: 'demo-liff-banklang',
      noticeVersion: 'demo-v2.1',
      noticeText:
        'ประกาศความเป็นส่วนตัว (โหมดสาธิตเทศบาลตำบลบ้านกลาง): ข้อมูลชื่อผู้ป่วย เบอร์ติดต่อ จุดรับ และวันเวลานัดหมาย ใช้เพื่อการจัดรถรับ–ส่งผู้ป่วยตามนัดหมายเท่านั้น โดยไม่จัดเก็บประวัติการรักษา',
      contactPhone: db.settings.contactPhone ?? '053555000',
    } as T
  }

  if (pathname === '/auth/line') {
    return { token: 'demo-token-citizen' } as T
  }

  if (pathname === '/auth/login') {
    const username = String(body?.username ?? '').toLowerCase()
    const mapped = username.includes('admin')
      ? 'admin'
      : username.includes('driver')
      ? 'driver'
      : 'dispatcher'
    return { token: `demo-token-${mapped}` } as T
  }

  if (pathname === '/auth/logout') {
    return { loggedOut: true } as T
  }

  if (pathname === '/auth/me') {
    if (role === 'citizen') {
      return { id: 'demo-citizen-1', role: 'citizen', name: 'ผู้ป่วย / ผู้ดูแล (โหมดสาธิต)' } as T
    }
    if (role === 'admin') {
      return { id: 'USR-ADM-1', role: 'admin', name: 'ผู้ดูแลระบบ (โหมดสาธิต)', driverId: null } as T
    }
    if (role === 'driver') {
      const driverId = driverIdFromToken(options.token, db)
      const activeDriver = db.drivers.find(d => d.id === driverId) ?? db.drivers[0]
      return {
        id: activeDriver?.accountId || 'USR-DRV-1',
        role: 'driver',
        name: activeDriver?.name || 'นายสมชาย ใจดี (คนขับ A)',
        driverId: activeDriver?.id || 'demo-driver-A',
      } as T
    }
    return { id: 'USR-DSP-1', role: 'dispatcher', name: 'เจ้าหน้าที่จัดรถ (โหมดสาธิต)', driverId: null } as T
  }

  // --- Citizen Consents & Profiles ---
  if (pathname === '/consents' && isPost) {
    return {
      id: `demo-consent-${db.seq++}`,
      accepted: Boolean(body?.accepted),
      noticeVersion: String(body?.noticeVersion ?? 'demo-v2.1'),
    } as T
  }

  if (pathname === '/profiles' && !isPost) {
    return { profiles: db.profiles } as T
  }

  if ((pathname === '/profiles' || pathname.startsWith('/profiles/')) && isPost) {
    const existingId = pathname.startsWith('/profiles/') ? decodeURIComponent(pathname.slice('/profiles/'.length)) : null
    const id = existingId || `prof-demo-${db.seq++}`
    const profile: PatientProfile = {
      id,
      patientName: String(body?.patientName ?? ''),
      contactPhone: String(body?.contactPhone ?? ''),
      mobility: String(body?.mobility ?? 'standard'),
      villageId: String(body?.villageId ?? db.villages[0].id),
      pickupAddress: String(body?.pickupAddress ?? ''),
      latitude: body?.pickupMethod === 'address' ? null : Number(body?.latitude ?? BAN_KLANG_DEPOT.latitude),
      longitude: body?.pickupMethod === 'address' ? null : Number(body?.longitude ?? BAN_KLANG_DEPOT.longitude),
      assistance: Array.isArray(body?.assistance) ? (body.assistance as string[]) : [],
      landmark: String(body?.landmark ?? ''),
    }
    db.profiles = [...db.profiles.filter(p => p.id !== id), profile]
    saveDb(db)
    return profile as T
  }

  // --- Catalog ---
  if (pathname === '/catalog') {
    const activeHospitals = db.hospitals.filter(h => h.active)
    const activeVillages = db.villages.filter(v => v.active)
    const locations = [
      { id: db.settings.id, name: db.settings.name, kind: 'depot' },
      ...activeHospitals.map(h => ({ id: h.location_id, name: h.name, kind: 'hospital' })),
    ]

    if (role === 'citizen') {
      const allBookings = mergeWithOverlayBookings(db)
      const activeBookings = allBookings
        .filter(b => !['COMPLETED', 'CANCELLED', 'REJECTED', 'ABORTED'].includes(b.status))
        .map((b, idx) => ({
          slotToken: `slot-${idx + 1}`,
          appointmentAt: b.appointmentAt,
          hospitalId: b.hospitalId,
          hospitalName: b.hospitalName,
          mobility: b.mobility,
          status: b.status,
          vehicleId: b.vehicleId,
          schedule: b.schedule,
        }))
      return {
        hospitals: activeHospitals.map(h => ({ id: h.id, name: h.name, location_id: h.location_id })),
        villages: activeVillages.map(v => ({ id: v.id, number: v.number, name: v.name })),
        vehicles: db.vehicles.map(v => ({
          id: v.id,
          name: v.name,
          plate: v.plate,
          active: v.active,
          held: v.held,
          capabilities: v.capabilities,
        })),
        activeBookings,
      } as T
    }

    return {
      hospitals: activeHospitals.map(h => ({ id: h.id, name: h.name, location_id: h.location_id })),
      villages: activeVillages.map(v => ({ id: v.id, number: v.number, name: v.name })),
      vehicles: db.vehicles.map(v => ({ ...v, used: demoResourceUsed(db, 'vehicles', v.id), busy: demoResourceUse(db, 'vehicles', v.id, true) })),
      drivers: db.drivers.map(d => ({ ...d, used: demoResourceUsed(db, 'drivers', d.id), busy: demoResourceUse(db, 'drivers', d.id, true) })),
      locations,
      depotLocationId: db.settings.id,
      // Mirrors the server's dispatcher hold list (FR-019/FR-020).
      holds: mergeWithOverlayBookings(db).filter(b => b.resourceHold).map(b => {
        const raw = b as typeof b & { incidentReason?: string | null; incidentReportedAt?: string | null }
        const vehicleIds = b.vehicleId && db.vehicles.find(v => v.id === b.vehicleId)?.held ? [b.vehicleId] : []
        const driverIds = b.driverId && db.drivers.find(d => d.id === b.driverId)?.held ? [b.driverId] : []
        const at = raw.incidentReportedAt ?? new Date().toISOString()
        return { bookingId: b.id, reference: b.reference, status: b.status, since: at, vehicleIds, driverIds,
          event: raw.incidentReason ? { command: b.status === 'CANCELLED' ? 'FAILED_PICKUP' : 'REPORT_INCIDENT', reason: raw.incidentReason, role: 'driver', name: db.drivers.find(d => d.id === b.driverId)?.name ?? '', at } : null }
      }).filter(hold => hold.vehicleIds.length || hold.driverIds.length),
      configurationRevision: db.configurationRevision,
      closures: db.closures.filter(c => c.active).map(c => ({ date: c.date, reason: c.reason })),
      settings: {
        center: db.settings.center,
        latitude: db.settings.latitude,
        longitude: db.settings.longitude,
        opensAt: db.settings.opensAt,
        closesAt: db.settings.closesAt,
      },
    } as T
  }

  // --- Bookings Collection & Creation ---
  if (pathname === '/booking-slots' && !isPost) {
    const date = new URLSearchParams(rawPath.split('?')[1] ?? '').get('date') ?? ''
    return { date, fullHours: demoFullHours(db, mergeWithOverlayBookings(db), date) } as T
  }

  if (pathname === '/bookings' && !isPost) {
    if (role === 'citizen') {
      // PDPA scope: citizens only see their own account's bookings, never other patients' seeded rows.
      const ownBookings = db.bookings.filter(b => !b.id.startsWith('BK-SEED-') && !b.id.startsWith('BK-CSV-'))
      return { bookings: ownBookings, nextCursor: null, hasMore: false } as T
    }
    const allBookings = mergeWithOverlayBookings(db)
    if (role === 'driver') {
      const driverId = driverIdFromToken(options.token, db)
      const driverJobs = allBookings.filter(
        b =>
          b.driverId === driverId &&
          !['REQUESTED', 'APPROVED', 'SCHEDULED', 'COMPLETED', 'CANCELLED', 'REJECTED', 'ABORTED'].includes(b.status),
      )
      return { bookings: driverJobs, nextCursor: null, hasMore: false } as T
    }
    return { bookings: allBookings, nextCursor: null, hasMore: false } as T
  }

  if (pathname === '/bookings' && isPost) {
    const appointmentAt = String(body?.appointmentAt ?? '')
    const hospitalId = String(body?.hospitalId ?? '')
    const hospital = db.hospitals.find(h => h.id === hospitalId) ?? db.hospitals[0]
    const allBookings = mergeWithOverlayBookings(db)

    const local = new Date(Date.parse(appointmentAt) + 7 * 3600000).toISOString()
    if (local.slice(0, 10) > lastBookingDate()) throw new ApiError(422, 'date', 'BOOKING_TOO_FAR')
    if (!isHourlySlot(local.slice(11, 19))) throw new ApiError(422, 'time', 'BOOKING_NOT_HOURLY')
    if (demoFullHours(db, allBookings, local.slice(0, 10)).includes(Number(local.slice(11, 13)))) throw new ApiError(422, 'time', 'BOOKING_HOUR_FULL')

    const capacity = checkCitizenSlotCapacity({
      appointmentAt,
      hospitalId: hospital.id,
      hospitalName: hospital.name,
      direction: tripDirection(body?.direction),
      mobility: String(body?.mobility ?? 'standard'),
      vehicles: db.vehicles,
      existingBookings: toCapacityInputs(allBookings),
    })

    if (!capacity.available) {
      throw new ApiError(409, undefined, 'CAPACITY_FULL', capacity.message, capacity.alternativeTimes)
    }

    const id = `BK-DEMO-${db.seq++}`
    const created: CitizenBooking = {
      id,
      reference: id,
      status: 'REQUESTED',
      revision: 1,
      executionVersion: 0,
      patientName: String(body?.patientName ?? 'ผู้ป่วยสาธิต'),
      requesterName: String(body?.requesterName ?? body?.patientName ?? 'ผู้จองสาธิต'),
      contactPhone: String(body?.contactPhone ?? '080-000-0000'),
      bookingFor: body?.bookingFor === 'other' ? 'other' : 'self',
      relationship: typeof body?.relationship === 'string' ? body.relationship : null,
      villageId: String(body?.villageId ?? db.villages[0].id),
      direction: tripDirection(body?.direction),
      hospitalId: hospital.id,
      hospitalName: hospital.name,
      hospitalLocationId: hospital.location_id,
      hospitalLatitude: db.hospitals.find(h => h.id === hospital.id)?.latitude,
      hospitalLongitude: db.hospitals.find(h => h.id === hospital.id)?.longitude,
      depotLocationId: db.settings.id,
      pickupAddress: String(body?.pickupAddress ?? 'ต.บ้านกลาง อ.เมืองลำพูน'),
      // Address-only requests have no point until a dispatcher verifies one during approval (as the real API does).
      latitude: body?.pickupMethod === 'address' ? null : Number(body?.latitude ?? BAN_KLANG_DEPOT.latitude),
      longitude: body?.pickupMethod === 'address' ? null : Number(body?.longitude ?? BAN_KLANG_DEPOT.longitude),
      landmark: String(body?.landmark ?? ''),
      mobility: String(body?.mobility ?? 'standard'),
      assistance: Array.isArray(body?.assistance) ? (body.assistance as string[]) : [],
      appointmentAt,
      submittedAt: new Date().toISOString(),
      patientProfileId: typeof body?.patientProfileId === 'string' ? body.patientProfileId : null,
      vehicleId: null,
      driverId: null,
      startedAt: null,
      incidentOpen: false,
      resourceHold: false,
      scheduleReviewRequired: false,
      originName: db.settings.name,
      schedule: null,
      proposedSchedule: null,
    }
    db.bookings.unshift(created)
    saveDb(db)
    return created as T
  }

  // --- Booking Detail & Lifecycle Commands ---
  if (pathname.startsWith('/bookings/')) {
    const rest = pathname.slice('/bookings/'.length).split('/')
    const bookingId = decodeURIComponent(rest[0] || '')
    const action = rest[1] || ''
    if (role === 'citizen' && (bookingId.startsWith('BK-SEED-') || bookingId.startsWith('BK-CSV-'))) {
      throw new ApiError(403)
    }
    const allBookings = mergeWithOverlayBookings(db)
    let booking = db.bookings.find(b => b.id === bookingId)
    if (!booking) {
      const fromOverlay = allBookings.find(b => b.id === bookingId)
      if (fromOverlay) {
        booking = { ...fromOverlay }
        db.bookings.push(booking)
      }
    }
    if (!booking) throw new ApiError(404)

    if (!action && !isPost) {
      return booking as T
    }

    if (action === 'review') {
      const history = db.verifications[booking.id] ?? []
      return {
        latestId: history[0]?.id ?? null,
        duplicates: [],
        history,
        nextCursor: null,
        capacityDecision: null,
      } as T
    }

    if (action === 'verification' && isPost) {
      const list = db.verifications[booking.id] ?? []
      const entry: DemoVerificationEntry = {
        id: `VER-DEMO-${db.seq++}`,
        outcome: String(body?.outcome ?? 'confirmed'),
        notes: String(body?.notes ?? ''),
        recordedAt: new Date().toISOString(),
        actor: 'เจ้าหน้าที่จัดรถ (โหมดสาธิต)',
        correctsId: typeof body?.correctsId === 'string' ? body.correctsId : null,
      }
      db.verifications[booking.id] = [entry, ...list]
      saveDb(db)
      return entry as T
    }

    if ((action === 'schedule' || action === 'assignment' || action === 'modification' || action === 'configuration-preview') && isPost) {
      const vehicleId = String(body?.vehicleId || booking.vehicleId || db.vehicles.find(v => v.active)?.id || '')
      const driverId = String(body?.driverId || booking.driverId || db.drivers.find(d => d.active)?.id || '')
      const vehicle = db.vehicles.find(v => v.id === vehicleId)
      const driver = db.drivers.find(d => d.id === driverId)
      if (!vehicle || !vehicle.active || vehicle.held) {
        throw new ApiError(409, undefined, 'RESOURCE_UNAVAILABLE', 'รถที่เลือกไม่พร้อมใช้งาน')
      }
      if (!driver || !driver.active || driver.held) {
        throw new ApiError(409, undefined, 'RESOURCE_UNAVAILABLE', 'คนขับที่เลือกไม่พร้อมใช้งาน')
      }

      const changed = (body?.bookingChanges as { appointmentAt?: string } | undefined)?.appointmentAt
      if (changed) {
        if (bangkokDateFromMs(Date.parse(changed)) > lastBookingDate()) throw new ApiError(422, undefined, 'BOOKING_TOO_FAR')
        if (Date.parse(changed) <= Date.now()) throw new ApiError(422, undefined, 'APPOINTMENT_TOO_SOON')
        // Only this copy is changed until every check below passes and saveDb runs.
        booking.appointmentAt = changed
      }
      const win = computeBackwardBlockedWindow(booking.appointmentAt, { hospitalName: booking.hospitalName, direction: booking.direction })!
      const waitMin = Number(body?.pickupWaitingMinutes ?? 0) || 0
      const toHome = booking.direction === 'TO_HOME'
      const newStartMs = win.startMs - (toHome ? 0 : waitMin * 60_000)
      const newEndMs = win.endMs + (toHome ? waitMin * 60_000 : 0)
      const overlaps: ScheduleOverlap['trips'] = []

      for (const peer of allBookings) {
        if (peer.id === booking.id || ['CANCELLED', 'REJECTED', 'ABORTED', 'COMPLETED'].includes(peer.status)) continue
        const sameVehicle = peer.vehicleId === vehicleId
        const sameDriver = peer.driverId === driverId
        if (!sameVehicle && !sameDriver) continue
        if (peer.incidentOpen) {
          throw new ApiError(
            409,
            undefined,
            'RESOURCE_INCIDENT_HOLD',
            `ไม่สามารถมอบหมายได้: ${sameVehicle ? 'รถรับส่ง' : 'คนขับ'}มีเหตุขัดข้องค้างอยู่ในงาน ${peer.reference}`,
          )
        }
        const peerSchedule = peer.schedule ?? peer.proposedSchedule
        if (!peerSchedule && !['ASSIGNED', 'PICKING_UP', 'PICKED_UP', 'IN_TRANSIT', 'SCHEDULED'].includes(peer.status)) continue
        const peerWin = computeBackwardBlockedWindow(peer.appointmentAt, {
          hospitalName: peer.hospitalName,
          existingSchedule: peerSchedule,
          direction: peer.direction,
        })
        const appointmentGap = Math.abs(Date.parse(peer.appointmentAt) - Date.parse(booking.appointmentAt))
        if (peerWin && appointmentGap >= 60 * 60_000 && newStartMs < peerWin.endMs && newEndMs > peerWin.startMs) {
          overlaps.push({ id: peer.id, reference: peer.reference, direction: peer.direction, patientName: peer.patientName, appointmentAt: peer.appointmentAt,
            departureAt: peerWin.departureAt, pickupAt: peerWin.pickupAt, arrivalAt: peerWin.arrivalAt, sharesVehicle: sameVehicle, sharesDriver: sameDriver })
        } else if (appointmentGap < 60 * 60_000) {
          const who = sameVehicle && sameDriver ? 'รถรับส่งและคนขับ' : sameVehicle ? 'รถรับส่ง' : 'คนขับ'
          throw new ApiError(
            409,
            undefined,
            'RESOURCE_TIME_CONFLICT',
            `เวลานัดห่างจากงาน ${peer.reference} ไม่ถึง 1 ชั่วโมง — ${who}ไม่ว่างในช่วงเวลานี้`,
          )
        }
      }

      const accepted = Array.isArray(body?.acceptOverlaps) ? body.acceptOverlaps : []
      if (['assignment', 'modification'].includes(action!) && overlaps.some(trip => !accepted.includes(trip.id))) {
        const planned = { departureAt: new Date(newStartMs).toISOString(), pickupAt: win.pickupAt, arrivalAt: new Date(newEndMs).toISOString() }
        throw new ApiError(409, undefined, 'SCHEDULE_OVERLAP', undefined, undefined, { code: 'SCHEDULE_OVERLAP', schedule: planned, trips: overlaps, freeVehicleIds: [], freeDriverIds: [] })
      }
      const scheduleObj = {
        departureAt: new Date(newStartMs).toISOString(),
        pickupAt: win.pickupAt,
        arrivalAt: new Date(newEndMs).toISOString(),
        readyAt: win.freeAt,
        pickupWaitingMinutes: waitMin,
        originLocationId: String(body?.originLocationId || db.settings.id),
        originKind: String(body?.originKind || 'depot'),
        ...(typeof body?.previousBookingId === 'string' && body.previousBookingId.trim()
          ? { previousBookingId: body.previousBookingId.trim() }
          : {}),
      }

      if (action === 'configuration-preview') {
        return {
          configurationRevision: db.configurationRevision,
          schedule: { ...scheduleObj, vehicleId, driverId },
        } as T
      }

      booking.vehicleId = vehicleId
      booking.driverId = driverId
      booking.vehicleName = `${vehicle.name} · ${vehicle.plate}`
      booking.revision += 1

      if (action === 'schedule') {
        booking.status = 'SCHEDULED'
        booking.proposedSchedule = { ...scheduleObj, vehicleId, driverId }
      } else {
        booking.status = 'ASSIGNED'
        booking.schedule = scheduleObj
        booking.proposedSchedule = null
      }
      saveDb(db)
      return booking as T
    }

    if (action === 'destination-preview' && isPost) {
      const hosp = db.hospitals.find(h => h.id === body?.hospitalId) ?? db.hospitals[0]
      const win = computeBackwardBlockedWindow(booking.appointmentAt, { hospitalName: hosp.name })!
      return {
        hospitalName: hosp.name,
        arrivalAt: win.arrivalAt,
        readyAt: win.freeAt,
        latenessSeconds: 0,
        appointmentLatenessSeconds: 0,
      } as T
    }

    if (action === 'destination' && isPost) {
      const hosp = db.hospitals.find(h => h.id === body?.hospitalId) ?? db.hospitals[0]
      booking.hospitalId = hosp.id
      booking.hospitalName = hosp.name
      booking.hospitalLocationId = hosp.location_id
      booking.revision += 1
      saveDb(db)
      return booking as T
    }

    if (action === 'commands' && isPost) {
      const cmd = (body?.command ?? {}) as { type?: string; reason?: string; targetStatus?: string; pickup?: { latitude: number; longitude: number } }
      booking.revision += 1
      switch (cmd.type) {
        case 'APPROVE':
          // Coordinates stay optional for a typed address (FR-010).
          if (cmd.pickup && (booking.latitude == null || booking.longitude == null)) {
            booking.latitude = cmd.pickup.latitude
            booking.longitude = cmd.pickup.longitude
          }
          booking.status = 'APPROVED'
          break
        case 'UNDO_APPROVE':
          if (booking.status !== 'APPROVED') throw new ApiError(409, undefined, 'conflict', 'Approval can no longer be undone')
          booking.status = 'REQUESTED'
          break
        case 'REJECT':
          booking.status = 'REJECTED'
          booking.rejectionReason = cmd.reason || 'ปฏิเสธคำขอ'
          break
        case 'CANCEL':
          booking.status = 'CANCELLED'
          if (role === 'dispatcher' && cmd.reason) booking.cancellationReason = cmd.reason
          break
        case 'START_TRIP':
          booking.startedAt = new Date().toISOString()
          booking.executionVersion += 1
          break
        case 'DEPART_ORIGIN':
          booking.status = 'PICKING_UP'
          booking.executionVersion += 1
          break
        case 'CONFIRM_PICKUP':
          booking.status = 'PICKED_UP'
          booking.executionVersion += 1
          break
        case 'DEPART_FOR_HOSPITAL':
          booking.status = 'IN_TRANSIT'
          booking.executionVersion += 1
          break
        case 'CONFIRM_HANDOVER':
          booking.status = 'COMPLETED'
          booking.executionVersion += 1
          break
        case 'FAILED_PICKUP':
        case 'REPORT_FAILED_PICKUP':
          booking.status = 'CANCELLED'
          booking.resourceHold = true
          booking.incidentReason = cmd.reason || 'ไม่สามารถรับผู้ป่วยได้'
          booking.incidentReportedAt = new Date().toISOString()
          if (booking.vehicleId) {
            const v = db.vehicles.find(item => item.id === booking.vehicleId)
            if (v) v.held = true
          }
          if (booking.driverId) {
            const d = db.drivers.find(item => item.id === booking.driverId)
            if (d) d.held = true
          }
          booking.executionVersion += 1
          break
        case 'REPORT_INCIDENT':
          booking.incidentOpen = true
          booking.resourceHold = true
          booking.incidentReason = cmd.reason || 'รายงานเหตุขัดข้องระหว่างปฏิบัติงาน'
          booking.incidentReportedAt = new Date().toISOString()
          if (booking.vehicleId) {
            const v = db.vehicles.find(item => item.id === booking.vehicleId)
            if (v) v.held = true
          }
          if (booking.driverId) {
            const d = db.drivers.find(item => item.id === booking.driverId)
            if (d) d.held = true
          }
          booking.executionVersion += 1
          break
        case 'RESOLVE_INCIDENT':
          booking.incidentOpen = false
          booking.resourceHold = false
          booking.incidentReason = null
          booking.incidentReportedAt = null
          if (booking.vehicleId) {
            const v = db.vehicles.find(item => item.id === booking.vehicleId)
            if (v) v.held = false
          }
          if (booking.driverId) {
            const d = db.drivers.find(item => item.id === booking.driverId)
            if (d) d.held = false
          }
          break
        case 'ABORT':
          booking.status = 'ABORTED'
          booking.incidentOpen = false
          break
        case 'CORRECT_MILESTONE':
          if (cmd.targetStatus) booking.status = cmd.targetStatus
          break
        default:
          break
      }
      saveDb(db)
      return booking as T
    }
  }

  if (pathname === '/driver/future') {
    const driverId = driverIdFromToken(options.token, db)
    const today = bangkokDateFromMs(Date.now())
    // Same booking shape as today's work (read-only on the driver screen until the trip day).
    const bookings = mergeWithOverlayBookings(db)
      .filter(b => driverId && b.driverId === driverId && b.status === 'ASSIGNED' && !b.startedAt && b.schedule &&
        bangkokDateFromMs(Date.parse(b.schedule.departureAt)) > today)
      .sort((a, b) => Date.parse(a.schedule!.departureAt) - Date.parse(b.schedule!.departureAt))
    return { bookings, nextCursor: null } as T
  }

  // --- Driver History ---
  if (pathname === '/driver/history') {
    const driverId = driverIdFromToken(options.token, db)
    const allBookings = mergeWithOverlayBookings(db)
    const history = allBookings
      .filter(b => b.driverId === driverId && ['COMPLETED', 'CANCELLED', 'ABORTED'].includes(b.status))
      .sort((a, b) => Date.parse(b.appointmentAt) - Date.parse(a.appointmentAt))
      .map(b => {
        // Same minimized shape as the API: outcome, places and times, no patient name, contact or address.
        const village = db.villages.find(v => v.id === b.villageId)
        const done = b.status === 'COMPLETED'
        return {
          id: b.id,
          reference: b.reference,
          direction: b.direction,
          status: b.status,
          appointmentAt: b.appointmentAt,
          villageNumber: village?.number,
          villageName: village?.name,
          hospitalName: b.hospitalName || SUPPORTED_HOSPITALS[0].name,
          vehicleName: b.vehicleName ?? null,
          originName: b.originName ?? null,
          plannedDepartureAt: b.schedule?.departureAt ?? null,
          plannedPickupAt: b.schedule?.pickupAt ?? null,
          plannedArrivalAt: b.schedule?.arrivalAt ?? null,
          startedAt: b.startedAt ?? null,
          departedAt: done ? b.schedule?.departureAt ?? null : null,
          pickedUpAt: done ? b.schedule?.pickupAt ?? null : null,
          handoverAt: done ? b.schedule?.arrivalAt ?? null : null,
          endedAt: null,
          endReason: b.status === 'CANCELLED' ? ((b as typeof b & { incidentReason?: string | null }).incidentReason ? 'pickup_failed' : 'staff_cancelled') : b.status === 'ABORTED' ? 'incident' : null,
        }
      })
    return { bookings: history, nextCursor: null, hasMore: false } as T
  }

  // --- Alerts & Notification Queues ---
  if (pathname.startsWith('/dispatcher-alerts')) {
    return { alerts: [], unread: 0, nextCursor: null } as T
  }

  if (pathname.startsWith('/notification-failures') || pathname.startsWith('/admin/notification-failures')) {
    return {
      failures: [],
      total: 0,
      pending: 0,
      nextCursor: null,
      service: { configured: false, deliveryEnabled: false },
    } as T
  }

  const releaseResource = (kind: string, id: string, locationId?: unknown) => {
    const list = kind === 'vehicles' ? db.vehicles : db.drivers
    const res = list.find(item => item.id === id)
    if (res) {
      res.held = false
      if (typeof locationId === 'string') res.locationId = locationId
      res.revision += 1
      for (const b of db.bookings) {
        if (!b.resourceHold) continue
        const matches = (kind === 'vehicles' && b.vehicleId === id) || (kind === 'drivers' && b.driverId === id)
        if (!matches) continue
        const vHeld = b.vehicleId ? Boolean(db.vehicles.find(v => v.id === b.vehicleId)?.held) : false
        const dHeld = b.driverId ? Boolean(db.drivers.find(d => d.id === b.driverId)?.held) : false
        if (!vHeld && !dHeld) {
          b.resourceHold = false
          b.revision += 1
        }
      }
    }
  }
  if (pathname === '/resources/ready' && isPost) {
    for (const item of (body?.resources as { kind: string; id: string }[] | undefined) ?? []) releaseResource(item.kind, item.id, db.settings.id)
    saveDb(db)
    return { confirmed: [] } as T
  }
  if (pathname.startsWith('/resources/') && pathname.endsWith('/readiness') && isPost) {
    const parts = pathname.split('/')
    releaseResource(parts[2], decodeURIComponent(parts[3] || ''), body?.locationId)
    saveDb(db)
    return { ok: true } as T
  }

  // --- Admin Endpoints ---
  if (pathname === '/admin/accounts' && !isPost) {
    // Seeded demo accounts count as used; ones added in the demo can be deleted until linked to a driver.
    const linked = (id: string) => db.drivers.some(d => d.accountId === id && !d.deleted)
    return { accounts: db.accounts.filter(a => !a.deleted).map(a => ({ ...a, used: !a.id.startsWith('USR-DEMO-') || db.drivers.some(d => d.accountId === a.id), linkedDriver: linked(a.id) })) } as T
  }

  // Mirrors POST /api/admin/accounts/:id/delete.
  if (pathname.startsWith('/admin/accounts/') && pathname.endsWith('/delete') && isPost) {
    const id = decodeURIComponent(pathname.slice('/admin/accounts/'.length, -'/delete'.length))
    const acc = db.accounts.find(a => a.id === id)
    if (!acc) throw new ApiError(404)
    if (acc.deleted) throw new ApiError(404)
    if (db.drivers.some(d => d.accountId === id && !d.deleted)) throw new ApiError(409, undefined, 'ACCOUNT_LINKED_DRIVER')
    const historyKept = !id.startsWith('USR-DEMO-') || db.drivers.some(d => d.accountId === id)
    if (historyKept) { acc.deleted = true; acc.active = false } else db.accounts = db.accounts.filter(a => a.id !== id)
    recordAudit(db, { action: 'DELETE_STAFF_ACCOUNT', entityType: 'staff_account', entityId: id, actor: 'ผู้ดูแลระบบ (สาธิต)', reason: String(body?.reason ?? ''), before: acc })
    saveDb(db)
    return { id, deleted: true, historyKept } as T
  }

  if ((pathname === '/admin/accounts' || pathname.startsWith('/admin/accounts/')) && isPost) {
    const existingId = pathname.startsWith('/admin/accounts/') ? decodeURIComponent(pathname.slice('/admin/accounts/'.length)) : null
    if (existingId) {
      const acc = db.accounts.find(a => a.id === existingId)
      if (!acc) throw new ApiError(404)
      const before = { ...acc }
      if (typeof body?.name === 'string') acc.name = body.name
      if (typeof body?.username === 'string') acc.username = body.username
      if (body?.role === 'admin' || body?.role === 'dispatcher' || body?.role === 'driver') acc.role = body.role
      if (typeof body?.active === 'boolean') acc.active = body.active
      acc.revision += 1
      recordAudit(db, { action: 'UPDATE_STAFF_ACCOUNT', entityType: 'staff_account', entityId: acc.id, actor: 'ผู้ดูแลระบบ (สาธิต)', reason: String(body?.reason ?? ''), before, after: acc })
      saveDb(db)
      return acc as T
    }
    const created: StaffAccount = {
      id: `USR-DEMO-${db.seq++}`,
      name: String(body?.name ?? 'เจ้าหน้าที่ใหม่'),
      username: String(body?.username ?? `staff${db.seq}`),
      role: (body?.role === 'admin' || body?.role === 'driver' ? body.role : 'dispatcher'),
      active: body?.active !== false,
      revision: 1,
    }
    db.accounts.push(created)
    recordAudit(db, { action: 'CREATE_STAFF_ACCOUNT', entityType: 'staff_account', entityId: created.id, actor: 'ผู้ดูแลระบบ (สาธิต)', reason: String(body?.reason ?? ''), after: created })
    saveDb(db)
    return created as T
  }

  if (pathname.startsWith('/admin/resources/') && isPost) {
    const parts = pathname.split('/')
    const kind = parts[3] as 'vehicles' | 'drivers'
    const resourceId = parts[4] ? decodeURIComponent(parts[4]) : null
    const sub = parts[5]

    if (sub === 'daily-hours' && kind === 'drivers' && resourceId) {
      const driver = db.drivers.find(r => r.id === resourceId)
      if (!driver) throw new ApiError(404)
      const clear = body?.clear === true
      const startTime = clear ? null : String(body?.startTime ?? ''), endTime = clear ? null : String(body?.endTime ?? '')
      if (!clear && !(endTime! > startTime!)) throw new ApiError(400)
      const before = { startTime: driver.dailyStartTime ?? null, endTime: driver.dailyEndTime ?? null }
      const now = Date.now(), today = new Date(now + 7 * 3600000).toISOString().slice(0, 10)
      const upcoming = db.windows.filter(w => w.driverId === resourceId && w.dailyOn && Date.parse(w.startsAt) > now)
      if (clear) db.windows = db.windows.filter(w => !upcoming.includes(w))
      else for (const w of upcoming) { w.startsAt = `${w.dailyOn}T${startTime}:00+07:00`; w.endsAt = `${w.dailyOn}T${endTime}:00+07:00` }
      let created = 0
      if (!clear) for (let index = 0; index < 60; index++) {
        const day = new Date(Date.parse(today) + index * 86400000).toISOString().slice(0, 10)
        const startsAt = `${day}T${startTime}:00+07:00`, endsAt = `${day}T${endTime}:00+07:00`
        if (Date.parse(endsAt) <= now || db.daysOff?.some(off => off.driverId === resourceId && off.date === day) || db.windows.some(w => w.driverId === resourceId && (w.dailyOn === day || (Date.parse(w.startsAt) <= Date.parse(startsAt) && Date.parse(w.endsAt) >= Date.parse(endsAt))))) continue
        db.windows.push({ id: `win-demo-${db.seq++}`, vehicleId: null, driverId: resourceId, startsAt, endsAt, revision: 1, dailyOn: day })
        created++
      }
      driver.dailyStartTime = startTime; driver.dailyEndTime = endTime; driver.revision = (driver.revision ?? 1) + 1
      const after = { startTime, endTime, changed: upcoming.length, created, kept: 0 }
      recordAudit(db, { action: 'SET_DAILY_HOURS', entityType: kind, entityId: resourceId, actor: 'ผู้ดูแลระบบ (สาธิต)', reason: String(body?.reason ?? ''), before, after })
      saveDb(db)
      return { driverId: resourceId, ...after, resourceRevision: driver.revision } as T
    }

    // FR-055 days off by date, mirroring POST /api/admin/resources/drivers/:id/days-off[/remove].
    if (sub === 'days-off' && kind === 'drivers' && resourceId) {
      const driver = db.drivers.find(r => r.id === resourceId)
      if (!driver) throw new ApiError(404)
      const remove = parts[6] === 'remove'
      const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10)
      const last = new Date(Date.parse(`${today}T00:00:00Z`) + 59 * 86400000).toISOString().slice(0, 10)
      const dates = Array.isArray(body?.dates) ? (body.dates as unknown[]) : []
      if (!dates.length || dates.some(day => typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < today || day > last)) throw new ApiError(400)
      const reason = String(body?.reason ?? '')
      db.daysOff ??= []
      const done: string[] = [], skipped: string[] = []
      for (const day of [...(dates as string[])].sort()) {
        const offList: DayOff[] = db.daysOff
        const existing: DayOff | undefined = offList.find(off => off.driverId === resourceId && off.date === day)
        if (remove ? !existing : existing) { skipped.push(day); continue }
        if (remove) {
          db.daysOff = offList.filter(off => off !== existing)
          if (driver.dailyStartTime && driver.dailyEndTime && !db.windows.some(w => w.driverId === resourceId && w.dailyOn === day))
            db.windows.push({ id: `win-demo-${db.seq++}`, vehicleId: null, driverId: resourceId, startsAt: `${day}T${driver.dailyStartTime}:00+07:00`, endsAt: `${day}T${driver.dailyEndTime}:00+07:00`, revision: 1, dailyOn: day })
        } else {
          db.windows = db.windows.filter(w => !(w.driverId === resourceId && w.dailyOn === day))
          db.daysOff.push({ id: `off-demo-${db.seq++}`, driverId: resourceId, date: day, reason })
        }
        done.push(day)
        recordAudit(db, { action: remove ? 'REMOVE_DAY_OFF' : 'SET_DAY_OFF', entityType: kind, entityId: resourceId, actor: 'ผู้ดูแลระบบ (สาธิต)', reason, after: { date: day } })
      }
      driver.revision = (driver.revision ?? 1) + 1
      saveDb(db)
      return { driverId: resourceId, [remove ? 'removed' : 'added']: done, blocked: [], skipped, resourceRevision: driver.revision } as T
    }

    // Mirrors POST /api/admin/resources/:kind/:id/delete: only a record never used in a booking.
    if (sub === 'delete' && resourceId) {
      const list = kind === 'vehicles' ? db.vehicles : db.drivers
      const item = list.find(r => r.id === resourceId)
      if (!item) throw new ApiError(404)
      if (demoResourceUse(db, kind, resourceId, true)) throw new ApiError(409, undefined, 'RESOURCE_UNFINISHED_WORK')
      const historyKept = demoResourceUsed(db, kind, resourceId)
      if (historyKept) { item.deleted = true; item.active = false; if (kind === 'drivers') item.rosterActive = false }
      else if (kind === 'vehicles') db.vehicles = db.vehicles.filter(r => r.id !== resourceId)
      else db.drivers = db.drivers.filter(r => r.id !== resourceId)
      if (kind === 'drivers') db.daysOff = (db.daysOff ?? []).filter(off => off.driverId !== resourceId)
      db.windows = db.windows.filter(w => w.vehicleId !== resourceId && w.driverId !== resourceId)
      recordAudit(db, { action: 'DELETE_RESOURCE', entityType: kind, entityId: resourceId, actor: 'ผู้ดูแลระบบ (สาธิต)', reason: String(body?.reason ?? ''), before: item })
      saveDb(db)
      return { id: resourceId, deleted: true, historyKept } as T
    }

    if (sub === 'windows' && resourceId) {
      const win: AvailabilityWindow = {
        id: `win-demo-${db.seq++}`,
        vehicleId: kind === 'vehicles' ? resourceId : null,
        driverId: kind === 'drivers' ? resourceId : null,
        startsAt: String(body?.startsAt ?? '2026-01-01T06:00:00+07:00'),
        endsAt: String(body?.endsAt ?? '2028-12-31T16:00:00+07:00'),
        revision: 1,
      }
      db.windows.push(win)
      recordAudit(db, { action: 'CREATE_AVAILABILITY', entityType: kind, entityId: resourceId, actor: 'ผู้ดูแลระบบ (สาธิต)', reason: String(body?.reason ?? ''), after: win })
      saveDb(db)
      return win as T
    }

    const list = kind === 'vehicles' ? db.vehicles : db.drivers
    if (resourceId) {
      const item = list.find(r => r.id === resourceId)
      if (!item) throw new ApiError(404)
      const before = { ...item }
      if (typeof body?.name === 'string') item.name = body.name
      if (typeof body?.plate === 'string') item.plate = body.plate
      if (typeof body?.vehicleType === 'string') item.vehicleType = body.vehicleType
      if (typeof body?.phone === 'string') item.phone = body.phone
      if (typeof body?.userId === 'string') item.accountId = body.userId
      if (Array.isArray(body?.capabilities)) item.capabilities = body.capabilities as string[]
      if (typeof body?.active === 'boolean') {
        item.active = body.active
        if (kind === 'drivers') item.rosterActive = body.active
      }
      item.revision += 1
      recordAudit(db, { action: 'UPDATE_RESOURCE', entityType: kind, entityId: item.id, actor: 'ผู้ดูแลระบบ (สาธิต)', reason: String(body?.reason ?? ''), before, after: item })
      saveDb(db)
      return { [kind === 'vehicles' ? 'vehicle' : 'driver']: item } as T
    }

    const created: AdminResource = {
      id: `${kind === 'vehicles' ? 'demo-vehicle' : 'demo-driver'}-${db.seq++}`,
      name: String(body?.name ?? (kind === 'vehicles' ? 'รถรับส่งใหม่' : 'คนขับใหม่')),
      plate: typeof body?.plate === 'string' ? body.plate : undefined,
      vehicleType: typeof body?.vehicleType === 'string' ? body.vehicleType : undefined,
      phone: typeof body?.phone === 'string' ? body.phone : undefined,
      accountId: typeof body?.userId === 'string' ? body.userId : undefined,
      active: body?.active !== false,
      rosterActive: kind === 'drivers' ? body?.active !== false : undefined,
      held: false,
      capabilities: Array.isArray(body?.capabilities) ? (body.capabilities as string[]) : ['standard'],
      revision: 1,
      locationId: String(db.settings.id),
      availableAt: new Date().toISOString(),
    }
    list.push(created)
    if (kind === 'drivers') {
      // FR-055: every driver works the service hours.
      created.dailyStartTime = db.settings.opensAt; created.dailyEndTime = db.settings.closesAt
      const now = Date.now(), today = new Date(now + 7 * 3600000).toISOString().slice(0, 10)
      for (let index = 0; index < 60; index++) {
        const day = new Date(Date.parse(today) + index * 86400000).toISOString().slice(0, 10)
        const startsAt = `${day}T${db.settings.opensAt}:00+07:00`, endsAt = `${day}T${db.settings.closesAt}:00+07:00`
        if (Date.parse(endsAt) > now) db.windows.push({ id: `win-demo-${db.seq++}`, vehicleId: null, driverId: created.id, startsAt, endsAt, revision: 1, dailyOn: day })
      }
    }
    recordAudit(db, { action: 'CREATE_RESOURCE', entityType: kind, entityId: created.id, actor: 'ผู้ดูแลระบบ (สาธิต)', reason: String(body?.reason ?? ''), after: created })
    saveDb(db)
    return { [kind === 'vehicles' ? 'vehicle' : 'driver']: created } as T
  }

  if (pathname === '/admin/availability' && !isPost) {
    const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10)
    return { windows: db.windows, daysOff: (db.daysOff ?? []).filter(off => off.date >= today).sort((a, b) => a.date.localeCompare(b.date)) } as T
  }

  if (pathname.startsWith('/admin/availability/') && isPost) {
    const parts = pathname.split('/')
    const winId = decodeURIComponent(parts[3] || '')
    const retire = parts[4] === 'retire'
    if (retire) {
      db.windows = db.windows.filter(w => w.id !== winId)
      recordAudit(db, { action: 'RETIRE_AVAILABILITY', entityType: 'settings', entityId: winId, actor: 'ผู้ดูแลระบบ (สาธิต)', reason: String(body?.reason ?? '') })
    } else {
      const win = db.windows.find(w => w.id === winId)
      if (win) {
        if (typeof body?.startsAt === 'string') win.startsAt = body.startsAt
        if (typeof body?.endsAt === 'string') win.endsAt = body.endsAt
        win.revision += 1
        recordAudit(db, { action: 'UPDATE_AVAILABILITY', entityType: 'settings', entityId: winId, actor: 'ผู้ดูแลระบบ (สาธิต)', reason: String(body?.reason ?? ''), after: win })
      }
    }
    saveDb(db)
    return { ok: true } as T
  }

  if (pathname === '/admin/audit') {
    return { events: db.auditEvents } as T
  }

  // Mirrors GET /api/admin/trips: no patient name, contact, pickup or notes.
  if (pathname === '/admin/trips') {
    const query = new URLSearchParams(rawPath.split('?')[1] ?? '')
    const month = query.get('month') ?? '', wanted = query.get('status')?.split(',').filter(Boolean) ?? []
    const local = (iso: string) => new Date(Date.parse(iso) + 7 * 3600000).toISOString().slice(0, 7)
    const inMonth = mergeWithOverlayBookings(db).filter(b => local(b.appointmentAt) === month)
    const counts: Record<string, number> = {}
    for (const b of inMonth) counts[b.status] = (counts[b.status] ?? 0) + 1
    const trips = inMonth
      .filter(b => !wanted.length || wanted.includes(b.status))
      .sort((a, b) => b.appointmentAt.localeCompare(a.appointmentAt))
      .map(b => {
        const village = db.villages.find(v => v.id === b.villageId)
        const vehicle = db.vehicles.find(v => v.id === b.vehicleId)
        const driver = db.drivers.find(d => d.id === b.driverId)
        return { id: b.id, reference: b.reference, direction: b.direction, status: b.status, appointmentAt: b.appointmentAt, startedAt: b.startedAt ?? null, handoverAt: null,
          villageNumber: village?.number ?? 0, villageName: village?.name ?? '', hospitalName: b.hospitalName ?? '',
          vehicleName: vehicle?.name ?? null, vehiclePlate: vehicle?.plate ?? null, driverName: driver?.name ?? null,
          endReason: b.status === 'CANCELLED' ? 'requester_cancelled' : b.status === 'REJECTED' ? 'not_eligible' : b.status === 'ABORTED' ? 'incident' : null }
      })
    return { trips, counts, nextCursor: null } as T
  }

  if (pathname === '/admin/summary') {
    const allBookings = mergeWithOverlayBookings(db)
    const counts = new Map<string, number>()
    for (const b of allBookings) {
      counts.set(b.status, (counts.get(b.status) ?? 0) + 1)
    }
    return {
      statuses: Array.from(counts.entries()).map(([status, count]) => ({ status, count })),
    } as T
  }

  if (pathname === '/admin/service-data' && !isPost) {
    return {
      hospitals: db.hospitals,
      villages: db.villages,
      settings: { ...db.settings, contactPhone: db.settings.contactPhone ?? '053555000', contactPhoneSource: db.settings.contactPhone ? 'settings' : 'deployment' },
      closures: db.closures,
      pendingReviewCount: 0,
    } as T
  }

  if (pathname === '/admin/booking-limit' && isPost) {
    const bookingsPerHour = Number(body?.bookingsPerHour)
    if (!Number.isInteger(bookingsPerHour) || bookingsPerHour < 1 || bookingsPerHour > 20) throw new ApiError(400)
    const before = { bookingsPerHour: db.settings.bookingsPerHour ?? 1 }
    db.settings.bookingsPerHour = bookingsPerHour
    db.settings.revision += 1
    recordAudit(db, { action: 'UPDATE_BOOKING_LIMIT', entityType: 'booking_limit', actor: 'ผู้ดูแลระบบ (สาธิต)', reason: '', before, after: { bookingsPerHour } })
    saveDb(db)
    return { bookingsPerHour, affectedCount: 0 } as T
  }

  if (pathname === '/admin/contact-phone' && isPost) {
    const digits = String(body?.contactPhone ?? '').replace(/[\s-]/g, '').replace(/^\+66/, '0')
    if (!/^0[0-9]{8,9}$/.test(digits)) throw new ApiError(400, 'contactPhone', 'INVALID_CONTACT_PHONE', 'Contact phone must be a Thai mobile (10 digits) or landline (9 digits) number')
    db.settings.contactPhone = digits
    db.settings.revision += 1
    recordAudit(db, { action: 'UPDATE_CONTACT_PHONE', entityType: 'contact_phone', actor: 'ผู้ดูแลระบบ (สาธิต)', reason: String(body?.reason ?? '') })
    saveDb(db)
    return { contactPhone: digits, affectedCount: 0 } as T
  }

  if (pathname.startsWith('/admin/service-data') && isPost) {
    if (pathname.includes('/depot') || pathname.includes('/settings')) {
      if (typeof body?.name === 'string') {
        db.settings.name = body.name
        db.settings.center = body.name
      }
      if (typeof body?.latitude === 'number') db.settings.latitude = body.latitude
      if (typeof body?.longitude === 'number') db.settings.longitude = body.longitude
      db.settings.revision += 1
      db.configurationRevision += 1
    } else if (/\/closures\/[^/]+\/delete$/.test(pathname)) {
      const date = pathname.split('/').at(-2)
      db.closures = db.closures.filter(row => row.date !== date)
    } else if (pathname.includes('/closures')) {
      db.closures.push({
        id: `cls-demo-${db.seq++}`,
        date: String(body?.date ?? ''),
        reason: String(body?.reason ?? ''),
        active: body?.active !== false,
        revision: 1,
      })
    }
    recordAudit(db, { action: 'UPDATE_SERVICE_SETTINGS', entityType: 'settings', actor: 'ผู้ดูแลระบบ (สาธิต)', reason: String(body?.reason ?? '') })
    saveDb(db)
    return { affectedCount: 0 } as T
  }

  if (pathname === '/admin/seed-import' && isPost) {
    const incoming = Array.isArray(body?.bookings) ? (body.bookings as Booking[]) : []
    const replace = body?.replace !== false
    const converted = incoming.map(b => toCitizenBookingFromSeed(b, db))
    if (replace) {
      // Replace previously imported seed/CSV rows while preserving the demo citizen's own bookings and zero-overlap invariant.
      const ownCitizenBookings = db.bookings.filter(b => !isSeedRecordId(b.id))
      const convertedIds = new Set(converted.map(b => b.id))
      db.bookings = enforceZeroOverlapInvariant(
        [...ownCitizenBookings.filter(b => !convertedIds.has(b.id)), ...converted],
        db.vehicles,
        db.drivers,
      )
    } else {
      const ids = new Set(converted.map(b => b.id))
      db.bookings = enforceZeroOverlapInvariant(
        [...db.bookings.filter(b => !ids.has(b.id)), ...converted],
        db.vehicles,
        db.drivers,
      )
    }
    recordAudit(db, {
      action: 'SEED_IMPORT',
      entityType: 'settings',
      actor: 'ผู้ดูแลระบบ (สาธิต)',
      reason: `นำเข้าชุดข้อมูลจำลอง ${converted.length} รายการ`,
    })
    saveDb(db)
    return { ok: true, importedCount: converted.length } as T
  }

  if (pathname === '/admin/seed-reset' && isPost) {
    db.bookings = []
    recordAudit(db, {
      action: 'SEED_RESET',
      entityType: 'settings',
      actor: 'ผู้ดูแลระบบ (สาธิต)',
      reason: 'ล้างข้อมูลการจองจำลองทั้งหมดก่อนส่งมอบระบบ',
    })
    saveDb(db)
    return { ok: true } as T
  }

  // Fallback for unhandled paths in demo mode
  throw new ApiError(404, undefined, 'DEMO_ROUTE_NOT_FOUND', `Unhandled demo route: ${pathname}`)
}

export async function handleDemoApiDownload(
  path: string,
  body: unknown,
): Promise<{ blob: Blob; filename: string }> {
  const db = readDb()
  const allBookings = mergeWithOverlayBookings(db)
  const payload = (body && typeof body === 'object' ? body : {}) as { date?: string; month?: string }

  if (path === '/reports/daily') {
    const targetDate = payload.date || bangkokDateFromMs(Date.now())
    const rows = allBookings.filter(b => bangkokDateFromMs(Date.parse(b.schedule?.pickupAt || b.appointmentAt)) === targetDate)
    const header = ['รหัสงาน', 'ชื่อผู้ป่วย', 'เบอร์ติดต่อ', 'วันนัดหมาย', 'เวลารับ', 'โรงพยาบาล', 'อุปกรณ์', 'รถ', 'คนขับ', 'สถานะ']
    const lines = [
      header.join(','),
      ...rows.map((b: ApiBooking) => {
        const veh = db.vehicles.find(v => v.id === b.vehicleId)
        const drv = db.drivers.find(d => d.id === b.driverId)
        const pickup = b.schedule?.pickupAt ? new Date(Date.parse(b.schedule.pickupAt) + 7 * 3600_000).toISOString().slice(11, 16) : '-'
        return [
          b.reference,
          b.patientName,
          b.contactPhone,
          targetDate,
          pickup,
          b.hospitalName || '',
          mobilityCodeFromLabel(b.mobility),
          veh ? `${veh.name} ${veh.plate}` : '-',
          drv?.name || '-',
          b.status,
        ].map(val => `"${String(val).replace(/"/g, '""')}"`).join(',')
      }),
    ]
    const csv = `\uFEFF${lines.join('\r\n')}`
    return {
      blob: new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
      filename: `daily-manifest-${targetDate}.csv`,
    }
  }

  const targetMonth = payload.month || bangkokDateFromMs(Date.now()).slice(0, 7)
  const rows = allBookings.filter(b => bangkokDateFromMs(Date.parse(b.appointmentAt)).startsWith(targetMonth))
  const byStatus = new Map<string, number>()
  for (const r of rows) byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + 1)
  const csv = `\uFEFFสถานะ,จำนวน\r\n${Array.from(byStatus.entries()).map(([k, v]) => `"${k}",${v}`).join('\r\n')}`
  return {
    blob: new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    filename: `monthly-summary-${targetMonth}.csv`,
  }
}
