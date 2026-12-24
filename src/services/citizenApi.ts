import type { BookingDetails } from './booking'
import { appointmentTimestamp, patientNameWithTitle, relationshipLabels, splitPatientName } from './booking'
import { viewBooking, type ApiBooking, type Catalog } from './dispatcherApi'

export interface CitizenCatalog { hospitals: { id: string; name: string }[]; villages: { id: string; name: string; number: number }[] }
export interface PatientProfile { id: string; patientName: string; contactPhone: string; mobility: string; villageId: string | null; pickupAddress: string; latitude: number | null; longitude: number | null; assistance: string[]; landmark: string }
export const extras = ['ต้องการผู้ช่วยพยุงขึ้น-ลงรถ', 'มีผู้ดูแลเดินทางไปด้วย']
const codes = ['boarding_support', 'caregiver_accompanies']
const mobility: Record<string, string> = { 'เดินได้': 'standard', 'รถเข็น': 'wheelchair', 'เปลนอน': 'stretcher' }
export interface CitizenBooking extends ApiBooking { requesterName: string; villageId: string | null; patientProfileId: string | null; submittedAt?: string; rejectionReason?: string; incidentReason?: string | null; incidentReportedAt?: string | null }
export function citizenBooking(row: CitizenBooking, catalog: CitizenCatalog) {
  const village = catalog.villages.find(v => v.id === row.villageId)
  return { ...viewBooking(row, { ...catalog, vehicles: [], drivers: [], locations: [], depotLocationId: null } as Catalog), reference: row.reference,
    ...(village ? { villageName: `หมู่ ${village.number} ${village.name}` } : {}),
    cancellationLocked: row.cancellationLocked, createdAt: row.submittedAt, rejectionReason: row.rejectionReason }
}
export function canCitizenCancel(row: CitizenBooking | undefined) {
  return !!row && ['REQUESTED', 'APPROVED', 'SCHEDULED', 'ASSIGNED'].includes(row.status) && !row.startedAt && !row.cancellationLocked
}
export function profileFields(draft: BookingDetails) {
  return { patientName: patientNameWithTitle(draft), contactPhone: draft.phone, mobility: mobility[draft.assistance],
    ...(draft.pickupMethod === 'address'
      ? { pickupMethod: 'address' as const, villageId: draft.villageId, pickupAddress: draft.pickupAddress, landmark: draft.landmark ?? '' }
      : { pickupMethod: 'map' as const, villageId: draft.villageId, latitude: draft.pickup?.latitude, longitude: draft.pickup?.longitude }),
    assistance: draft.extras.map(label => codes[extras.indexOf(label)]) }
}
export function intakeFields(draft: BookingDetails, consentId: string) {
  const profile = profileFields(draft)
  return { ...profile, consentId, bookingFor: draft.bookingFor, requesterName: draft.bookingFor === 'self' ? profile.patientName : draft.contactName,
    ...(draft.bookingFor === 'other' ? { relationship: Object.keys(relationshipLabels).find(code => relationshipLabels[code] === draft.relationship) } : {}),
    hospitalId: draft.hospital, appointmentAt: new Date(appointmentTimestamp(draft.date, draft.time)).toISOString(),
    // Sent only for a trip home, so this page also works while the server is still being updated.
    ...(draft.direction === 'TO_HOME' ? { direction: draft.direction } : {}),
    ...(draft.patientProfileId ? { patientProfileId: draft.patientProfileId } : {}) }
}
export function applyProfile(draft: BookingDetails, profile: PatientProfile): BookingDetails {
  return { ...draft, ...splitPatientName(profile.patientName), patientProfileId: profile.id, phone: profile.contactPhone, villageId: profile.villageId ?? undefined,
    pickupAddress: profile.pickupAddress, landmark: profile.landmark, pickupMethod: profile.latitude === null ? 'address' : 'map',
    assistance: Object.keys(mobility).find(key => mobility[key] === profile.mobility) ?? '',
    extras: profile.assistance.map(code => extras[codes.indexOf(code)]).filter(Boolean),
    pickup: profile.latitude === null ? null : { x: 50, y: 50, latitude: profile.latitude, longitude: profile.longitude ?? undefined, label: profile.pickupAddress } }
}
