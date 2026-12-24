import type { TripDirection } from '../domain/direction'
import { TOO_FAR_MESSAGE } from './booking'
import { getServiceHours, setServiceHours } from './municipality'
import { useSyncExternalStore } from 'react'
import { apiRequest, ApiError } from './api'
import { activateInteractiveDemo, isDemoModeAllowed, isInteractiveDemoActive } from './interactiveDemo'
import { LineConnectionError } from './lineAuthentication'

export interface CitizenConfig { liffId: string; lineEnabled: boolean; noticeVersion: string; noticeText: string; contactPhone: string; opensAt?: string; closesAt?: string }
export interface CitizenIdentity { id: string; role: 'citizen'; name: string }
interface Session { user: CitizenIdentity | null; config: CitizenConfig | null; busy: boolean; error: string }
let state: Session = { user: null, config: null, busy: true, error: '' }
let token: string | undefined
let initialization: Promise<void> | undefined
const bookingValidationMessages: Record<string,string> = {
  PICKUP_VILLAGE_UNAVAILABLE: 'หมู่บ้านที่เลือกไม่เปิดให้บริการ กรุณาตรวจสอบหมู่บ้านของจุดรับ',
  BOOKING_HOSPITAL_UNAVAILABLE: 'โรงพยาบาลที่เลือกไม่เปิดรับคำขอ กรุณาเลือกโรงพยาบาลอีกครั้ง',
  BOOKING_LEAD_TIME: 'กรุณาเลือกวันและเวลานัดล่วงหน้าอย่างน้อย 48 ชั่วโมง',
  BOOKING_TOO_FAR: TOO_FAR_MESSAGE,
  BOOKING_HOUR_FULL: 'ชั่วโมงนี้มีผู้จองเต็มแล้ว กรุณาเลือกเวลาอื่น',
  BOOKING_NOT_HOURLY: 'กรุณาเลือกเวลานัดเป็นชั่วโมงเต็ม เช่น 09:00',
  BOOKING_DATE_CLOSED: 'งดให้บริการในวันที่เลือก กรุณาเลือกวันนัดหมายอื่น',
}
// FR-058: the same refusals for a trip home, where the citizen chose a collection time and gave a home.
const homeValidationMessages: Record<string,string> = {
  PICKUP_VILLAGE_UNAVAILABLE: 'หมู่บ้านที่เลือกไม่เปิดให้บริการ กรุณาตรวจสอบหมู่บ้านของบ้านที่จะไปส่ง',
  BOOKING_LEAD_TIME: 'กรุณาเลือกวันและเวลาที่ให้ไปรับล่วงหน้าอย่างน้อย 48 ชั่วโมง',
  BOOKING_NOT_HOURLY: 'กรุณาเลือกเวลาที่ให้ไปรับเป็นชั่วโมงเต็ม เช่น 09:00',
  BOOKING_DATE_CLOSED: 'งดให้บริการในวันที่เลือก กรุณาเลือกวันเดินทางกลับอื่น',
}
const listeners = new Set<() => void>()
function publish(next: Session) { state = next; listeners.forEach(listener => listener()) }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function citizenError(error: unknown, direction?: TripDirection) {
  const toHome = direction === 'TO_HOME'
  if (error instanceof LineConnectionError) return error.message
  if (error instanceof ApiError) {
    if (error.code === 'CAPACITY_FULL') return error.serverMessage || 'ช่วงเวลาเต็ม / รถไม่ว่าง สำหรับอุปกรณ์หรือเวลานัดหมายนี้ กรุณาเลือกเวลาอื่น'
    if (error.status === 401) return 'เซสชันหมดอายุ กรุณายืนยันตัวตนผ่าน LINE อีกครั้ง'
    if (error.status === 403 || error.status === 404) return 'ไม่มีสิทธิ์เข้าถึงรายการนี้ หรือไม่พบรายการ'
    if (error.status === 409) return 'สถานะเปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุดก่อนทำรายการอีกครั้ง'
    if (error.status === 422 && error.code === 'BOOKING_OUTSIDE_HOURS') return `กรุณาเลือก${toHome ? 'เวลาที่ให้ไปรับ' : 'เวลานัด'}ระหว่าง ${getServiceHours().opensAt}–${getServiceHours().closesAt} น.`
    if (error.status === 400 || error.status === 422) return (toHome && error.code && Object.hasOwn(homeValidationMessages, error.code) ? homeValidationMessages[error.code] : undefined) ?? (error.code && Object.hasOwn(bookingValidationMessages,error.code) ? bookingValidationMessages[error.code] : undefined) ?? `ข้อมูลไม่ผ่านเงื่อนไข กรุณาตรวจสอบข้อมูล ${toHome ? 'ที่อยู่บ้าน' : 'จุดรับ'} และประกาศความเป็นส่วนตัวล่าสุด`
  }
  return 'เชื่อมต่อบริการไม่ได้ ข้อมูลที่กรอกยังอยู่'
}
export async function citizenRequest<T>(path: string, body?: unknown): Promise<T> {
  if (!token) throw new ApiError(401)
  const requestToken = token
  try {
    const result = await apiRequest<T>(path, { token: requestToken, body })
    if (token !== requestToken) throw new ApiError(401)
    return result
  } catch (error) {
    if (error instanceof ApiError && error.status === 401 && token === requestToken) {
      token = undefined
      publish({ ...state, user: null, busy: false, error: citizenError(error) })
    }
    throw error
  }
}
export async function refreshCitizenConfig() {
  const config = await apiRequest<CitizenConfig>('/config')
  setServiceHours(config)
  publish({ ...state, config })
  return config
}
export function initializeCitizen(reconnect = false) {
  if (initialization) return initialization
  if (state.user) return Promise.resolve()
  publish({ ...state, busy: true, error: '' })
  initialization = (async () => {
    try {
      const config = await apiRequest<CitizenConfig>('/config')
      setServiceHours(config)
      publish({ ...state, config })
      if (isInteractiveDemoActive()) {
        token = 'demo-token-citizen'
        const user = await citizenRequest<CitizenIdentity>('/auth/me')
        publish({ config, user, busy: false, error: '' })
        return
      }
      if (!config.lineEnabled || !config.liffId) {
        publish({ ...state, busy: false, error: 'บริการจองผ่าน LINE ยังไม่พร้อม กรุณาติดต่อเทศบาล' }); return
      }
      const { lineIdToken } = await import('./lineClient')
      const idToken = await lineIdToken(config.liffId, reconnect)
      const result = await apiRequest<{ token: string }>('/auth/line', { body: { idToken } }).catch(error => {
        if (error instanceof ApiError && error.status === 401) throw new LineConnectionError()
        throw error
      })
      token = result.token
      const user = await citizenRequest<CitizenIdentity>('/auth/me')
      if (user.role !== 'citizen') throw new ApiError(403)
      publish({ config, user, busy: false, error: '' })
    } catch (error) {
      token = undefined
      publish({ ...state, user: null, busy: false, error: citizenError(error) })
    }
  })().finally(() => { initialization = undefined })
  return initialization
}
export function enterDemoCitizen() {
  if (!isDemoModeAllowed()) return Promise.resolve()
  activateInteractiveDemo('citizen')
  if (state.user && token === 'demo-token-citizen') return Promise.resolve()
  token = undefined
  publish({ ...state, user: null, busy: true, error: '' })
  return initializeCitizen()
}
export function useCitizenSession() { return useSyncExternalStore(subscribe, () => state) }
