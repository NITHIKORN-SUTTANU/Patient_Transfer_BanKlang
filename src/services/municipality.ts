import { useSyncExternalStore } from 'react'
import { apiRequest } from './api'

/** Per-deployment municipality profile served by `/api/config` (server/municipality.mjs). */
export interface MunicipalityProfile {
  name: string
  shortName: string
  areaName: string
  logoUrl: string | null
  mapCenter: { latitude: number; longitude: number }
  mapZoom: number
}

// Shown until /api/config answers, and in the standalone demo. Matches the server default.
export const DEFAULT_MUNICIPALITY: MunicipalityProfile = {
  name: 'เทศบาลตำบลบ้านกลาง',
  shortName: 'ทต.บ้านกลาง',
  areaName: 'ตำบลบ้านกลาง',
  logoUrl: null,
  mapCenter: { latitude: 18.578321, longitude: 99.008456 },
  mapZoom: 15,
}

let profile = DEFAULT_MUNICIPALITY
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()

function valid(value: unknown): value is MunicipalityProfile {
  const v = value as MunicipalityProfile | undefined
  return !!v && typeof v.name === 'string' && typeof v.shortName === 'string' && typeof v.areaName === 'string' &&
    (v.logoUrl === null || typeof v.logoUrl === 'string') && Number.isFinite(v.mapCenter?.latitude) &&
    Number.isFinite(v.mapCenter?.longitude) && Number.isFinite(v.mapZoom)
}

export function setMunicipality(next: unknown) {
  if (!valid(next)) return
  profile = next
  document.title = `${next.shortName} · บริการรถรับส่งผู้ป่วย`
  listeners.forEach(listener => listener())
}

/** Loads the profile once per page load. A failure keeps the default; screens never block on branding. */
export function loadMunicipality() {
  loading ??= apiRequest<{ municipality?: unknown }>('/config')
    .then(config => setMunicipality(config.municipality ?? DEFAULT_MUNICIPALITY))
    .catch(() => undefined)
  return loading
}

export const getMunicipality = () => profile

export function useMunicipality() {
  if (!loading) void loadMunicipality()
  return useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener) }, getMunicipality)
}
