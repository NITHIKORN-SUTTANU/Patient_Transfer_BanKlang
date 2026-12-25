import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resourceStatus } from '../src/domain/resourceStatus.ts'

const at = clock => Date.parse(`2026-12-01T${clock}:00+07:00`)
const clock = ms => new Date(ms + 7 * 3600_000).toISOString().slice(11, 16)
const trip = (start, end, started = false) => ({ startMs: at(start), endMs: at(end), started })
const status = (options = {}) => {
  const { kind, tone, label } = resourceStatus({ active: true, trips: [], finished: false, nowMs: at('09:00'), clock, ...options })
  return [kind, tone, label]
}

test('a running trip shows when it ends, not the end of the last trip of the day', () => {
  assert.deepEqual(status({ trips: [trip('12:00', '13:40'), trip('08:00', '09:40', true)] }), ['working', 'busy', 'กำลังวิ่งงาน · ว่าง 09:40 น.'])
})
test('overlapping next trips push the free time back; an overdue trip shows no past time', () => {
  assert.equal(status({ trips: [trip('08:00', '09:40', true), trip('09:30', '10:30'), trip('10:30', '11:00')] })[2], 'กำลังวิ่งงาน · ว่าง 11:00 น.')
  assert.equal(status({ trips: [trip('07:00', '08:40', true)] })[2], 'กำลังวิ่งงาน')
})
test('a later trip means free until it departs; a missed departure is not called free', () => {
  assert.deepEqual(status({ trips: [trip('13:00', '14:40')] }), ['later', 'free', 'ว่างถึง 13:00 น.'])
  assert.deepEqual(status({ trips: [trip('08:30', '10:00')] }), ['late', 'busy', 'เลยเวลาออกรถ 08:30 น.'])
})
test('finished, never used and day off are different', () => {
  assert.deepEqual(status({ finished: true }), ['done', 'free', 'เสร็จงานวันนี้แล้ว'])
  assert.deepEqual(status(), ['free', 'free', 'ว่างทั้งวัน'])
  assert.deepEqual(status({ dayOff: true }), ['dayoff', 'inactive', 'หยุด / ลา'])
})
test('a normal drop-off waits in yellow; only a problem is red; a running trip outranks the check', () => {
  assert.deepEqual(status({ attention: 'check', trips: [trip('13:00', '14:40')], finished: true }), ['check', 'check', 'รอยืนยันความพร้อม'])
  assert.deepEqual(status({ attention: 'incident', trips: [trip('08:00', '09:40', true)] }), ['incident', 'incident', 'มีเหตุขัดข้อง'])
  assert.equal(status({ attention: 'check', trips: [trip('08:00', '09:40', true)] })[0], 'working')
  assert.deepEqual(status({ active: false, attention: 'incident' }), ['inactive', 'inactive', 'ปิดใช้งาน'])
})
