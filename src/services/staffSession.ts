import { useSyncExternalStore } from 'react'
import { SEED_DRIVERS } from '../data/realisticSeed'
import { apiRequest, apiDownload, ApiError } from './api'
import { activateInteractiveDemo, getDemoDriverId, isDemoModeAllowed, setDemoDriverId } from './interactiveDemo'

export type StaffRole = 'admin' | 'dispatcher' | 'driver'
export interface StaffIdentity { id: string; role: StaffRole; name: string; driverId: string | null }
/** failed: the role whose sign-in could not be opened because the service was unreachable (FR-066). */
interface Session { user: StaffIdentity | null; busy: boolean; error: string; failed?: StaffRole }
// The browser keeps one sign-in per role, so dispatcher, driver and administrator tabs work side by side. Each key is
// in a cookie this page cannot read. These markers only say that one may exist, and whose account it is, which also
// tells other tabs of that role when the account changes.
const marker = (role: StaffRole) => `staff-signed-in:${role}`
// Roles found signed out on this page. It then waits for a sign-in here: a form being filled in must not vanish because
// another tab signed in, and the API is not asked again and again when storage is blocked.
const refused = new Set<StaffRole>()
function marked(role: StaffRole) {
  if (refused.has(role)) return false
  try { if (localStorage.getItem(marker(role)) === null) refused.add(role) } catch { /* Storage blocked: ask the API. */ }
  return !refused.has(role)
}
function mark(role: StaffRole, accountId: string | null) {
  if (accountId) refused.delete(role); else refused.add(role)
  try { if (accountId) localStorage.setItem(marker(role), accountId); else localStorage.removeItem(marker(role)) } catch { /* Storage blocked: every page load asks the API instead. */ }
}
let state: Session = { user: null, busy: false, error: '' }
// Set while signed in: the role whose cookie to use, or a key in the demo or when the API keeps no cookies.
let credential: { token: string } | { token?: undefined; role: StaffRole } | undefined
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
  try { return await apiRequest<T>(path, { token: used.token, staffSession: used.token === undefined ? used.role : undefined, body }) }
  catch (error) {
    if (error instanceof ApiError && error.status === 401 && credential === used) { if (used.token === undefined) mark(used.role, null); clear(message(error)) }
    throw error
  }
}
export async function staffDownload(path:string,body:unknown) {
  if(!credential)throw new ApiError(401)
  const used=credential
  try{return await apiDownload(path,{token:used.token,staffSession:used.token===undefined?used.role:undefined,body})}
  catch(error){if(error instanceof ApiError&&error.status===401&&credential===used){if(used.token===undefined)mark(used.role,null);clear(message(error))}throw error}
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
    if (state.busy) return
    const { failed } = state
    publish({ user: null, busy: true, error: '', failed })
    try {
      const result = await apiRequest<{ token: string } | { token?: undefined; role: StaffRole }>('/auth/login', { staffSession: 'role', body: { username, password } })
      credential = result.token === undefined ? { role: result.role } : { token: result.token }
      const user = await staffRequest<StaffIdentity>('/auth/me')
      if (!['admin', 'dispatcher', 'driver'].includes(user.role)) throw new ApiError(403)
      if (result.token === undefined) mark(user.role, user.id)
      publish({ user, busy: false, error: '' })
      return user
    } catch (error) { credential = undefined; publish({ user: null, busy: false, error: message(error), failed }) }
  },
  /** Whether this browser may hold a sign-in for a role that this page has not opened yet. */
  canOpen(role: StaffRole) {
    return state.user?.role !== role && state.failed !== role && credential?.token === undefined && marked(role)
  },
  /** The demo, or an API that keeps no cookies: this page holds one sign-in only. */
  keyOnly() { return credential?.token !== undefined },
  /** Opens this browser's sign-in for a role. An unreachable service is not a sign-out: the person can try again. */
  async open(role: StaffRole) {
    if (state.busy || state.user?.role === role) return
    publish({ user: null, busy: true, error: '' })
    credential = { role }
    try { publish({ user: await staffRequest<StaffIdentity>('/auth/me'), busy: false, error: '' }) }
    catch (error) {
      if (error instanceof ApiError && error.status === 401) clear()
      else { credential = undefined; publish({ user: null, busy: false, error: '', failed: role }) }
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
    const used = credential
    try { await staffRequest('/auth/logout', {}); if (used && used.token === undefined) mark(used.role, null); clear() }
    catch (error) {
      // Keep session on network failure so server revocation can be retried.
      if (state.user) publish({ ...state, busy: false, error: message(error) })
    }
  },
}
/** Roles this browser is probably signed in to, for links on the sign-in page. */
export function signedInRoles(): StaffRole[] {
  try { return (['dispatcher', 'driver', 'admin'] as const).filter(role => localStorage.getItem(marker(role)) !== null) } catch { return [] }
}
// One account per role: a tab still showing the earlier account reloads when another tab signs that role
// out or changes its account. Other roles' tabs are not disturbed. The same person signing in again elsewhere does not disturb open work.
if (typeof window !== 'undefined') window.addEventListener('storage', event => {
  if (state.user && event.key === marker(state.user.role) && event.newValue !== state.user.id && credential && credential.token === undefined) window.location.reload()
})
export function useStaffSession() { return useSyncExternalStore(subscribe, () => state) }
