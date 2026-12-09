import assert from 'node:assert/strict'
import test from 'node:test'
import { productionPreflight } from '../server/production-preflight.mjs'

const valid = {
  DATABASE_URL: 'postgresql://patient_transfer:0123456789abcdef0123456789abcdef@database:5432/patient_transfer',
  SITE_HOST: 'transfer.bankklang.go.th',
  PUBLIC_APP_URL: 'https://transfer.bankklang.go.th',
  FRONTEND_ORIGIN: 'https://transfer.bankklang.go.th',
  LINE_LOGIN_CHANNEL_ID: '2000000001',
  LINE_LIFF_ID: '2000000001-AbCd1234',
  PRIVACY_NOTICE_VERSION: 'prod-2026-12-01',
  PRIVACY_NOTICE_TEXT: 'ประกาศความเป็นส่วนตัวที่ได้รับอนุมัติ',
  MUNICIPAL_CONTACT_PHONE: '053123456',
  OSRM_URL: 'https://routing.example-provider.th',
  ALLOW_LINE_DELIVERY: 'false',
  MUNICIPALITY_NAME: 'เทศบาลตำบลบ้านกลาง',
  MUNICIPALITY_SHORT_NAME: 'ทต.บ้านกลาง',
  MUNICIPALITY_AREA_NAME: 'ตำบลบ้านกลาง',
  MUNICIPALITY_MAP_CENTER: '18.578321,99.008456',
}
const codes = result => result.findings.map(f => f.code)

test('accepts a complete production configuration', () => {
  const result = productionPreflight(valid)
  assert.equal(result.ok, true)
  assert.deepEqual(result.findings.filter(f => f.level === 'error'), [])
})

test('reports each missing required setting by name only', () => {
  const result = productionPreflight({})
  assert.equal(result.ok, false)
  for (const name of ['DATABASE_URL', 'SITE_HOST', 'PUBLIC_APP_URL', 'FRONTEND_ORIGIN', 'LINE_LOGIN_CHANNEL_ID', 'LINE_LIFF_ID', 'PRIVACY_NOTICE_VERSION', 'PRIVACY_NOTICE_TEXT', 'OSRM_URL', 'MUNICIPALITY_NAME', 'MUNICIPALITY_SHORT_NAME', 'MUNICIPALITY_AREA_NAME', 'MUNICIPALITY_MAP_CENTER'])
    assert.ok(result.findings.some(f => f.code === 'MISSING' && f.setting === name), name)
})

test('FR-054 contact phone is optional at installation and only warns when absent', () => {
  const { MUNICIPAL_CONTACT_PHONE, ...withoutPhone } = valid
  assert.ok(MUNICIPAL_CONTACT_PHONE)
  const result = productionPreflight(withoutPhone)
  assert.equal(result.ok, true)
  assert.deepEqual(result.findings.filter(f => f.setting === 'MUNICIPAL_CONTACT_PHONE'), [{ level: 'warning', setting: 'MUNICIPAL_CONTACT_PHONE', code: 'SET_IN_ADMIN' }])
  assert.equal(productionPreflight({ ...valid, MUNICIPAL_CONTACT_PHONE: '+66 81 234 5678' }).ok, true)
})

test('never echoes setting values in findings', () => {
  const result = productionPreflight({ ...valid, DATABASE_URL: 'mysql://user:topsecret@db/x', LINE_CHANNEL_ACCESS_TOKEN: 'tok-secret', ALLOW_LINE_DELIVERY: 'maybe' })
  const text = JSON.stringify(result)
  assert.ok(!text.includes('topsecret') && !text.includes('tok-secret') && !text.includes('maybe'))
})

test('rejects demo, tunnel and placeholder hosts', () => {
  for (const host of ['hospitality-measure-baths-joshua.trycloudflare.com', 'demo.example.org', 'localhost', '127.0.0.1']) {
    const origin = `https://${host}`
    const result = productionPreflight({ ...valid, SITE_HOST: host, PUBLIC_APP_URL: origin, FRONTEND_ORIGIN: origin })
    assert.ok(codes(result).includes('NON_PRODUCTION_HOST'), host)
  }
})

test('requires HTTPS origins that match the site host', () => {
  assert.ok(codes(productionPreflight({ ...valid, PUBLIC_APP_URL: 'http://transfer.bankklang.go.th' })).includes('INVALID_ORIGIN'))
  assert.ok(codes(productionPreflight({ ...valid, PUBLIC_APP_URL: 'https://transfer.bankklang.go.th/booking' })).includes('INVALID_ORIGIN'))
  assert.ok(codes(productionPreflight({ ...valid, FRONTEND_ORIGIN: 'https://other.go.th' })).includes('ORIGIN_MISMATCH'))
})

test('checks LINE identifiers belong to the same login channel', () => {
  assert.ok(codes(productionPreflight({ ...valid, LINE_LIFF_ID: '2999999999-AbCd1234' })).includes('LIFF_CHANNEL_MISMATCH'))
  assert.ok(codes(productionPreflight({ ...valid, LINE_LOGIN_CHANNEL_ID: 'abc' })).includes('INVALID_FORMAT'))
})

test('rejects demo notice versions, bad phones and non-HTTPS routing', () => {
  for (const version of ['demo-v1', 'development-v1', 'test'])
    assert.ok(codes(productionPreflight({ ...valid, PRIVACY_NOTICE_VERSION: version })).includes('NON_PRODUCTION_VALUE'), version)
  assert.ok(codes(productionPreflight({ ...valid, MUNICIPAL_CONTACT_PHONE: '12345' })).includes('INVALID_FORMAT'))
  assert.ok(codes(productionPreflight({ ...valid, OSRM_URL: 'http://routing.example-provider.th' })).includes('INVALID_ORIGIN'))
})

test('accepts the bundled internal routing service but no other plain-HTTP router', () => {
  assert.equal(productionPreflight({ ...valid, OSRM_URL: 'http://routing:5000' }).ok, true)
  for (const url of ['http://routing.example.th:5000', 'http://10.0.0.5:5000', 'http://routing:5000/../x'])
    assert.ok(codes(productionPreflight({ ...valid, OSRM_URL: url })).includes('INVALID_ORIGIN'), url)
})

test('warns on the public OSRM demo server without failing', () => {
  const result = productionPreflight({ ...valid, OSRM_URL: 'https://router.project-osrm.org' })
  assert.equal(result.ok, true)
  assert.ok(result.findings.some(f => f.code === 'PUBLIC_DEMO_ROUTER' && f.level === 'warning'))
})

test('rejects seed, synthetic and demo switches', () => {
  for (const name of ['ALLOW_ADMIN_SEED', 'ALLOW_SYNTHETIC_SEED', 'VITE_DEMO_MODE'])
    assert.ok(codes(productionPreflight({ ...valid, [name]: 'true' })).includes('UNSAFE_SWITCH'), name)
})

test('delivery stays gated: enabling requires a token and an explicit value', () => {
  assert.ok(codes(productionPreflight({ ...valid, ALLOW_LINE_DELIVERY: 'true' })).includes('DELIVERY_WITHOUT_TOKEN'))
  assert.ok(codes(productionPreflight({ ...valid, ALLOW_LINE_DELIVERY: 'yes' })).includes('INVALID_FORMAT'))
  const enabled = productionPreflight({ ...valid, ALLOW_LINE_DELIVERY: 'true', LINE_CHANNEL_ACCESS_TOKEN: 'x'.repeat(40) })
  assert.equal(enabled.ok, true)
  assert.ok(enabled.findings.some(f => f.code === 'DELIVERY_ENABLED' && f.level === 'warning'))
})

test('validates the municipality profile', () => {
  assert.ok(productionPreflight({ ...valid, MUNICIPALITY_MAP_CENTER: '51.5,-0.12' }).findings.some(f => f.setting === 'MUNICIPALITY_MAP_CENTER' && f.code === 'INVALID_FORMAT'))
  assert.ok(productionPreflight({ ...valid, MUNICIPALITY_LOGO_URL: 'http://insecure.example/logo.png' }).findings.some(f => f.setting === 'MUNICIPALITY_LOGO_URL'))
})

test('requires a PostgreSQL URL with a non-default password', () => {
  assert.ok(codes(productionPreflight({ ...valid, DATABASE_URL: 'mysql://a:b@db/x' })).includes('INVALID_FORMAT'))
  assert.ok(codes(productionPreflight({ ...valid, DATABASE_URL: 'postgresql://patient_transfer@database/patient_transfer' })).includes('WEAK_DATABASE_PASSWORD'))
})
