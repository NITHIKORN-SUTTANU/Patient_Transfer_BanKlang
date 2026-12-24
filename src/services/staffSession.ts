import { useSyncExternalStore } from 'react'
import { SEED_DRIVERS } from '../data/realisticSeed'
import { apiRequest, apiDownload, ApiError } from './api'
import { activateInteractiveDemo, getDemoDriverId, isDemoModeAllowed, setDemoDriverId } from './interactiveDemo'

export interface StaffIdentity { id: string; role: 'admin' | 'dispatcher' | 'driver'; name: string; driverId: string | null }
/** restore: whether an earlier sign-in of this browser still has to be opened after the page loaded (FR-066). */
interface Session { user: StaffIdentity | null; busy: boolean; error: string; restore?: 'needed' | 'failed' }
// The session key is in a cookie this page cannot read. This marker only says that one may exist, and whose
// account it is, which also tells other tabs when the account changes.
const MARKER = 'staff-signed-in'
function marked() { try { return localStorage.getItem(MARKER) !== null } catch { return true } }
function mark(accountId: string | null) {
  try { if (accountId) localStorage.setItem(MARKER, accountId); else localStorage.removeItem(MARKER) } catch { /* Storage blocked: every page load asks the API instead. */ }
}
let state: Session = { user: null, busy: false, error: '', ...(marked() ? { restore: 'needed' as const } : {}) }
// Set while signed in. It holds a key only in the demo, or when the API is older than the cookie session.
let credential: { token?: string } | undefined
const listeners = new Set<() => void>()
function publish(next: Session) { state = next; listeners.forEach(listener => listener()) }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
function clear(error = '') { credential = undefined; publish({ user: null, busy: false, error }) }
function message(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง หรือเซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง'
    if (error.status === 403) return 'บัญชีนี้ไม่มีสิทธิ์ใช้งาน'
    if (error.status === 429) return 'เข้าสู่ระบบหลายครั้งเกินไป กรุณารอแล้วลองใหม่'
  }
  return 'เชื่อมต่อระบบไม่ได้ กรุณาลองใหม่'
}
export async function staffRequest<T>(path: string, body?: unknown): Promise<T> {
  if (!credential) throw new ApiError(401)
  const used = credential
  try { return await apiRequest<T>(path, { token: used.token, staffCookie: !used.token, body }) }
  catch (error) {
    if (error instanceof ApiError && error.status === 401 && credential === used) { mark(null); clear(message(error)) }
    throw error
  }
}
export async function staffDownload(path:string,body:unknown) {
  if(!credential)throw new ApiError(401)
  const used=credential
  try{return await apiDownload(path,{token:used.token,staffCookie:!used.token,body})}
  catch(error){if(error instanceof ApiError&&error.status===401&&credential===used){mark(null);clear(message(error))}throw error}
}
export const staffSession = {
  enterDemoRole(role: 'admin' | 'dispatcher' | 'driver', driverId?: string) {
    if (!isDemoModeAllowed()) return
    activateInteractiveDemo(role)
    if (role === 'driver') {
      const targetDriverId = driverId || getDemoDriverId()
      const matched = SEED_DRIVERS.find(d => d.id === targetDriverId) ?? SEED_DRIVERS[0]
      setDemoDriverId(matched.id)
      credential = { token: matched.id === 'demo-driver-A' ? 'demo-token-driver' : `demo-token-driver:${matched.id}` }
      publish({
        user: {
          id: matched.accountId || 'USR-DRV-1',
          role: 'driver',
          name: matched.name,
          driverId: matched.id,
        },
        busy: false,
        error: '',
      })
      return
    }
    credential = { token: `demo-token-${role}` }
    const user: StaffIdentity = role === 'admin'
      ? { id: 'USR-ADM-1', role: 'admin', name: 'ผู้ดูแลระบบ (โหมดสาธิต)', driverId: null }
      : { id: 'USR-DSP-1', role: 'dispatcher', name: 'เจ้าหน้าที่จัดรถ (โหมดสาธิต)', driverId: null }
    publish({ user, busy: false, error: '' })
  },
  clearLocal() {
    clear()
  },
  async login(username: string, password: string) {
    if (state.busy || state.user) return
    publish({ user: null, busy: true, error: '' })
    try {
      const result = await apiRequest<{ token?: string }>('/auth/login', { staffCookie: true, body: { username, password } })
      credential = { token: result.token }
      const user = await staffRequest<StaffIdentity>('/auth/me')
      if (!['admin', 'dispatcher', 'driver'].includes(user.role)) throw new ApiError(403)
      if (!result.token) mark(user.id)
      publish({ user, busy: false, error: '' })
      return user
    } catch (error) { clear(message(error)) }
  },
  /** Opens the earlier sign-in after a page load. An unreachable service is not a sign-out: the person can try again. */
  async restore() {
    if (state.busy || state.user || !state.restore) return
    publish({ user: null, busy: true, error: '', restore: 'needed' })
    credential = {}
    try { publish({ user: await staffRequest<StaffIdentity>('/auth/me'), busy: false, error: '' }) }
    catch (error) {
      if (error instanceof ApiError && error.status === 401) clear()
      else { credential = undefined; publish({ user: null, busy: false, error: '', restore: 'failed' }) }
    }
  },
  async refresh(): Promise<StaffIdentity | null> {
    if (state.busy || !state.user) return state.user
    publish({ ...state, busy: true, error: '' })
    try {
      const user = await staffRequest<StaffIdentity>('/auth/me')
      publish({ user, busy: false, error: '' })
      return user
    } catch (error) {
      clear(message(error))
      return null
    }
  },
  async logout() {
    if (state.busy) return
    publish({ ...state, busy: true, error: '' })
    try { await staffRequest('/auth/logout', {}); mark(null); clear() }
    catch (error) {
      // Keep session on network failure so server revocation can be retried.
      if (state.user) publish({ ...state, busy: false, error: message(error) })
    }
  },
}
// One staff account per browser: a tab still showing the earlier account reloads when another tab
// signs out or changes it. The same person signing in again elsewhere does not disturb open work.
if (typeof window !== 'undefined') window.addEventListener('storage', event => {
  if (event.key === MARKER && state.user && event.newValue !== state.user.id && credential && !credential.token) window.location.reload()
})
export function useStaffSession() { return useSyncExternalStore(subscribe, () => state) }
