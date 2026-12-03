import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_MUNICIPALITY, municipalityProfile } from '../server/municipality.mjs'

test('defaults keep the first deployment (Ban Klang) unchanged', () => {
  assert.deepEqual(municipalityProfile({}), { ...DEFAULT_MUNICIPALITY, mapCenter: { ...DEFAULT_MUNICIPALITY.mapCenter } })
})

test('another municipality supplies its own name, logo and map area', () => {
  const profile = municipalityProfile({
    MUNICIPALITY_NAME: 'เทศบาลตำบลทดสอบใหม่', MUNICIPALITY_SHORT_NAME: 'ทต.ทดสอบใหม่', MUNICIPALITY_AREA_NAME: 'ตำบลทดสอบใหม่',
    MUNICIPALITY_LOGO_URL: '/branding/logo.png', MUNICIPALITY_MAP_CENTER: '13.7563, 100.5018', MUNICIPALITY_MAP_ZOOM: '13',
  })
  assert.deepEqual(profile, { name: 'เทศบาลตำบลทดสอบใหม่', shortName: 'ทต.ทดสอบใหม่', areaName: 'ตำบลทดสอบใหม่', logoUrl: '/branding/logo.png', mapCenter: { latitude: 13.7563, longitude: 100.5018 }, mapZoom: 13 })
  assert.equal(municipalityProfile({ MUNICIPALITY_LOGO_URL: 'https://cdn.example.go.th/logo.svg' }).logoUrl, 'https://cdn.example.go.th/logo.svg')
})

test('rejects unsafe or out-of-range values instead of guessing', () => {
  for (const env of [
    { MUNICIPALITY_NAME: '<script>' }, { MUNICIPALITY_SHORT_NAME: 'x'.repeat(41) },
    { MUNICIPALITY_LOGO_URL: 'http://insecure.example/logo.png' }, { MUNICIPALITY_LOGO_URL: 'javascript:alert(1)' },
    { MUNICIPALITY_LOGO_URL: '/../etc/passwd.png' }, { MUNICIPALITY_LOGO_URL: '//evil.example/logo.png' },
    { MUNICIPALITY_MAP_CENTER: '51.5, -0.12' }, { MUNICIPALITY_MAP_CENTER: 'nowhere' }, { MUNICIPALITY_MAP_ZOOM: '25' },
  ]) assert.throws(() => municipalityProfile(env), /Invalid MUNICIPALITY_/, JSON.stringify(env))
})
