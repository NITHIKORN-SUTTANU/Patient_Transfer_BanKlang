import { isAppointmentClock, MAX_ADVANCE_DAYS } from '../domain/appointmentHours'
import { getServiceHours } from './municipality'
import type { TripDirection } from '../domain/direction'
import { bookingWording } from './bookingWording'

export const PATIENT_TITLES = ['นาย', 'นาง', 'นางสาว'] as const
type PatientTitle = typeof PATIENT_TITLES[number]

export interface BookingDetails {
  /** FR-058: not chosen yet while missing in a draft. */
  direction?: TripDirection
  bookingFor: 'self' | 'other' | 'unknown'
  patientName: string
  patientTitle?: PatientTitle
  contactName: string
  phone: string
  relationship: string
  hospital: string
  date: string
  time: string
  assistance: string
  extras: string[]
  pickup: { x: number; y: number; label: string; latitude?: number; longitude?: number; accuracy?: number } | null
  pickupMethod?: 'map' | 'address'
  acknowledged: boolean
  villageId?: string
  pickupAddress?: string
  landmark?: string
  patientProfileId?: string
}
/** Choices for who books for someone else (FR-065): the code saved by the server and its Thai label. */
export const relationshipLabels: Record<string, string> = { child: 'บุตร', relative: 'ญาติ', caregiver: 'ผู้ดูแล' }

export const emptyBooking = (): BookingDetails => ({ bookingFor: 'self', patientName: '', contactName: '', phone: '', relationship: '', hospital: '', date: '', time: '', assistance: 'เดินได้', extras: [], pickup: null, acknowledged: false })
export const LEAD_TIME_MS = 48 * 60 * 60 * 1000
export const appointmentTimestamp = (date: string, time: string) => Date.parse(`${date}T${time}:00+07:00`)

export function patientNameWithTitle(draft: Pick<BookingDetails, 'patientName' | 'patientTitle'>) {
  const name = draft.patientName.trim()
  return name && draft.patientTitle ? draft.patientTitle + name : name
}

export function splitPatientName(name: string): Pick<BookingDetails, 'patientName' | 'patientTitle'> {
  // Unpack the joined form produced by the selector and preserve other stored spelling.
  const title = [...PATIENT_TITLES].reverse().find(option => name.startsWith(option))
  const rest = title ? name.slice(title.length) : ''
  return title && /^\S/u.test(rest)
    ? { patientTitle: title, patientName: rest }
    : { patientTitle: undefined, patientName: name }
}

/** Thai mobile/landline numbers as 0XX-XXX-XXXX; anything else as typed. */
export const formatPhone = (phone: string) => {
  const digits = phone.replace(/[\s-]/g, '')
  return /^0\d{9}$/.test(digits) ? `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}` : phone
}
export function compactReference(reference: string) {
  return reference.length > 20 ? `${reference.slice(0, 11)}…${reference.slice(-4)}` : reference
}
export const meetsLeadTime = (date: string, time: string, now = Date.now()) => Number.isFinite(appointmentTimestamp(date, time)) && appointmentTimestamp(date, time) >= now + LEAD_TIME_MS
export function bangkokDate(timestamp = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(timestamp)
  return ['year', 'month', 'day'].map(type => parts.find(p => p.type === type)!.value).join('-')
}
/** e.g. "ศ. 19 ธ.ค. 2569" for a YYYY-MM-DD Bangkok date. */
export const dayOffLabel = (day: string, long = false) => new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: long ? 'long' : 'short', year: 'numeric' }).format(new Date(`${day}T12:00:00+07:00`))
export const thaiDate = (date: string, long = false) => date ? new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: long ? 'long' : 'short', year: 'numeric' }).format(new Date(`${date}T12:00:00+07:00`)) : ''
/** FR-006: the last date that may be booked. */
export const lastBookingDate = (now = Date.now()) => bangkokDate(now + MAX_ADVANCE_DAYS * 24 * 60 * 60 * 1000)
export const TOO_FAR_MESSAGE = `จองล่วงหน้าได้ไม่เกิน ${MAX_ADVANCE_DAYS} วัน กรุณาเลือกวันที่ใกล้ขึ้น`
export function validatePatient(d: BookingDetails, now = Date.now()) {
  const errors: Record<string, string> = {}
  const words = bookingWording(d.direction)
  if (!d.patientName.trim()) errors.patientName = 'กรุณากรอกชื่อผู้ป่วย'
  else if ([...patientNameWithTitle(d)].length > 120) errors.patientName = 'ชื่อผู้ป่วยต้องไม่เกิน 120 ตัวอักษร'
  if (!/^0\d{9}$/.test(d.phone.replace(/[\s-]/g, '').replace(/^\+66/, '0'))) errors.phone = 'กรุณากรอกหมายเลขโทรศัพท์ให้ถูกต้อง (10 หลัก หรือ +66)'
  if (d.bookingFor === 'other') {
    if (!d.contactName.trim()) errors.contactName = 'กรุณากรอกชื่อผู้ดูแล / ผู้ติดต่อ'
    else if ([...d.contactName.trim()].length > 120) errors.contactName = 'ชื่อผู้ดูแล / ผู้ติดต่อต้องไม่เกิน 120 ตัวอักษร'
    if (!d.relationship) errors.relationship = 'กรุณาเลือกความสัมพันธ์กับผู้ป่วย'
  }
  if (!d.hospital) errors.hospital = 'กรุณาเลือกโรงพยาบาล'
  if (!d.date) errors.date = words.dateMissing
  else if (d.date > lastBookingDate(now)) errors.date = TOO_FAR_MESSAGE
  if (!d.time) errors.time = words.timeMissing
  else if (!isAppointmentClock(d.time, getServiceHours())) errors.time = `${words.timeOutside} ${getServiceHours().opensAt}–${getServiceHours().closesAt} น.`
  else if (d.date && !meetsLeadTime(d.date, d.time, now)) errors.time = 'กรุณาจองล่วงหน้าอย่างน้อย 48 ชั่วโมง'
  return errors
}
const GENERIC_PICKUP_LABELS = new Set(['จุดรับที่เลือกบนแผนที่', 'จุดรับที่ระบุพิกัดเอง'])

function cleanPickupSegment(text?: string | null): string {
  return (text ?? '')
    .trim()
    .replace(/\s*,\s*,+/g, ', ')
    .replace(/^[\s,·]+|[\s,·]+$/g, '')
    .replace(/\s+/g, ' ')
}

export function formatPickupSummary(address?: string | null, label?: string | null): string {
  const cleanAddr = cleanPickupSegment(address)
  const cleanLabel = cleanPickupSegment(label)
  if (cleanAddr && cleanLabel) {
    if (GENERIC_PICKUP_LABELS.has(cleanLabel) || cleanAddr === cleanLabel || cleanAddr.includes(cleanLabel)) return cleanAddr
    if (cleanLabel.includes(cleanAddr)) return cleanLabel
    return `${cleanAddr} · ${cleanLabel}`
  }
  return cleanAddr || cleanLabel
}

export function validatePickup(d: BookingDetails) {
  const errors: Record<string, string> = {}
  const words = bookingWording(d.direction)
  if (d.pickupMethod !== 'address' && (!Number.isFinite(d.pickup?.latitude) || Math.abs(d.pickup!.latitude!) > 90 || !Number.isFinite(d.pickup?.longitude) || Math.abs(d.pickup!.longitude!) > 180)) errors.pickup = words.pinError
  if (!d.villageId) errors.villageId = 'กรุณาเลือกหมู่บ้านในเขตบริการ'
  if (d.pickupMethod === 'address') {
    if (!d.pickupAddress?.trim() || [...d.pickupAddress.trim()].length > 1000) errors.pickupAddress = words.addressError
    if ([...(d.landmark ?? '').trim()].length > 1000) errors.landmark = 'จุดสังเกตต้องไม่เกิน 1,000 ตัวอักษร'
  }
  if (!['เดินได้', 'รถเข็น', 'เปลนอน'].includes(d.assistance)) errors.assistance = 'กรุณาเลือกการช่วยเหลือ'
  return errors
}
