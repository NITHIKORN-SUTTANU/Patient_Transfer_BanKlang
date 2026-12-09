// Fail-closed check of the production configuration (SRS 9.1: no demo records,
// synthetic providers or tunnels on the production path). Findings name the
// setting and a stable code only; values are never echoed.
import { pathToFileURL } from 'node:url'
import { municipalityProfile } from './municipality.mjs'

const REQUIRED = ['DATABASE_URL', 'SITE_HOST', 'PUBLIC_APP_URL', 'FRONTEND_ORIGIN', 'LINE_LOGIN_CHANNEL_ID', 'LINE_LIFF_ID',
  'PRIVACY_NOTICE_VERSION', 'PRIVACY_NOTICE_TEXT', 'OSRM_URL',
  // Each deployment states its own municipality explicitly; the Ban Klang defaults are not assumed.
  'MUNICIPALITY_NAME', 'MUNICIPALITY_SHORT_NAME', 'MUNICIPALITY_AREA_NAME', 'MUNICIPALITY_MAP_CENTER']
const UNSAFE_SWITCHES = ['ALLOW_ADMIN_SEED', 'ALLOW_SYNTHETIC_SEED', 'VITE_DEMO_MODE']
const NON_PRODUCTION_HOST = /(^|\.)(localhost|trycloudflare\.com|ngrok(-free)?\.(app|io|dev)|example\.(org|com|net)|loca\.lt)$|^127\.|^0\.0\.0\.0$|^\[?::1\]?$/i
const WEAK_PASSWORDS = new Set(['password', 'postgres', 'patient_transfer', 'changeme', 'secret'])

function httpsOrigin(value, { pathAllowed = false } = {}) {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null
    if (!pathAllowed && url.pathname !== '/') return null
    return url
  } catch { return null }
}

export function productionPreflight(env) {
  const findings = []
  const error = (setting, code) => findings.push({ level: 'error', setting, code })
  const warning = (setting, code) => findings.push({ level: 'warning', setting, code })
  const present = name => typeof env[name] === 'string' && env[name].trim() !== ''

  for (const name of REQUIRED) if (!present(name)) error(name, 'MISSING')

  if (present('DATABASE_URL')) {
    let url = null
    try { url = new URL(env.DATABASE_URL) } catch { /* reported below */ }
    if (!url || !['postgres:', 'postgresql:'].includes(url.protocol)) error('DATABASE_URL', 'INVALID_FORMAT')
    else {
      const password = decodeURIComponent(url.password)
      if (password.length < 16 || WEAK_PASSWORDS.has(password.toLowerCase())) error('DATABASE_URL', 'WEAK_DATABASE_PASSWORD')
    }
  }

  const host = present('SITE_HOST') ? env.SITE_HOST.trim().toLowerCase() : null
  if (host) {
    if (!/^[a-z0-9.-]+$/.test(host) || !host.includes('.')) error('SITE_HOST', 'INVALID_FORMAT')
    if (NON_PRODUCTION_HOST.test(host)) error('SITE_HOST', 'NON_PRODUCTION_HOST')
  }
  for (const name of ['PUBLIC_APP_URL', 'FRONTEND_ORIGIN']) {
    if (!present(name)) continue
    const url = httpsOrigin(env[name])
    if (!url) { error(name, 'INVALID_ORIGIN'); continue }
    if (NON_PRODUCTION_HOST.test(url.hostname)) error(name, 'NON_PRODUCTION_HOST')
    if (host && url.host !== host) error(name, 'ORIGIN_MISMATCH')
  }

  const channel = present('LINE_LOGIN_CHANNEL_ID') ? env.LINE_LOGIN_CHANNEL_ID.trim() : null
  if (channel && !/^\d{6,20}$/.test(channel)) error('LINE_LOGIN_CHANNEL_ID', 'INVALID_FORMAT')
  if (present('LINE_LIFF_ID')) {
    const liff = /^(\d{6,20})-[A-Za-z0-9]{4,32}$/.exec(env.LINE_LIFF_ID.trim())
    if (!liff) error('LINE_LIFF_ID', 'INVALID_FORMAT')
    else if (channel && liff[1] !== channel) error('LINE_LIFF_ID', 'LIFF_CHANNEL_MISMATCH')
  }

  if (present('PRIVACY_NOTICE_VERSION') && /demo|development|dev\b|test|sample|draft/i.test(env.PRIVACY_NOTICE_VERSION))
    error('PRIVACY_NOTICE_VERSION', 'NON_PRODUCTION_VALUE')
  // FR-054: optional starting value; administrators set or change the phone in the admin settings.
  if (!present('MUNICIPAL_CONTACT_PHONE')) warning('MUNICIPAL_CONTACT_PHONE', 'SET_IN_ADMIN')
  else if (!/^0\d{8,9}$/.test(env.MUNICIPAL_CONTACT_PHONE.replace(/[\s-]/g, '').replace(/^\+66/, '0')))
    error('MUNICIPAL_CONTACT_PHONE', 'INVALID_FORMAT')

  if (present('OSRM_URL')) {
    // The bundled routing service is reached over the private Compose network.
    const internal = /^http:\/\/routing:\d{2,5}\/?$/.test(env.OSRM_URL.trim())
    const url = internal ? new URL(env.OSRM_URL) : httpsOrigin(env.OSRM_URL, { pathAllowed: true })
    if (!url) error('OSRM_URL', 'INVALID_ORIGIN')
    else if (url.hostname === 'router.project-osrm.org') warning('OSRM_URL', 'PUBLIC_DEMO_ROUTER')
  }

  try { municipalityProfile(env) } catch (problem) {
    const setting = /Invalid (MUNICIPALITY_[A-Z_]+)/.exec(problem.message)?.[1] ?? 'MUNICIPALITY'
    error(setting, 'INVALID_FORMAT')
  }

  for (const name of UNSAFE_SWITCHES) if (present(name) && env[name].trim().toLowerCase() !== 'false') error(name, 'UNSAFE_SWITCH')

  const delivery = present('ALLOW_LINE_DELIVERY') ? env.ALLOW_LINE_DELIVERY.trim() : 'false'
  if (!['true', 'false'].includes(delivery)) error('ALLOW_LINE_DELIVERY', 'INVALID_FORMAT')
  else if (delivery === 'true') {
    if (!present('LINE_CHANNEL_ACCESS_TOKEN')) error('ALLOW_LINE_DELIVERY', 'DELIVERY_WITHOUT_TOKEN')
    else warning('ALLOW_LINE_DELIVERY', 'DELIVERY_ENABLED')
  }

  return { ok: !findings.some(f => f.level === 'error'), findings }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { ok, findings } = productionPreflight(process.env)
  for (const f of findings) process.stdout.write(`${f.level.toUpperCase()} ${f.setting} ${f.code}\n`)
  process.stdout.write(ok ? 'Production preflight passed\n' : 'Production preflight FAILED\n')
  process.exit(ok ? 0 : 1)
}
