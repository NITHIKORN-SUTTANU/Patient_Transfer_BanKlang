// Per-deployment municipality profile. One code base serves every municipality;
// each deployment supplies its own name, logo and map area through settings.
// Defaults are the first deployment (Ban Klang) so existing installs keep their look.

export const DEFAULT_MUNICIPALITY = Object.freeze({
  name: 'เทศบาลตำบลบ้านกลาง',
  shortName: 'ทต.บ้านกลาง',
  areaName: 'ตำบลบ้านกลาง',
  logoUrl: null,
  mapCenter: Object.freeze({ latitude: 18.578321, longitude: 99.008456 }),
  mapZoom: 15,
})

const text = (value, max) => typeof value === 'string' && value.trim() && value.trim().length <= max && !/[<>\r\n]/.test(value) ? value.trim() : null

function logoUrl(value) {
  if (!value?.trim()) return null
  const v = value.trim()
  if (/^\/[A-Za-z0-9._~/-]+\.(svg|png|webp|jpe?g)$/i.test(v) && !v.includes('..') && !v.startsWith('//')) return v
  try {
    const url = new URL(v)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch { /* invalid */ }
  throw new Error('Invalid MUNICIPALITY_LOGO_URL')
}

function mapCenter(value) {
  if (!value?.trim()) return DEFAULT_MUNICIPALITY.mapCenter
  const match = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(value)
  const latitude = Number(match?.[1]), longitude = Number(match?.[2])
  // Thailand and neighbouring border areas only.
  if (!match || latitude < 5 || latitude > 21 || longitude < 97 || longitude > 106) throw new Error('Invalid MUNICIPALITY_MAP_CENTER')
  return { latitude, longitude }
}

export function municipalityProfile(env = process.env) {
  const pick = (name, max, fallback) => {
    if (env[name] === undefined || env[name] === '') return fallback
    const value = text(env[name], max)
    if (!value) throw new Error(`Invalid ${name}`)
    return value
  }
  const zoom = env.MUNICIPALITY_MAP_ZOOM ? Number(env.MUNICIPALITY_MAP_ZOOM) : DEFAULT_MUNICIPALITY.mapZoom
  if (!Number.isInteger(zoom) || zoom < 8 || zoom > 18) throw new Error('Invalid MUNICIPALITY_MAP_ZOOM')
  return {
    name: pick('MUNICIPALITY_NAME', 120, DEFAULT_MUNICIPALITY.name),
    shortName: pick('MUNICIPALITY_SHORT_NAME', 40, DEFAULT_MUNICIPALITY.shortName),
    areaName: pick('MUNICIPALITY_AREA_NAME', 80, DEFAULT_MUNICIPALITY.areaName),
    logoUrl: logoUrl(env.MUNICIPALITY_LOGO_URL),
    mapCenter: mapCenter(env.MUNICIPALITY_MAP_CENTER),
    mapZoom: zoom,
  }
}
