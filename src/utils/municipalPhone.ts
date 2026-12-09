// FR-054: municipal phone numbers are stored as digits (9-digit landline or
// 10-digit mobile) and shown grouped for reading, e.g. 053-555-000, 081-234-5678.
export function formatMunicipalPhone(phone: string) {
  return /^0[0-9]{8,9}$/.test(phone) ? `${phone.slice(0, 3)}-${phone.slice(3, 6)}-${phone.slice(6)}` : phone
}
